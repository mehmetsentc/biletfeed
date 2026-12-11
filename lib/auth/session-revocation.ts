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
  /**
   * Firebase kimlik doğrulama zamanı (ms, ID token `auth_time`). Yenilenen ID
   * token'ın yeni `iat` değeri değil, ilk kimlik doğrulama anı esas alınır.
   */
  authAt?: number;
  /** Sürüm öncesi çerezden türetilmiş oturum */
  legacy?: boolean;
};

export type RevocationCheckOptions = {
  /** Firebase durumu taze (≤ FIREBASE_CHECK_TTL_MS) doğrulanmalı; eski önbellek kabul edilmez */
  requireFresh?: boolean;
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

/** Firebase durumu uid başına bu süre önbellekte tutulur (Firebase dışı iptallerin azami gecikmesi) */
export const FIREBASE_CHECK_TTL_MS = 60_000;
/**
 * Firebase ERİŞİLEMEZKEN, yalnızca standart kullanıcı oturumlarında son başarılı
 * kontrolün kabul edilebileceği azami yaş. Yetkili roller, panel ve kapı (QR)
 * oturumlarında sıfırdır (requireFresh).
 */
export const FIREBASE_STALE_GRACE_MS = 5 * 60_000;

/**
 * Acil durum anahtarı: `SESSION_REVOCATION_FIREBASE_CHECK=off` yalnızca Firebase
 * kontrolünü kapatır; DB tabanlı iptal (çıkış, tüm cihazlar) her zaman çalışır.
 * Güvenli geri dönüş adayı — eski deployment'a dönmek iptalleri yok sayar.
 */
function isFirebaseCheckDisabled(): boolean {
  return process.env.SESSION_REVOCATION_FIREBASE_CHECK === 'off';
}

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
async function isRevokedByFirebase(
  subject: RevocationSubject,
  opts: RevocationCheckOptions = {}
): Promise<boolean | null> {
  if (isFirebaseCheckDisabled()) return null;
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
      if (!opts.requireFresh && cached && now - cached.checkedAt < FIREBASE_STALE_GRACE_MS) {
        state = cached;
      } else {
        throw new Error('firebase_revocation_check_unavailable');
      }
    }
  }

  if (state.disabled) return true;
  return isBeforeFirebaseValidSince(subject.authAt ?? subject.iat, state.validAfterMs);
}

/**
 * Firebase semantiği (Admin SDK `checkRevoked` ile aynı): `tokensValidAfterTime`
 * saniye hassasiyetindedir; kimlik doğrulama saniyesi bundan küçükse iptal.
 * Aynı saniyede, iptalden önce yapılmış kimlik doğrulama Firebase'de de
 * geçerli sayılır (≤1 sn pencere); DB tabanlı kesmeler milisaniye hassasiyetindedir.
 */
export function isBeforeFirebaseValidSince(authMs: number, validAfterMs: number): boolean {
  return Math.floor(authMs / 1000) < Math.floor(validAfterMs / 1000);
}

// ── Doğrulama ─────────────────────────────────────────────────────────────────

/**
 * Oturum iptal edilmiş mi? Hata durumunda istisna fırlatır (çağıran reddeder).
 */
export async function isSessionRevoked(
  subject: RevocationSubject,
  user: RevocationUserRow | null,
  opts: RevocationCheckOptions = {}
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

  const byFirebase = await isRevokedByFirebase(subject, opts);
  return byFirebase === true;
}

// ── Kapı kodu (scanner) oturumları ────────────────────────────────────────────

