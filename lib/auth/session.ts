import { cookies } from 'next/headers';
import type { UserRole } from '@/types';
import { hasRole, ROLES } from '@/lib/auth/roles';
import {
  buildSignedSessionToken,
  verifySessionSignature
} from '@/lib/auth/session-crypto';
import { resolveUserRoleForSession } from '@/lib/services/user-queries';
import { isDatabaseConfigured } from '@/lib/db/prisma';

// firebase-admin import YOK — ESM uyumsuzluğunu önlemek için

export const SESSION_COOKIE_NAME = 'session';
export const PANEL_SESSION_COOKIE_NAME = 'panel_session';
export const SESSION_EXPIRES_MS = 60 * 60 * 24 * 5 * 1000;

/** Kapı kodu oturumu: yalnızca QR tarama; panel / organizatör API'leri reddeder. */
export const SCANNER_SESSION_SCOPE = 'scanner';
/** Kapı kodu oturumunun azami ömrü */
export const SCANNER_SESSION_MAX_MS = 24 * 60 * 60 * 1000;

export interface SessionUser {
  uid: string;
  email?: string;
  role: UserRole;
  /** 'scanner' → kapı kodu ile açılmış, yalnızca tarama yetkili oturum */
  scope?: typeof SCANNER_SESSION_SCOPE;
  scannerOrganizerId?: string;
  scannerEventId?: string;
}

type ResolveOptions = {
  /** Kapı kodu (scanner) oturumlarını kabul et — yalnızca tarama uçları */
  allowScanner?: boolean;
};

export function buildSessionCookie(
  uid: string,
  email: string,
  role: UserRole,
  expiresMs = SESSION_EXPIRES_MS
): string {
  return buildSignedSessionToken({
    uid,
    email,
    role,
    exp: Date.now() + expiresMs
  });
}

/** Kapı kodu ile verilen, yalnızca tarama yetkili oturum çerezi */
export function buildScannerSessionCookie(params: {
  uid: string;
  email: string;
  role: UserRole;
  organizerId: string;
  eventId?: string;
  /** Kapı kodunun bitiş zamanı (ms) — oturum bunu ve 24 saati aşmaz */
  gateExpiresAt: number;
}): string {
  const exp = Math.min(params.gateExpiresAt, Date.now() + SCANNER_SESSION_MAX_MS);
  return buildSignedSessionToken({
    uid: params.uid,
    email: params.email,
    role: params.role,
    scope: SCANNER_SESSION_SCOPE,
    sOrg: params.organizerId,
    ...(params.eventId ? { sEv: params.eventId } : {}),
    exp
  });
}

function verifySimpleSession(token: string): SessionUser | null {
  try {
    const dotIdx = token.lastIndexOf('.');
    if (dotIdx === -1) return null;

    const b64 = token.slice(0, dotIdx);
    const sig = token.slice(dotIdx + 1);

    if (!verifySessionSignature(b64, sig)) return null;

    const parsed = JSON.parse(Buffer.from(b64, 'base64url').toString()) as {
      uid?: string;
      email?: string;
      role?: string;
      exp?: number;
      scope?: string;
      sOrg?: string;
      sEv?: string;
    };

    if (!parsed.uid || !parsed.exp) return null;
    if (Date.now() > parsed.exp) return null;

    const base: SessionUser = {
      uid: parsed.uid,
      email: parsed.email,
      role: (parsed.role as UserRole) ?? ROLES.USER
    };
    if (parsed.scope !== undefined) {
      // Bilinmeyen kapsam → reddet; scanner kapsamı organizatör kimliği taşımalı
      if (parsed.scope !== SCANNER_SESSION_SCOPE || typeof parsed.sOrg !== 'string') {
        return null;
      }
      return {
        ...base,
        scope: SCANNER_SESSION_SCOPE,
        scannerOrganizerId: parsed.sOrg,
        scannerEventId: typeof parsed.sEv === 'string' ? parsed.sEv : undefined
      };
    }
    return base;
  } catch {
    return null;
  }
}

/** Cookie veya Bearer token değeri — imza + süre + DB rol */
export async function resolveSessionFromToken(
  token: string | undefined,
  opts: ResolveOptions = {}
): Promise<SessionUser | null> {
  if (!token) return null;

  const parsed = verifySimpleSession(token);
  if (!parsed) return null;
  if (parsed.scope === SCANNER_SESSION_SCOPE && !opts.allowScanner) return null;

  try {
    const dbRole = await resolveUserRoleForSession(parsed.uid, parsed.email);
    if (dbRole) {
      return { ...parsed, role: dbRole };
    }
    if (isDatabaseConfigured()) {
      return null;
    }
  } catch {
    if (process.env.NODE_ENV === 'production') {
      return null;
    }
  }

  return parsed;
}

async function resolveSessionFromCookieValue(
  token: string | undefined,
  opts: ResolveOptions = {}
): Promise<SessionUser | null> {
  return resolveSessionFromToken(token, opts);
}

async function resolveSessionFromBearerHeader(
  opts: ResolveOptions = {}
): Promise<SessionUser | null> {
  try {
    const { headers } = await import('next/headers');
    const h = await headers();
    const auth = h.get('authorization');
    if (!auth?.toLowerCase().startsWith('bearer ')) return null;
    return resolveSessionFromToken(auth.slice(7).trim(), opts);
  } catch {
    return null;
  }
}

export async function verifySessionCookie(): Promise<SessionUser | null> {
  try {
    const cookieStore = await cookies();
    return resolveSessionFromCookieValue(
      cookieStore.get(SESSION_COOKIE_NAME)?.value
    );
  } catch {
    return null;
  }
}

/** Organizatör panel oturumu — ana site oturumundan bağımsız */
export async function verifyPanelSessionCookie(
  opts: ResolveOptions = {}
): Promise<SessionUser | null> {
  try {
    const cookieStore = await cookies();
    const fromCookie = await resolveSessionFromCookieValue(
      cookieStore.get(PANEL_SESSION_COOKIE_NAME)?.value,
      opts
    );
    if (fromCookie) return fromCookie;
    // Capacitor / kapı: cookie silinmiş olsa bile Authorization Bearer
    return resolveSessionFromBearerHeader(opts);
  } catch {
    return null;
  }
}

/**
 * Panel layout / API — panel_session birincil; ana site `session` SSO yedek.
 * (Eski oturumlarda yalnızca `session` yazılmış olabilir; panel alt alanında
 * çerez yok sanılıp /giris ↔ /baslangic yenileme döngüsü oluşmasın.)
 */
export async function verifyOrganizerPanelSession(): Promise<SessionUser | null> {
  return (await verifyPanelSessionCookie()) ?? (await verifySessionCookie());
}

/**
 * QR tarama uçları — tam panel oturumu VEYA kapı kodu (scanner) oturumu.
 * Bu fonksiyonu yalnızca tarama ile ilgili uçlarda kullanın.
 */
export async function verifyScannerCapableSession(): Promise<SessionUser | null> {
  return (
    (await verifyPanelSessionCookie({ allowScanner: true })) ??
    (await verifySessionCookie())
  );
}

export function isScannerScopedSession(
  session: SessionUser | null | undefined
): boolean {
  return session?.scope === SCANNER_SESSION_SCOPE;
}

export function sessionHasRole(
  session: SessionUser | null,
  requiredRole: UserRole
): boolean {
  if (!session) return false;
  return hasRole(session.role, requiredRole);
}
