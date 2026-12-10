/**
 * GÖREV 08.2 §13 — SSRF korumalı dış isteklerin (pinnedFetch) reddedilme / hata olaylarını
 * yapılandırılmış (tek satır JSON) olarak loglar.
 *
 * Gizlilik: tam URL, yol, sorgu dizesi, başlık, gövde ve kullanıcı verisi LOGLANMAZ —
 * yalnızca ana bilgisayar adı. Hata mesajı serbest metin olarak değil, sabit bir
 * `blockReason` koduna eşlenerek yazılır (mesajlar URL parçası taşıyabilir).
 *
 * Spam koruması: aynı (blockReason, hostname, policy) anahtarı için pencere başına
 * en fazla bir satır; bastırılan olaylar bir sonraki satırda `suppressed` ile sayılır.
 * Anahtar tablosu sınırlıdır (bellek büyümesi yok).
 *
 * Bu modül yalnızca GÖZLEM içindir: SSRF kararlarını değiştirmez, hata yutmaz.
 */
import { randomUUID } from 'node:crypto';

export type SsrfBlockReason =
  | 'INVALID_URL'
  | 'NOT_HTTPS'
  | 'CREDENTIALS_IN_URL'
  | 'PORT_NOT_ALLOWED'
  | 'HOST_NOT_ALLOWLISTED'
  | 'PRIVATE_OR_RESERVED_ADDRESS'
  | 'DNS_NO_RESULT'
  | 'POLICY_REJECTED_URL'
  | 'TIMEOUT'
  | 'TOO_MANY_REDIRECTS'
  | 'INVALID_REDIRECT'
  | 'RESPONSE_TOO_LARGE'
  | 'UNEXPECTED_CONTENT_TYPE'
  | 'UNSUPPORTED_ENCODING'
  | 'NETWORK_ERROR';

export type SsrfLogContext = {
  /** Kaynak kimliği (ör. RSS kaynak ID'si). Kişisel veri olmamalı. */
  sourceId?: string;
  /** Çağıran politika adı (ör. `feed-rss`, `public-image`). */
  policy?: string;
  /** Üst isteğin kimliği; yoksa olay başına üretilir. */
  requestId?: string;
};

export type SsrfLogEvent = {
  event: 'ssrf_guard';
  outcome: 'blocked' | 'failed';
  timestamp: string;
  requestId: string;
  sourceId: string | null;
  hostname: string | null;
  blockReason: SsrfBlockReason;
  redirectCount: number;
  runtimeEnv: string;
  timeoutMs: number;
  policy: string;
  suppressed?: number;
};

const RULES: Array<[RegExp, SsrfBlockReason]> = [
  [/^Geçersiz adres$/, 'INVALID_URL'],
  [/^Yalnızca https/, 'NOT_HTTPS'],
  [/^Kimlik bilgisi/, 'CREDENTIALS_IN_URL'],
  [/^Yalnızca 443/, 'PORT_NOT_ALLOWED'],
  [/^Ana bilgisayar izin listesinde değil/, 'HOST_NOT_ALLOWLISTED'],
  [/İç ağ|ayrılmış adres/, 'PRIVATE_OR_RESERVED_ADDRESS'],
  [/^DNS sonucu yok$/, 'DNS_NO_RESULT'],
  [/^Zaman aşımı$/, 'TIMEOUT'],
  [/^Çok fazla yönlendirme$/, 'TOO_MANY_REDIRECTS'],
  [/^Geçersiz yönlendirme$/, 'INVALID_REDIRECT'],
  [/^Yanıt çok büyük$/, 'RESPONSE_TOO_LARGE'],
  [/^Beklenmeyen içerik türü/, 'UNEXPECTED_CONTENT_TYPE'],
  [/^Desteklenmeyen içerik kodlaması/, 'UNSUPPORTED_ENCODING'],
  [/görsel|Harita/i, 'POLICY_REJECTED_URL']
];

export function classifySsrfError(err: unknown): { reason: SsrfBlockReason; blocked: boolean } {
  const message = err instanceof Error ? err.message : '';
  const isGuard = err instanceof Error && err.name === 'SsrfBlockedError';
  for (const [re, reason] of RULES) {
    if (re.test(message)) {
      const blocked = isGuard || !['TIMEOUT', 'UNSUPPORTED_ENCODING'].includes(reason);
      return { reason, blocked };
    }
  }
  return { reason: isGuard ? 'POLICY_REJECTED_URL' : 'NETWORK_ERROR', blocked: isGuard };
}

/** Yalnızca ana bilgisayar adı; ayrıştırılamazsa null. Yol/sorgu asla dönmez. */
export function safeHostname(raw: string | URL | null | undefined): string | null {
  if (!raw) return null;
  try {
    const host = (typeof raw === 'string' ? new URL(raw) : raw).hostname.toLowerCase();
    return host.length > 253 ? host.slice(0, 253) : host;
  } catch {
    return null;
  }
}

function runtimeEnv(): string {
  return process.env.VERCEL_ENV || (process.env.VERCEL ? 'vercel' : 'local');
}

function cleanId(value: string | undefined, max = 64): string | null {
  if (!value) return null;
  const cleaned = value.replace(/[^\p{L}\p{N} _.:-]/gu, '').trim().slice(0, max);
  return cleaned || null;
}

export const SSRF_LOG_WINDOW_MS = 60_000;
const MAX_KEYS = 500;
type Bucket = { windowStart: number; suppressed: number };
const buckets = new Map<string, Bucket>();

type Sink = (line: string) => void;
let sink: Sink = (line) => console.warn(line);

/** Yalnızca testler için. */
export function __setSsrfLogSinkForTests(next: Sink | null): void {
  sink = next ?? ((line) => console.warn(line));
  buckets.clear();
}

export function logSsrfEvent(
  err: unknown,
  info: { url: string | URL | null; redirectCount: number; timeoutMs: number; context?: SsrfLogContext },
  now: number = Date.now()
): SsrfLogEvent | null {
  const { reason, blocked } = classifySsrfError(err);
  const hostname = safeHostname(info.url);
  const policy = cleanId(info.context?.policy, 40) ?? 'unspecified';
  const key = `${reason}|${hostname ?? '-'}|${policy}`;

  const bucket = buckets.get(key);
  if (bucket && now - bucket.windowStart < SSRF_LOG_WINDOW_MS) {
    bucket.suppressed += 1;
    return null;
  }
  const suppressed = bucket?.suppressed ?? 0;
  if (!bucket && buckets.size >= MAX_KEYS) {
    // En eski anahtarı at (Map ekleme sırasını korur).
    const oldest = buckets.keys().next().value;
    if (oldest !== undefined) buckets.delete(oldest);
  }
  buckets.delete(key);
  buckets.set(key, { windowStart: now, suppressed: 0 });

  const event: SsrfLogEvent = {
    event: 'ssrf_guard',
    outcome: blocked ? 'blocked' : 'failed',
    timestamp: new Date(now).toISOString(),
    requestId: cleanId(info.context?.requestId) ?? randomUUID().slice(0, 12),
    sourceId: cleanId(info.context?.sourceId),
    hostname,
    blockReason: reason,
    redirectCount: Math.max(0, info.redirectCount | 0),
    runtimeEnv: runtimeEnv(),
    timeoutMs: info.timeoutMs,
    policy,
    ...(suppressed > 0 ? { suppressed } : {})
  };
  try {
    sink(JSON.stringify(event));
  } catch {
    // Log hatası isteği etkilemez.
  }
  return event;
}
