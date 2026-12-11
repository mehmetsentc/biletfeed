/**
 * Müşteriye dönen API hata mesajı maskeleme (2026-12-11).
 *
 * Neden: ödeme uçları `err.message`'ı olduğu gibi müşteriye döndürüyordu;
 * Prisma/ağ/SDK hataları ve iç yapılandırma metinleri (sağlayıcı adı, env
 * ipucu) sızabiliyordu.
 *
 * Kural:
 * - Bilinen alan hataları (satış kilidi, ödeme hazırlığı, sağlayıcı/pilot
 *   reddi) Türkçe mesajını korur.
 * - Düz `Error` ile fırlatılan mevcut Türkçe alan mesajları ("Yeterli bilet
 *   kalmadı" vb.) iç hata görünümünde değilse korunur.
 * - Alt sınıf hatalar (TypeError, Prisma*, SDK hataları), geçici ağ hataları
 *   ve iç görünümlü metinler genel Türkçe mesaja çevrilir.
 * - Asıl hata yalnız sunucu kaydına yazılır (`logServerError`), sır maskelenir.
 *
 * PR #16'dan YALNIZ maskeleme fikri alındı; yeniden deneme (`withTransientRetry`,
 * `withDbRetry`) bilinçli olarak alınmadı: yazma ve iyzico initialize asla
 * otomatik yeniden denenmez (docs/DECISIONS.md, DB bağlantı politikası).
 */

export const GENERIC_PUBLIC_ERROR =
  'İşleminiz şu anda tamamlanamadı. Lütfen birkaç dakika sonra tekrar deneyin.';

export const PUBLIC_CONNECTION_ERROR =
  'Bağlantı kesildi. Lütfen birkaç saniye sonra tekrar deneyin.';

/** Mesajı müşteriye olduğu gibi gösterilebilen alan hatası sınıf adları. */
const PUBLIC_ERROR_NAMES = new Set([
  'PublicError',
  'PaidCheckoutDisabledError',
  'PaidCheckoutNotReadyError',
  'PaymentProviderUnavailableError',
  'PaidPilotRejectedError'
]);

/** Kendi mesajı müşteriye gösterilecek alan hatası. */
export class PublicError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PublicError';
  }
}

const TRANSIENT_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ETIMEDOUT',
  'ESOCKETTIMEDOUT',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPROTO',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
  'P1001',
  'P1017'
]);

const TRANSIENT_PATTERNS: RegExp[] = [
  /ECONNRESET/i,
  /ECONNREFUSED/i,
  /ECONNABORTED/i,
  /ETIMEDOUT/i,
  /ESOCKETTIMEDOUT/i,
  /EPIPE/i,
  /ENOTFOUND/i,
  /EAI_AGAIN/i,
  /EHOSTUNREACH/i,
  /ENETUNREACH/i,
  /socket hang up/i,
  /socket closed/i,
  /fetch failed/i,
  /network request failed/i,
  /connection terminated/i,
  /connection closed/i,
  /connection reset/i,
  /can't reach database/i,
  /timed out fetching a new connection/i,
  /server has closed the connection/i,
  /the connection is closed/i
];

/** Düz Error mesajında bile iç ayrıntı sayılan desenler. */
const INTERNAL_PATTERNS: RegExp[] = [
  /prisma|postgres|neon|sqlstate|pgbouncer|database|veritaban/i,
  /iyzipay|iyzico|tosla|paytr|stripe|parasut|paraşüt|resend|firebase/i,
  /openssl|undici|uv_interface|stack|node_modules/i,
  /unexpected token|is not valid json|json at position/i,
  /cannot read|undefined|null\b|is not a function|is not defined/i,
  /yapılandırılmamış|ortam değişken|env\b|api[_ -]?key|secret|token|şifre|password/i,
  /https?:\/\//i,
  /^(read|write|connect|getaddrinfo)\s+\S+/i,
  /^[A-Z]{2,}[A-Z0-9_]*$/
];

function errorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object' || !('code' in error)) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

function collectErrorText(error: unknown, depth = 0): string {
  if (depth > 4 || error == null) return '';
  if (typeof error === 'string') return error;
  if (error instanceof Error) {
    const cause = 'cause' in error ? collectErrorText(error.cause, depth + 1) : '';
    return [error.message, error.name, errorCode(error), cause].filter(Boolean).join(' ');
  }
  if (typeof error === 'object') {
    const rec = error as { message?: unknown; code?: unknown; cause?: unknown };
    return [rec.message, rec.code, collectErrorText(rec.cause, depth + 1)]
      .filter((v) => typeof v === 'string' && v.length > 0)
      .join(' ');
  }
  return String(error);
}

export function isTransientNetworkError(error: unknown): boolean {
  let cur: unknown = error;
  for (let depth = 0; depth < 5 && cur && typeof cur === 'object'; depth++) {
    const code = errorCode(cur)?.toUpperCase();
    if (code && TRANSIENT_CODES.has(code)) return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  const text = collectErrorText(error);
  return TRANSIENT_PATTERNS.some((p) => p.test(text));
}

function looksInternal(message: string): boolean {
  const trimmed = message.trim();
  if (!trimmed || trimmed.length > 300) return true;
  return INTERNAL_PATTERNS.some((p) => p.test(trimmed));
}

export function isPublicDomainError(error: unknown): error is Error {
  return error instanceof Error && PUBLIC_ERROR_NAMES.has(error.name);
}

/** Müşteriye gösterilecek mesaj. */
export function publicApiErrorMessage(error: unknown, fallback = GENERIC_PUBLIC_ERROR): string {
  if (isPublicDomainError(error)) return error.message;
  if (isTransientNetworkError(error)) return PUBLIC_CONNECTION_ERROR;
  // Yalnız düz Error: alt sınıflar (TypeError, Prisma*, SDK) her zaman maskelenir.
  if (!(error instanceof Error) || Object.getPrototypeOf(error) !== Error.prototype) return fallback;
  const message = error.message.trim();
  if (looksInternal(message)) return fallback;
  return message;
}

/** Bilinen alan hatası mı yoksa maskelenen beklenmeyen hata mı? */
export function isMaskedError(error: unknown): boolean {
  return publicApiErrorMessage(error, '\u0000') === '\u0000';
}

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/postgres(?:ql)?:\/\/[^\s'"]+/gi, 'postgres://[gizli]'],
  [/\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]+/g, '[gizli-anahtar]'],
  [/\bsandbox-[A-Za-z0-9]{8,}/g, '[gizli-anahtar]'],
  [/\bBearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [gizli]'],
  [/\bTR\d{2}[\d\s]{20,30}\b/g, '[IBAN]'],
  [/(api[_-]?key|secret|password|token)\s*[=:]\s*\S+/gi, '$1=[gizli]']
];

export function redactSecrets(text: string): string {
  let out = text;
  for (const [re, rep] of SECRET_PATTERNS) out = out.replace(re, rep);
  return out;
}

/** Sunucu kaydı: ad, kod ve sırları maskelenmiş kısa mesaj (gövde/env yazılmaz). */
export function logServerError(scope: string, error: unknown): void {
  const name = error instanceof Error ? error.name : typeof error;
  const message = redactSecrets(collectErrorText(error)).slice(0, 500);
  const code = errorCode(error);
  const reasons =
    error && typeof error === 'object' && 'reasons' in error
      ? (error as { reasons?: unknown }).reasons
      : error && typeof error === 'object' && 'reason' in error
        ? (error as { reason?: unknown }).reason
        : undefined;
  console.error(`[${scope}] error`, JSON.stringify({ name, code, message, reasons }));
}
