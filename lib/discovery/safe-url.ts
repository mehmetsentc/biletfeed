/**
 * Saf URL güvenlik kontrolleri (istemci + sunucu; Node API'si kullanmaz).
 * GÖREV 06.2 — bilet bağlantısı ve kaynak isteği için ortak kural seti.
 */

export const PRIVATE_HOST =
  /^(localhost|.*\.local|.*\.internal|0\.0\.0\.0|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?|\[?f[cd][0-9a-f]{2}:)/i;

/** Tam eşleşme veya alt alan adı; "bubilet.com.tr.evil.com" / "evilbubilet.com.tr" eşleşmez */
export function hostAllowed(hostname: string, allowed: readonly string[]): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  if (PRIVATE_HOST.test(h) || /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(':') || h.includes('xn--')) return false;
  return allowed.some((d) => h === d || h.endsWith(`.${d}`));
}

/** Satış platformu → izinli alan adları */
export const TICKET_LINK_DOMAINS: Readonly<Record<string, readonly string[]>> = {
  BILETIX: ['biletix.com'],
  PASSO: ['passo.com.tr'],
  BUBILET: ['bubilet.com.tr'],
  BILETINO: ['biletino.com'],
  BILETIMO: ['biletimo.com'],
  GECCE: ['gecce.com'],
  IZMIR_ACIK_VERI: ['kultursanat.izmir.bel.tr'],
  TICKETMASTER: ['ticketmaster.com', 'biletix.com', 'ticketmaster.com.tr', 'universe.com', 'ticketweb.com']
};

/** Açık yönlendirme parametreleri (başka siteye sekdirme) */
const REDIRECT_PARAMS = ['redirect', 'redirect_uri', 'return', 'returnurl', 'next', 'url', 'goto', 'continue', 'dest', 'target'];

export type TicketLinkProblem =
  | 'invalid'
  | 'not_https'
  | 'credentials'
  | 'host_not_allowed'
  | 'open_redirect'
  | 'unknown_platform';

/**
 * Harici bilet bağlantısını doğrular. Geçerliyse normalize edilmiş URL, değilse null.
 * Platformu bilinmeyen (admin girişli) bağlantılar yalnızca açıkça verilen
 * izin listesiyle kabul edilir.
 */
export function checkExternalTicketUrl(
  raw: string | null | undefined,
  platform: string | null | undefined,
  extraAllowed: readonly string[] = []
): { url: string | null; problem: TicketLinkProblem | null } {
  if (!raw?.trim()) return { url: null, problem: 'invalid' };
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return { url: null, problem: 'invalid' };
  }
  if (u.protocol !== 'https:') return { url: null, problem: 'not_https' };
  if (u.username || u.password) return { url: null, problem: 'credentials' };
  const allowed = [...(platform ? TICKET_LINK_DOMAINS[platform] ?? [] : []), ...extraAllowed];
  if (!allowed.length) return { url: null, problem: 'unknown_platform' };
  if (!hostAllowed(u.hostname, allowed)) return { url: null, problem: 'host_not_allowed' };
  for (const [k, v] of u.searchParams) {
    if (!REDIRECT_PARAMS.includes(k.toLowerCase())) continue;
    try {
      const target = new URL(v, u);
      if (!hostAllowed(target.hostname, allowed)) return { url: null, problem: 'open_redirect' };
    } catch {
      /* göreli değer — sorun değil */
    }
  }
  u.hash = '';
  return { url: u.toString(), problem: null };
}
