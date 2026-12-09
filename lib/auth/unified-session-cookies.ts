import { NextResponse } from 'next/server';
import {
  PANEL_SESSION_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  getSessionCookieOptions
} from '@/lib/auth/session-cookie';
import {
  SESSION_EXPIRES_MS,
  buildSessionCookie,
  type SessionContinuity
} from '@/lib/auth/session';
import type { UserRole } from '@/types';

/** Aynı kullanıcı için ana site + panel + admin SSO — iki çerezi birlikte yazar */
export function setUnifiedAuthCookies(
  response: NextResponse,
  uid: string,
  email: string,
  role: string,
  expiresMs: number = SESSION_EXPIRES_MS,
  /** Yenilemede mevcut oturum kimliği (sid/iat) korunur; yeni girişte boş bırakın */
  continuity: SessionContinuity = {}
): NextResponse {
  const token = buildSessionCookie(uid, email, role as UserRole, expiresMs, continuity);
  const options = getSessionCookieOptions(expiresMs / 1000);
  response.cookies.set(SESSION_COOKIE_NAME, token, options);
  response.cookies.set(PANEL_SESSION_COOKIE_NAME, token, options);
  return response;
}
