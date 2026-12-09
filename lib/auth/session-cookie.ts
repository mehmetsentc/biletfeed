import { getCookieDomain } from '@/lib/config/domain';

export const SESSION_COOKIE_NAME = 'session';
export const PANEL_SESSION_COOKIE_NAME = 'panel_session';

export function getSessionCookieOptions(maxAgeSeconds: number) {
  const cookieDomain = getCookieDomain();
  return {
    maxAge: maxAgeSeconds,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    ...(cookieDomain ? { domain: cookieDomain } : {})
  };
}

/**
 * Oturum çerezini hem `Domain=.kök` hem host-only kopyasıyla siler.
 *
 * `NextResponse.cookies.set` aynı ada sahip ikinci çağrıda ilkini ezer; bu yüzden
 * iki ayrı Set-Cookie başlığı doğrudan eklenir. Aksi halde production'da girişte
 * yazılan `.biletfeed.com` çerezi çıkıştan sonra da geçerli kalır.
 * Bu fonksiyon response üzerindeki son çerez işlemi olmalıdır.
 */
export function appendClearedAuthCookie(
  response: { headers: Headers },
  name: string
): void {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  const base =
    `${name}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax` +
    secure;
  const domain = getCookieDomain();
  if (domain) response.headers.append('set-cookie', `${base}; Domain=${domain}`);
  response.headers.append('set-cookie', base);
}
