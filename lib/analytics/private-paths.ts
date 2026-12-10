/**
 * Analitiğe gitmemesi gereken adresler.
 *
 * `/bilet/{kod}?token=…`, `/davetiye/{token}` ve yazdırma sayfaları kapıda
 * kullanılabilir bilgi taşır (bilet kodu, doğrulama/davet token'ı). Bu
 * sayfaların yolu ve sorgu dizesi hiçbir analitik isteğine yazılmaz.
 */
const PRIVATE_PREFIXES = ['/bilet/', '/davetiye/', '/biletlerim/', '/eventjoy/'];

export function isPrivateTicketPath(pathname: string): boolean {
  return PRIVATE_PREFIXES.some((p) => pathname === p.slice(0, -1) || pathname.startsWith(p));
}

const SENSITIVE_PARAMS = ['token', 'id', 'code', 'inviteToken', 'oobCode', 'apiKey'];

/**
 * GA `page_location` için güvenli adres: özel bilet sayfalarında yalnız sabit
 * bir yer tutucu, diğer sayfalarda hassas sorgu parametreleri çıkarılmış adres.
 */
export function sanitizeAnalyticsUrl(href: string): string {
  try {
    const url = new URL(href);
    if (isPrivateTicketPath(url.pathname)) return `${url.origin}/bilet/[gizli]`;
    for (const key of SENSITIVE_PARAMS) url.searchParams.delete(key);
    url.hash = '';
    return url.toString();
  } catch {
    return '';
  }
}
