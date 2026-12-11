import { cookies } from 'next/headers';
import type { UserRole } from '@/types';
import { hasRole, ROLES } from '@/lib/auth/roles';
import {
  buildSignedSessionToken,
  verifySessionSignature
} from '@/lib/auth/session-crypto';
import { resolveSessionAccess } from '@/lib/services/user-queries';
import {
  isScannerGateSessionActive,
  isSessionRevoked,
  newSessionId
} from '@/lib/auth/session-revocation';
import { isDatabaseConfigured } from '@/lib/db/prisma';

// firebase-admin import YOK — ESM uyumsuzluğunu önlemek için

export const SESSION_COOKIE_NAME = 'session';
export const PANEL_SESSION_COOKIE_NAME = 'panel_session';
export const SESSION_EXPIRES_MS = 60 * 60 * 24 * 5 * 1000;
/**
 * Oturumun yenilemelerle uzatılabileceği mutlak üst sınır (ilk oluşturmadan itibaren).
 * İptal kayıtları bu süre dolunca güvenle temizlenebilir.
 */
export const SESSION_ABSOLUTE_MAX_MS = 30 * 24 * 60 * 60 * 1000;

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
  /**
   * Scanner oturumunu veren kapı kodu satırının kimliği (`scanner_gate_codes.id`).
   * Her istekte kodun hâlâ aktif olduğu doğrulanır (iptal / silme → oturum biter).
   * Bu sürüm öncesi scanner çerezlerinde yok.
   */
  scannerGateCodeId?: string;
  /** Oturum kimliği (sunucu taraflı iptal) — eski çerezlerde yok */
  sid?: string;
  /** Oturumun ilk oluşturulma zamanı (ms); yenilemelerde korunur */
  iat?: number;
  /** Firebase kimlik doğrulama zamanı (ms, ID token `auth_time`) — Firebase iptal kontrolü */
  aat?: number;
  /** Bu sürüm öncesi (sid/iat taşımayan) çerezden türetilmiş oturum */
  legacy?: boolean;
}

/** Yenilemede korunan oturum kimliği — iptal edilmiş oturum yeni kimlikle canlandırılamaz */
export type SessionContinuity = { sid?: string; iat?: number; aat?: number; legacy?: boolean };

type ResolveOptions = {
  /** Kapı kodu (scanner) oturumlarını kabul et — yalnızca tarama uçları */
  allowScanner?: boolean;
  /** Firebase iptal durumunu güncel doğrula (eski önbelleği kabul etme) */
  requireFresh?: boolean;
};

/** Oturum yenilemede korunacak kimlik alanları */
export function sessionContinuityOf(session: SessionUser): SessionContinuity {
  return { sid: session.sid, iat: session.iat, aat: session.aat, legacy: session.legacy };
}

export function buildSessionCookie(
  uid: string,
  email: string,
  role: UserRole,
  expiresMs = SESSION_EXPIRES_MS,
  continuity: SessionContinuity = {}
): string {
  const now = Date.now();
  const iat = continuity.iat ?? now;
  // Eski (sürüm öncesi) oturumlar uzatılmaz: mevcut 5 günlük süreleriyle sona erer.
  const maxLifetime = continuity.legacy ? SESSION_EXPIRES_MS : SESSION_ABSOLUTE_MAX_MS;
  return buildSignedSessionToken({
    uid,
    email,
    role,
    sid: continuity.sid ?? newSessionId(),
    iat,
    ...(typeof continuity.aat === 'number' ? { aat: continuity.aat } : {}),
    ...(continuity.legacy ? { lg: 1 } : {}),
    exp: Math.min(now + expiresMs, iat + maxLifetime)
  });
}

