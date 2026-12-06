import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isSameOriginRequest } from '@/lib/auth/csrf';
import {
  PANEL_SESSION_COOKIE_NAME,
  getSessionCookieOptions
} from '@/lib/auth/session-cookie';
import { SCANNER_SESSION_MAX_MS } from '@/lib/auth/session';
import {
  isSixDigitGateInput,
  normalizeScannerGateInput,
  redeemScannerGateCode,
} from '@/lib/auth/scanner-gate';
import {
  buildGateScopeToken,
  SCANNER_GATE_SCOPE_COOKIE,
  gateScopeCookieOptions
} from '@/lib/auth/scanner-gate-scope';
import { rateLimitOrNull } from '@/lib/security/rate-limit';

const bodySchema = z.object({
  code: z
    .string()
    .trim()
    .min(6, 'Kapı kodunu girin')
    .max(1024, 'Kapı kodu çok uzun')
});

export async function POST(request: NextRequest) {
  const limited = rateLimitOrNull(request, 'auth-scanner-gate', 120, 60_000);
  if (limited) return limited;

  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Geçersiz istek' }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Geçersiz istek gövdesi' }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Geçersiz kod' },
      { status: 400 }
    );
  }

  const normalized = normalizeScannerGateInput(parsed.data.code);

  if (isSixDigitGateInput(normalized)) {
    return NextResponse.json(
      {
        error:
          "Sadece numarayı değil, 'Kodu kopyala' ile gelen tam kodu yapıştırın"
      },
      { status: 400 }
    );
  }

  const redeemed = await redeemScannerGateCode(normalized);
  if (!redeemed) {
    return NextResponse.json(
      { error: 'Kapı kodu geçersiz veya süresi dolmuş' },
      { status: 401 }
    );
  }

  let gateScopeToken: string | undefined;
  if (redeemed.eventId) {
    gateScopeToken = buildGateScopeToken({
      eventId: redeemed.eventId,
      organizerId: redeemed.organizerId,
      exp: redeemed.expiresAt
    });
  }

  const response = NextResponse.json({
    success: true,
    email: redeemed.email,
    redirect: '/tarayici',
    // Capacitor: cookie silinse bile tarayıcı bu token'larla çalışır
    sessionToken: redeemed.sessionCookie,
    gateScopeToken: gateScopeToken ?? null
  });

  const sessionTtlSec = Math.max(
    60,
    Math.floor(
      Math.min(redeemed.expiresAt - Date.now(), SCANNER_SESSION_MAX_MS) / 1000
    )
  );
  response.cookies.set(
    PANEL_SESSION_COOKIE_NAME,
    redeemed.sessionCookie,
    getSessionCookieOptions(sessionTtlSec)
  );

  if (gateScopeToken && redeemed.eventId) {
    const scopeTtlSec = Math.max(
      60,
      Math.floor((redeemed.expiresAt - Date.now()) / 1000)
    );
    response.cookies.set(
      SCANNER_GATE_SCOPE_COOKIE,
      gateScopeToken,
      gateScopeCookieOptions(scopeTtlSec)
    );
  }

  return response;
}
