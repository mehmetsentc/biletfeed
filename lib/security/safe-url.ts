import { pinnedFetch, SsrfBlockedError } from '@/lib/security/pinned-fetch';
import { logSsrfEvent, type SsrfLogContext } from '@/lib/security/ssrf-log';

const PRIVATE_HOST =
  /^(localhost|127\.|10\.|0\.|169\.254\.|::1$|\[::1\])|^(172\.(1[6-9]|2\d|3[01])\.)|^(192\.168\.)/i;

const ALLOWED_HOST_SUFFIXES = [
  'firebasestorage.googleapis.com',
  'storage.googleapis.com',
  'googleusercontent.com',
  'blob.vercel-storage.com',
  'public.blob.vercel-storage.com'
];

function siteHosts(): string[] {
  const hosts: string[] = ['biletfeed.com', 'www.biletfeed.com'];
  for (const raw of [
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.NEXT_PUBLIC_SITE_URL
  ]) {
    if (!raw) continue;
    try {
      hosts.push(new URL(raw).hostname.toLowerCase());
    } catch {
      /* ignore */
    }
  }
  const bucket = (
    process.env.FIREBASE_STORAGE_BUCKET ||
    process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET ||
    ''
  )
    .trim()
    .toLowerCase();
  if (bucket) hosts.push(bucket);
  return hosts;
}

export function isPrivateHostname(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'metadata.google.internal' || host.endsWith('.internal')) {
    return true;
  }
  return PRIVATE_HOST.test(host);
}

