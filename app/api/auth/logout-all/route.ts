import { NextRequest, NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/auth/csrf';
import {
  PANEL_SESSION_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  appendClearedAuthCookie
} from '@/lib/auth/session-cookie';
import { SCANNER_GATE_SCOPE_COOKIE } from '@/lib/auth/scanner-gate-scope';
import { revokeSessionTokens } from '@/lib/auth/session-revocation';

const AUTH_COOKIES = [
  SESSION_COOKIE_NAME,
  PANEL_SESSION_COOKIE_NAME,
  SCANNER_GATE_SCOPE_COOKIE
] as const;

/** Domain'li + host-only kopyaları temizler */
function clearAuthCookies(response: NextResponse) {
  for (const name of AUTH_COOKIES) appendClearedAuthCookie(response, name);
}

/** Tüm yüzey oturumlarını sil (site + panel + kapı scope) */
export async function DELETE(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Geçersiz istek' }, { status: 403 });
  }

  // Sunucu taraflı iptal: kopyalanmış çerez de geçersiz olur
  let revokeFailed = false;
  try {
    await revokeSessionTokens(
      [
        request.cookies.get(SESSION_COOKIE_NAME)?.value,
        request.cookies.get(PANEL_SESSION_COOKIE_NAME)?.value
      ],
      'logout'
    );
  } catch {
    revokeFailed = true;
  }

  // Çerezler her durumda temizlenir; iptal başarısızsa istemci bilgilendirilir
  const response = NextResponse.json(
    { success: !revokeFailed, ...(revokeFailed ? { error: 'revoke_failed' } : {}) },
    { status: revokeFailed ? 503 : 200 }
  );
  clearAuthCookies(response);
  return response;
}

export async function POST(request: NextRequest) {
  return DELETE(request);
}