export type ScannerGateSessionSubject = {
  scannerOrganizerId?: string;
  scannerEventId?: string;
  scannerGateCodeId?: string;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Scanner oturumunu veren kapı kodu hâlâ aktif mi? (iptal = satır silinir)
 *
 * - `gid` taşıyan oturum: birincil anahtarla TEK sorgu; satır yoksa (iptal /
 *   silme / süre temizliği), süresi dolmuşsa veya organizatör/etkinlik eşleşmiyorsa
 *   oturum geçersiz.
 * - Bu sürüm öncesi oturum (`gid` yok): en fazla 24 saatlik doğal ömrü boyunca,
 *   yalnızca aynı organizatör + etkinlik için en az bir aktif kod varken kabul
 *   edilir (`organizer_id, expires_at` indeksi). Etkinliğin tüm kodları iptal
 *   edilirse eski oturumlar da hemen biter.
 * Hata → istisna (çağıran fail-closed reddeder).
 */
export async function isScannerGateSessionActive(
  subject: ScannerGateSessionSubject,
  now: Date = new Date()
): Promise<boolean> {
  const organizerId = subject.scannerOrganizerId;
  // Kimlikler uuid kolonlarıyla karşılaştırılır; biçimsiz değer → reddet (sorgu hatası değil)
  if (!organizerId || !UUID_PATTERN.test(organizerId)) return false;
  if (subject.scannerEventId && !UUID_PATTERN.test(subject.scannerEventId)) return false;

  if (subject.scannerGateCodeId) {
    if (!UUID_PATTERN.test(subject.scannerGateCodeId)) return false;
    const row = await prisma.scannerGateCode.findUnique({
      where: { id: subject.scannerGateCodeId },
      select: { organizerId: true, eventId: true, expiresAt: true }
    });
    if (!row) return false;
    if (row.expiresAt.getTime() <= now.getTime()) return false;
    if (row.organizerId !== organizerId) return false;
    if (subject.scannerEventId && row.eventId !== subject.scannerEventId) return false;
    return true;
  }

  const legacy = await prisma.scannerGateCode.findFirst({
    where: {
      organizerId,
      expiresAt: { gt: now },
      ...(subject.scannerEventId ? { eventId: subject.scannerEventId } : {})
    },
    select: { id: true }
  });
  return Boolean(legacy);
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
  /** ID token `auth_time` (ms) — yenilenen token'ın `iat` değeri DEĞİL */
  authTimeMs: number
): Promise<boolean> {
  if (!isDatabaseConfigured()) return false;
  const { resolveDbUserForSession } = await import('@/lib/auth/session-user-resolve');
  const user = await resolveDbUserForSession(uid, email?.trim().toLowerCase());
  const cutoff = user?.sessionsValidAfter?.getTime();
  // JWT iat saniye hassasiyetinde: kesme ile aynı saniyede alınan yeni token reddedilmesin
  return typeof cutoff === 'number' && authTimeMs < Math.floor(cutoff / 1000) * 1000;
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
export async function revokeAllSessionsForUserId(
  userId: string,
  at: Date = new Date(),
  db: Pick<typeof prisma, '$executeRaw'> = prisma
): Promise<void> {
  // Kolon saat dilimsiz TIMESTAMP(3); Prisma onu UTC olarak okur. Ham sorguda Date
  // timestamptz gider ve örtük dönüşüm oturum saat dilimini kullanır (UTC değilse
  // kesme saatlerce kayar: kilitlenme ya da etkisiz iptal). Açıkça UTC'ye çevrilir.
  // Daha geç bir kesme varsa geri almaz.
  await db.$executeRaw`
    UPDATE "users"
    SET "sessions_valid_after" = GREATEST(
      COALESCE("sessions_valid_after", (${at}::timestamptz AT TIME ZONE 'UTC')),
      (${at}::timestamptz AT TIME ZONE 'UTC')
    )
    WHERE "id" = ${userId}::uuid`;
}

export type ParsedSessionToken = {
  uid: string;
  email?: string;
  sid?: string;
  exp: number;
  /** sid/iat taşımayan veya sürüm öncesi çerezden türetilmiş */
  legacy: boolean;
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
    exp: payload.exp,
    legacy: typeof payload.iat !== 'number' || payload.lg === 1
  };
}

/**
 * Çıkış: verilen çerez değerlerinin oturumlarını sunucu tarafında iptal eder.
 * Sürüm öncesi çerezler (sid yok) ve onlardan türetilmiş oturumlar (`lg`) için
 * tekil iptal yeterli değildir: aynı eski çerezin önceden alınmış kopyası
 * yenilemede FARKLI bir sid alabilir. Bu yüzden kullanıcı kesme zamanı da
 * uygulanır; bütün eski kökenli kopyalar (iat ≤ şimdi) geçersiz olur.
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
    const key = t.legacy ? `legacy:${t.uid}` : (t.sid as string);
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
    }
    if (t.legacy || !t.sid) {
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
