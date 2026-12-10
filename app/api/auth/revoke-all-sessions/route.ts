import { NextRequest, NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/auth/csrf';
import { verifyPanelSessionCookie, verifySessionCookie } from '@/lib/auth/session';
import {
  PANEL_SESSION_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  appendClearedAuthCookie
} from '@/lib/auth/session-cookie';
import { SCANNER_GATE_SCOPE_COOKIE } from '@/lib/auth/scanner-gate-scope';
import { resolveDbUserForSession } from '@/lib/auth/session-user-resolve';
import {
  revokeAllSessionsForUserId,
  revokeFirebaseRefreshTokens
} from '@/lib/auth/session-revocation';
import { rateLimitOrNullAsync } from '@/lib/security/rate-limit';

/**
 * Tüm cihazlardan çıkış: kullanıcının bu andan önce oluşturulmuş bütün oturumları
 * (kopyalanmış çerezler dahil) sunucu tarafında geçersiz olur ve Firebase refresh
 * token'ları iptal edilir (diğer cihazlar sessizce yeni oturum açamaz).
 */
export async function POST(request: NextRequest) {
  const limited = await rateLimitOrNullAsync(request, 'auth-revoke-all', 10, 60_000);
  if (limited) return limited;

  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Geçersiz istek' }, { status: 403 });
  }

  const session = (await verifySessionCookie()) ?? (await verifyPanelSessionCookie());
  if (!session) {
    return NextResponse.json({ error: 'Oturum gerekli' }, { status: 401 });
  }

  try {
    const user = await resolveDbUserForSession(session.uid, session.email?.toLowerCase());
    if (!user) {
      return NextResponse.json({ error: 'Kullanıcı bulunamadı' }, { status: 404 });
    }
    await revokeAllSessionsForUserId(user.id);
    let firebaseRevoked = false;
    try {
      firebaseRevoked = await revokeFirebaseRefreshTokens(session.uid);
    } catch {
      // DB kesmesi uygulandı; Firebase iptali başarısız olsa da mevcut oturumlar geçersiz.
      firebaseRevoked = false;
    }

    const response = NextResponse.json({ success: true, firebaseRevoked });
    for (const name of [SESSION_COOKIE_NAME, PANEL_SESSION_COOKIE_NAME, SCANNER_GATE_SCOPE_COOKIE]) {
      appendClearedAuthCookie(response, name);
    }
    return response;
  } catch {
    return NextResponse.json({ error: 'Oturumlar sonlandırılamadı' }, { status: 503 });
  }
}
