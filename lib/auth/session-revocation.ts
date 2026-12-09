import { randomBytes } from 'crypto';
import { prisma, isDatabaseConfigured } from '@/lib/db/prisma';
import { verifySignedSessionToken } from '@/lib/auth/session-crypto';

/**
 * Sunucu taraflı oturum iptali.
 *
 * Oturum çerezi HMAC imzalı ve durumsuzdur; tarayıcıdan silmek kopyalanmış
 * çerezi geçersiz kılmaz. Her oturum `sid` (rastgele kimlik) ve `iat`
 * (oluşturulma, ms) taşır. Doğrulama (`resolveSessionFromToken`) her istekte:
 *  1. `users.sessions_valid_after` — bu andan önce oluşturulan oturumlar
 *     geçersiz (tüm cihazlardan çıkış, şifre değişimi/sıfırlama, engelleme).
 *  2. `auth_session_revocations` — tek oturumun çıkışı (`sid`).
 *  3. Firebase Admin `tokensValidAfterTime` / `disabled` — şifre sıfırlama ve
 *     hesap engellemesi uygulama dışında (Firebase) gerçekleşir; uid başına
 *     kısa önbellekle kontrol edilir.
 * Herhangi bir kontrol yapılamazsa (DB/Firebase erişilemez) oturum reddedilir
 * (fail-closed). Firebase için yalnızca son başarılı kontrol yeterince
 * yeniyse önbellek kullanılır.
 */

export type RevocationSubject = {
  uid: string;
  sid?: string;
  /** Oturumun oluşturulma zamanı (ms). Eski çerezlerde tahmini değer. */
  iat: number;
};

export type RevocationUserRow = {
  id: string;
  sessionsValidAfter: Date | null;
};

/** = SESSION_ABSOLUTE_MAX_MS (session.ts ile döngüsel import olmaması için kopya; testle eşitliği doğrulanır) */
export const SESSION_REVOCATION_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export function newSessionId(): string {
  return randomBytes(16).toString('base64url');
}

// ── Firebase Admin kontrolü (uid başına önbellek) ─────────────────────────────

const FIREBASE_CHECK_TTL_MS = 60_000;
/** Firebase erişilemezken son başarılı kontrolün kabul edilebileceği azami yaş */
const FIREBASE_STALE_GRACE_MS = 15 * 60_000;

type FirebaseState = { checkedAt: number; validAfterMs: number; disabled: boolean };
const firebaseCache = new Map<string, FirebaseState>();

type FirebaseLookup = (uid: string) => Promise<{ validAfterMs: number; disabled: boolean } | null>;

let firebaseLookupOverride: FirebaseLookup | null = null;

/** Test kancası */
export function __setFirebaseLookupForTests(fn: FirebaseLookup | null): void {
  firebaseLookupOverride = fn;
  firebaseCache.clear();
}

async function defaultFirebaseLookup(
  uid: string
): Promise<{ validAfterMs: number; disabled: boolean } | null> {
  const admin = await import('@/lib/firebase/admin');
  if (!admin.isFirebaseAdminConfigured()) return null;
  try {
    const user = await admin.getAdminAuth().getUser(uid);
    const validAfter = user.tokensValidAfterTime ? Date.parse(user.tokensValidAfterTime) : 0;
    return { validAfterMs: Number.isFinite(validAfter) ? validAfter : 0, disabled: user.disabled === true };
  } catch (err) {
    const code = (err as { code?: string })?.code;
    // Firebase'de kullanıcı yok → hesap silinmiş; oturum geçersiz
    if (code === 'auth/user-not-found') return { validAfterMs: Number.MAX_SAFE_INTEGER, disabled: true };
    throw err;
  }
}

/**
 * Firebase durumuna göre oturum iptal edilmiş mi?
 * `null` → Admin SDK yapılandırılmamış (yerel / izole olmayan Preview): kontrol yok.
 */
async function isRevokedByFirebase(subject: RevocationSubject): Promise<boolean | null> {
  const now = Date.now();
  const cached = firebaseCache.get(subject.uid);
  let state: FirebaseState | undefined =
    cached && now - cached.checkedAt < FIREBASE_CHECK_TTL_MS ? cached : undefined;

  if (!state) {
    try {
      const lookup = firebaseLookupOverride ?? defaultFirebaseLookup;
      const result = await lookup(subject.uid);
      if (result === null) return null;
      state = { checkedAt: now, ...result };
      firebaseCache.set(subject.uid, state);
    } catch {
      if (cached && now - cached.checkedAt < FIREBASE_STALE_GRACE_MS) {
        state = cached;
      } else {
        throw new Error('firebase_revocation_check_unavailable');
      }
    }
  }

  if (state.disabled) return true;
  return subject.iat < state.validAfterMs;
}

// ── Doğrulama ─────────────────────────────────────────────────────────────────

/**
 * Oturum iptal edilmiş mi? Hata durumunda istisna fırlatır (çağıran reddeder).
 */
