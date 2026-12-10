import { NextRequest, NextResponse } from 'next/server';
import { verifySignedSessionToken } from '@/lib/auth/session-crypto';
import { setUnifiedAuthCookies } from '@/lib/auth/unified-session-cookies';
import { SESSION_EXPIRES_MS, isSessionContinuityValid } from '@/lib/auth/session';
import { toPanelPublicPath } from '@/lib/auth/panel-paths';
import { sanitizeRedirectPath } from '@/lib/auth/safe-redirect';
import { getPanelUrl, panelLoginHref } from '@/lib/config/domain';
import { rateLimitOrNullAsync } from '@/lib/security/rate-limit';
import type { UserRole } from '@/types';

/**
 * Safari/panel handoff tüketimi — app'teki kullanıcı için çerez yazar, hedefe yönlendirir.
 */
export async function GET(request: NextRequest) {
  const limited = await rateLimitOrNullAsync(
    request,
    'auth-panel-bridge',
    60,
    60_000
  );
  if (limited) return limited;

  const token = request.nextUrl.searchParams.get('t');
  const rawRedirect = request.nextUrl.searchParams.get('redirect');
  const redirectPath = toPanelPublicPath(
    sanitizeRedirectPath(rawRedirect, '/baslangic')
  );

  // Production dışı host'larda panelLoginHref göreli döner; redirect mutlak URL ister
  const failUrl = new URL(
    panelLoginHref(
      redirectPath.startsWith('/organizator-panel')
        ? redirectPath
        : `/organizator-panel${redirectPath}`
    ),
    request.url
  );

  if (!token) {
    return NextResponse.redirect(failUrl);
  }

  const payload = verifySignedSessionToken(token);
  if (
    !payload ||
    payload.purpose !== 'panel-handoff' ||
    typeof payload.uid !== 'string' ||
    typeof payload.exp !== 'number' ||
    Date.now() > payload.exp
  ) {
    return NextResponse.redirect(failUrl);
  }

  const email = typeof payload.email === 'string' ? payload.email : '';
  const sid = typeof payload.sid === 'string' ? payload.sid : undefined;
  const iat = typeof payload.iat === 'number' ? payload.iat : undefined;
  const aat = typeof payload.aat === 'number' ? payload.aat : undefined;
  const legacy = payload.lg === 1;
  // Kaynak oturum iptal edildiyse (çıkış / tüm cihazlar / şifre) köprü yeni oturum açamaz
  if (
    iat === undefined ||
    !(await isSessionContinuityValid({ uid: payload.uid, email, sid, iat, aat, legacy }))
  ) {
    return NextResponse.redirect(failUrl);
  }

  const response = NextResponse.redirect(getPanelUrl(redirectPath));
  setUnifiedAuthCookies(
    response,
    payload.uid,
    email,
    (typeof payload.role === 'string' ? payload.role : 'ROLE_USER') as UserRole,
    SESSION_EXPIRES_MS,
    { sid, iat, aat, legacy }
  );
  return response;
}