export function isAllowedMapImageHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (isPrivateHostname(host)) return false;
  if (siteHosts().includes(host)) return true;
  return ALLOWED_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`)
  );
}

/** Organizatör harita URL’si — SSRF’ye açık iç ağ / metadata adreslerini reddeder */
export function assertSafePublicImageUrl(raw: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('Geçersiz görsel adresi');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Harita görseli yalnızca HTTPS olmalıdır');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Geçersiz görsel adresi');
  }
  if (!isAllowedMapImageHost(parsed.hostname)) {
    throw new Error('Harita görseli bu kaynaktan indirilemez');
  }
  return parsed;
}

export async function fetchAllowedImageAsBase64(
  rawUrl: string,
  options?: { maxBytes?: number; timeoutMs?: number }
): Promise<{ mime: string; data: string }> {
  assertSafePublicImageUrl(rawUrl);
  const maxBytes = options?.maxBytes ?? 8 * 1024 * 1024;
  let res;
  try {
    // GÖREV 07.2: IP sabitlemeli istemci; her yönlendirme adımı sabit host listesiyle yeniden doğrulanır.
    res = await pinnedFetch(rawUrl, {
      timeoutMs: options?.timeoutMs ?? 10_000,
      maxBytes,
      maxRedirects: 1,
      log: { policy: 'map-image' },
      headers: { Accept: 'image/*' },
      validateUrl: (u) => {
        assertSafePublicImageUrl(u.toString());
      }
    });
  } catch (err) {
    if (err instanceof Error && err.message === 'Zaman aşımı') throw new Error('Harita görseli zaman aşımına uğradı');
    if (err instanceof Error && err.message === 'Yanıt çok büyük') throw new Error('Harita görseli çok büyük');
    throw err;
  }
  if (res.status < 200 || res.status >= 300) throw new Error('Harita görseli indirilemedi');
  const mime = res.contentType || 'image/jpeg';
  if (!mime.startsWith('image/')) {
    throw new Error('AI için görsel (JPG/PNG/WebP) gerekli — PDF desteklenmez');
  }
  return { mime, data: res.body.toString('base64') };
}


const MAX_REMOTE_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_REDIRECTS = 3;

/**
 * Herkese açık bir görseli güvenle indir (GÖREV 07.2: IP sabitlemeli): https/443, iç ağ /
 * metadata / ayrılmış adresler (tüm DNS sonuçları), DNS rebinding (tek çözümleme, sabit IP),
 * her yönlendirme adımı, akışta boyut sınırı, TLS doğrulaması açık.
 */
export async function fetchPublicImageBuffer(
  raw: string,
  init: { timeoutMs?: number; userAgent?: string; allowedHosts?: string[]; log?: SsrfLogContext } = {}
): Promise<Buffer> {
  const timeoutMs = init.timeoutMs ?? 12_000;
  const log: SsrfLogContext = { policy: 'public-image', ...init.log };
  if (isPrivateHostnameSafe(raw)) rejectPrivateEarly(raw, timeoutMs, log);
  const res = await pinnedFetch(raw, {
    timeoutMs,
    log,
    maxBytes: MAX_REMOTE_IMAGE_BYTES,
    maxRedirects: MAX_REDIRECTS,
    allowedHosts: init.allowedHosts,
    headers: { Accept: 'image/*', ...(init.userAgent ? { 'User-Agent': init.userAgent } : {}) },
    acceptContentType: (t) => t.startsWith('image/'),
    validateUrl: (u) => {
      if (isPrivateHostname(u.hostname)) throw new SsrfBlockedError('İç ağ adresi reddedildi');
    }
  });
  if (res.status < 200 || res.status >= 300) throw new Error(`Görsel indirilemedi: ${res.status}`);
  return res.body;
}

/** Ağa çıkmadan önceki iç ağ reddi — pinnedFetch'e ulaşmadığı için burada loglanır. */
function rejectPrivateEarly(raw: string, timeoutMs: number, log: SsrfLogContext): never {
  const err = new SsrfBlockedError('İç ağ adresi reddedildi');
  logSsrfEvent(err, { url: raw, redirectCount: 0, timeoutMs, context: log });
  throw err;
}

function isPrivateHostnameSafe(raw: string): boolean {
  try {
    return isPrivateHostname(new URL(raw).hostname);
  } catch {
    return true;
  }
}

/**
 * GÖREV 07.1/07.2 — Herkese açık METİN kaynağını (RSS/Atom) güvenle indir: yalnızca https/443;
 * iç ağ / localhost / metadata / ayrılmış adresler (TÜM DNS sonuçları) reddedilir; bağlantı
 * doğrulanan IP'ye sabitlenir (DNS rebinding penceresi yok); TLS doğrulaması açık; her
 * yönlendirme adımı yeniden doğrulanır (en fazla 3) ve `allowedHosts` verilmişse kaynak bazlı
 * izin listesine uymalıdır; gövde akışta boyut sınırıyla okunur; içerik türü metin/XML olmalıdır.
 */
export async function fetchPublicText(
  raw: string,
  init: { timeoutMs?: number; userAgent?: string; maxBytes?: number; accept?: RegExp; acceptHeader?: string; allowedHosts?: string[]; log?: SsrfLogContext } = {}
): Promise<string> {
  const accept = init.accept ?? /^(text\/|application\/(rss\+xml|atom\+xml|xml|rdf\+xml))/i;
  const timeoutMs = init.timeoutMs ?? 10_000;
  const log: SsrfLogContext = { policy: 'public-text', ...init.log };
  if (isPrivateHostnameSafe(raw)) rejectPrivateEarly(raw, timeoutMs, log);
  const res = await pinnedFetch(raw, {
    timeoutMs,
    log,
    maxBytes: init.maxBytes ?? 2_000_000,
    maxRedirects: MAX_REDIRECTS,
    allowedHosts: init.allowedHosts,
    headers: {
      'User-Agent': init.userAgent ?? 'BiletFeed-Bot/1.0',
      Accept: init.acceptHeader ?? 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9'
    },
    acceptContentType: (t) => accept.test(t),
    validateUrl: (u) => {
      if (isPrivateHostname(u.hostname)) throw new SsrfBlockedError('İç ağ adresi reddedildi');
    }
  });
  if (res.status < 200 || res.status >= 300) throw new Error(`Kaynak yanıtı ${res.status}`);
  return res.body.toString('utf8');
}

/** Kullanıcı/kaynak kaynaklı bağlantı yalnızca http(s) ve kimlik bilgisi içermiyorsa kabul edilir. */
export function safeExternalLink(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password) return null;
    if (isPrivateHostname(u.hostname)) return null;
    return u.toString();
  } catch {
    return null;
  }
}
