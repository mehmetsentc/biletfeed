import { NextRequest, NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/auth/csrf';
import { setUnifiedAuthCookies } from '@/lib/auth/unified-session-cookies';
import { SESSION_EXPIRES_MS } from '@/lib/auth/session';
import {
  SESSION_COOKIE_NAME,
  appendClearedAuthCookie
} from '@/lib/auth/session-cookie';
import {
  EmailVerificationRequiredError,
  syncUserToDB
} from '@/lib/auth/sync-user';
import { RevokedIdTokenError, verifyIdTokenViaRestApi } from '@/lib/auth/verify-id-token';
import { isIdTokenBeforeUserCutoff } from '@/lib/auth/session-revocation';
import { rateLimitOrNullAsync } from '@/lib/security/rate-limit';

export async function POST(request: NextRequest) {
  try {
    const limited = await rateLimitOrNullAsync(request, 'auth-session', 60, 60_000);
    if (limited) return limited;

    if (!isSameOriginRequest(request)) {
      return NextResponse.json({ error: 'Geçersiz istek' }, { status: 403 });
    }

    const body = (await request.json()) as { idToken?: string };
    const { idToken } = body;
    if (!idToken) {
      return NextResponse.json({ error: 'Token gerekli' }, { status: 400 });
    }

    const { uid, email, emailVerified, authTimeMs } = await verifyIdTokenViaRestApi(idToken);
    if (await isIdTokenBeforeUserCutoff(uid, email, authTimeMs)) {
      throw new RevokedIdTokenError();
    }
    const role = await syncUserToDB(uid, email, emailVerified);

    const response = NextResponse.json({ success: true, role });
    setUnifiedAuthCookies(response, uid, email, role, SESSION_EXPIRES_MS, { aat: authTimeMs });
    return response;
  } catch (err) {
    if (err instanceof RevokedIdTokenError) {
      return NextResponse.json(
        { error: 'Oturumunuz sonlandırıldı. Lütfen yeniden giriş yapın.', code: 'SESSION_REVOKED' },
        { status: 401 }
      );
    }
    if (err instanceof EmailVerificationRequiredError) {
      return NextResponse.json(
        {
          error:
            'Bu e-posta adresiyle kayıtlı bir hesap var. Devam etmek için e-postanıza gönderilen doğrulama bağlantısına tıklayın.',
          code: err.code
        },
        { status: 403 }
      );
    }
    const message =
      err instanceof Error && err.message.includes('NEXTAUTH_SECRET')
        ? 'Sunucu oturum anahtarı yapılandırılmamış (NEXTAUTH_SECRET).'
        : 'Oturum oluşturulamadı';
    return NextResponse.json({ error: message }, { status: 401 });
  }
}

export async function DELETE(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Geçersiz istek' }, { status: 403 });
  }

  // Yalnızca ana site `session` çerezi — panel/kapı oturumuna dokunma.
  // (Başarısız establish sonrası rollback panel_session'ı silmesin.)
  const response = NextResponse.json({ success: true });
  appendClearedAuthCookie(response, SESSION_COOKIE_NAME);
  return response;
}