export async function isSessionRevoked(
  subject: RevocationSubject,
  user: RevocationUserRow | null
): Promise<boolean> {
  if (user?.sessionsValidAfter && subject.iat < user.sessionsValidAfter.getTime()) {
    return true;
  }

  if (subject.sid) {
    const row = await prisma.authSessionRevocation.findUnique({
      where: { sid: subject.sid },
      select: { sid: true }
    });
    if (row) return true;
  }

  const byFirebase = await isRevokedByFirebase(subject);
  return byFirebase === true;
}

// ── İptal işlemleri ───────────────────────────────────────────────────────────

async function findUserIdForUid(uid: string, email?: string): Promise<string | null> {
  const { resolveDbUserForSession } = await import('@/lib/auth/session-user-resolve');
  const user = await resolveDbUserForSession(uid, email);
  return user?.id ?? null;
}

/**
 * Oturum oluşturma: ID token kullanıcının oturum kesme zamanından (tüm cihazlardan
 * çıkış) önce verilmişse reddedilir — eski token ile oturum yeniden canlandırılamaz.
 */
export async function isIdTokenBeforeUserCutoff(
  uid: string,
  email: string | undefined,
  issuedAtMs: number
): Promise<boolean> {
  if (!isDatabaseConfigured()) return false;
  const { resolveDbUserForSession } = await import('@/lib/auth/session-user-resolve');
  const user = await resolveDbUserForSession(uid, email?.trim().toLowerCase());
  const cutoff = user?.sessionsValidAfter?.getTime();
  // JWT iat saniye hassasiyetinde: kesme ile aynı saniyede alınan yeni token reddedilmesin
  return typeof cutoff === 'number' && issuedAtMs < Math.floor(cutoff / 1000) * 1000;
}

/** Firebase refresh token'larını iptal eder (diğer cihazlarda yeni ID token alınamaz). */
export async function revokeFirebaseRefreshTokens(uid: string): Promise<boolean> {
  const admin = await import('@/lib/firebase/admin');
  if (!admin.isFirebaseAdminConfigured()) return false;
  await admin.getAdminAuth().revokeRefreshTokens(uid);
  firebaseCache.delete(uid);
  return true;
}

/** Kullanıcının bu andan önce oluşturulmuş TÜM oturumlarını iptal eder. */
export async function revokeAllSessionsForUserId(userId: string, at: Date = new Date()): Promise<void> {
  // Daha geç bir kesme varsa geri almaz.
  await prisma.$executeRaw`
    UPDATE "users"
    SET "sessions_valid_after" = GREATEST(COALESCE("sessions_valid_after", ${at}), ${at})
    WHERE "id" = ${userId}::uuid`;
}

export type ParsedSessionToken = {
  uid: string;
  email?: string;
  sid?: string;
  exp: number;
};

/** İmzası geçerli çerez değerini çözer (süresi dolmuş olsa da) — çıkışta iptal için. */
export function parseSessionTokenForRevocation(token: string | undefined): ParsedSessionToken | null {
  if (!token) return null;
  const payload = verifySignedSessionToken(token);
  if (!payload || typeof payload.uid !== 'string' || typeof payload.exp !== 'number') return null;
  if (payload.purpose !== undefined) return null;
  return {
    uid: payload.uid,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    sid: typeof payload.sid === 'string' ? payload.sid : undefined,
    exp: payload.exp
  };
}

/**
 * Çıkış: verilen çerez değerlerinin oturumlarını sunucu tarafında iptal eder.
 * `sid` taşımayan (bu sürüm öncesi) çerezlerde tekil iptal mümkün olmadığından
 * kullanıcının tüm eski oturumları kesme zamanıyla iptal edilir.
 * DB yapılandırılmamışsa sessizce geçer (yerel geliştirme).
 */
export async function revokeSessionTokens(
  tokens: Array<string | undefined>,
  reason = 'logout'
): Promise<{ revoked: number; userWide: number }> {
  if (!isDatabaseConfigured()) return { revoked: 0, userWide: 0 };
  const parsed = tokens
    .map(parseSessionTokenForRevocation)
    .filter((p): p is ParsedSessionToken => p !== null);

  let revoked = 0;
  let userWide = 0;
  const seen = new Set<string>();
  for (const t of parsed) {
    const key = t.sid ?? `legacy:${t.uid}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const userId = await findUserIdForUid(t.uid, t.email);
    if (!userId) continue;

    if (t.sid) {
      await prisma.authSessionRevocation.upsert({
        where: { sid: t.sid },
        create: {
          sid: t.sid,
          userId,
          // Yenilemeler oturumu iat + mutlak sınırdan öteye uzatamaz → bu süreden sonra kayıt gereksiz
          expiresAt: new Date(Date.now() + SESSION_REVOCATION_RETENTION_MS),
          reason
        },
        update: {}
      });
      revoked += 1;
    } else {
      await revokeAllSessionsForUserId(userId);
      userWide += 1;
    }
  }
  return { revoked, userWide };
}

/** Süresi geçmiş iptal kayıtlarını temizler (çerez zaten geçersiz). */
export async function purgeExpiredSessionRevocations(now: Date = new Date()): Promise<number> {
  const res = await prisma.authSessionRevocation.deleteMany({ where: { expiresAt: { lt: now } } });
  return res.count;
}