/** Kapı kodu ile verilen, yalnızca tarama yetkili oturum çerezi */
export function buildScannerSessionCookie(params: {
  uid: string;
  email: string;
  role: UserRole;
  organizerId: string;
  eventId?: string;
  /** Oturumu veren kapı kodu satırı (`scanner_gate_codes.id`) — iptal kontrolü için */
  gateCodeId?: string;
  /** Kapı kodunun bitiş zamanı (ms) — oturum bunu ve 24 saati aşmaz */
  gateExpiresAt: number;
}): string {
  const now = Date.now();
  const exp = Math.min(params.gateExpiresAt, now + SCANNER_SESSION_MAX_MS);
  return buildSignedSessionToken({
    sid: newSessionId(),
    iat: now,
    uid: params.uid,
    email: params.email,
    role: params.role,
    scope: SCANNER_SESSION_SCOPE,
    sOrg: params.organizerId,
    ...(params.eventId ? { sEv: params.eventId } : {}),
    ...(params.gateCodeId ? { gid: params.gateCodeId } : {}),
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
      iat?: number;
      aat?: number;
      lg?: number;
      sid?: string;
      scope?: string;
      sOrg?: string;
      sEv?: string;
      gid?: string;
      purpose?: string;
    };

    if (!parsed.uid || !parsed.exp) return null;
    if (Date.now() > parsed.exp) return null;
    // Amaçlı token'lar (ör. panel-handoff) oturum çerezi olarak kabul edilmez
    if (parsed.purpose !== undefined) return null;

    // Eski çerezlerde iat yok → en erken olası oluşturulma zamanı (iptal kesmelerine karşı ihtiyatlı)
    const legacyIat =
      parsed.exp - (parsed.scope === SCANNER_SESSION_SCOPE ? SCANNER_SESSION_MAX_MS : SESSION_EXPIRES_MS);
    const hasIat = typeof parsed.iat === 'number' && Number.isFinite(parsed.iat);
    const iat = hasIat ? (parsed.iat as number) : legacyIat;
    const legacy = !hasIat || parsed.lg === 1;
    if (Date.now() > iat + (legacy ? SESSION_EXPIRES_MS : SESSION_ABSOLUTE_MAX_MS)) return null;
    const base: SessionUser = {
      uid: parsed.uid,
      email: parsed.email,
      role: (parsed.role as UserRole) ?? ROLES.USER,
      iat,
      ...(typeof parsed.aat === 'number' && Number.isFinite(parsed.aat) ? { aat: parsed.aat } : {}),
      ...(legacy ? { legacy: true } : {}),
      ...(typeof parsed.sid === 'string' && parsed.sid ? { sid: parsed.sid } : {})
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
        scannerEventId: typeof parsed.sEv === 'string' ? parsed.sEv : undefined,
        ...(typeof parsed.gid === 'string' && parsed.gid ? { scannerGateCodeId: parsed.gid } : {})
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
    const access = await resolveSessionAccess(parsed.uid, parsed.email);
    if (access) {
      // Sunucu taraflı iptal: kopyalanmış / çıkış yapılmış / şifresi değişmiş oturumlar
      // Yetkili roller (admin/organizatör), kapı (QR) oturumları ve panel: Firebase
      // durumu güncel doğrulanmadan kabul edilmez (eski önbellek toleransı yok).
      const requireFresh =
        opts.requireFresh === true ||
        access.role !== ROLES.USER ||
        parsed.scope === SCANNER_SESSION_SCOPE;
      const revoked = await isSessionRevoked(
        { uid: parsed.uid, sid: parsed.sid, iat: parsed.iat ?? 0, authAt: parsed.aat, legacy: parsed.legacy },
        access.user,
        { requireFresh }
      );
      if (revoked) return null;
      // Kapı kodu oturumu: kodu iptal edilmiş / silinmiş / süresi dolmuşsa bir sonraki istekte biter
      if (parsed.scope === SCANNER_SESSION_SCOPE && !(await isScannerGateSessionActive(parsed))) {
        return null;
      }
      return { ...parsed, role: access.role };
    }
    if (isDatabaseConfigured()) {
      return null;
    }
  } catch {
    // DB / Firebase iptal kontrolü yapılamadı → fail-closed (production)
    if (process.env.NODE_ENV === 'production') {
      return null;
    }
  }

  return parsed;
}

/**
 * Bir oturum kimliğinin (sid/iat) hâlâ geçerli olup olmadığını doğrular —
 * çerez dışı taşıyıcılar (panel-handoff) için. Hata → false (fail-closed).
 */
export async function isSessionContinuityValid(params: {
  uid: string;
  email?: string;
  sid?: string;
  iat: number;
  aat?: number;
  legacy?: boolean;
}): Promise<boolean> {
  if (!params.sid) return false;
  if (Date.now() > params.iat + (params.legacy ? SESSION_EXPIRES_MS : SESSION_ABSOLUTE_MAX_MS)) return false;
  try {
    const access = await resolveSessionAccess(params.uid, params.email);
    if (!access) return !isDatabaseConfigured() && process.env.NODE_ENV !== 'production';
    return !(await isSessionRevoked(
      { uid: params.uid, sid: params.sid, iat: params.iat, authAt: params.aat, legacy: params.legacy },
      access.user,
      { requireFresh: true }
    ));
  } catch {
    return process.env.NODE_ENV !== 'production';
  }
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
