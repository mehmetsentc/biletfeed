import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Sunucu taraflı oturum iptali — senaryo 1-8.
 * DB ve Firebase Admin bellek içi sahtelerle; gerçek sağlayıcı testi DEĞİLDİR.
 */

type FakeUser = { id: string; uid: string; email: string; role: string; sessionsValidAfter: Date | null };
const users = new Map<string, FakeUser>();
const revoked = new Map<string, { sid: string; userId: string; expiresAt: Date; reason: string }>();
const state = { dbDown: false };

vi.mock('@/lib/db/prisma', () => ({
  isDatabaseConfigured: () => true,
  prisma: {
    authSessionRevocation: {
      findUnique: async ({ where }: { where: { sid: string } }) => {
        if (state.dbDown) throw new Error('db down');
        return revoked.has(where.sid) ? { sid: where.sid } : null;
      },
      upsert: async ({ where, create }: { where: { sid: string }; create: { sid: string; userId: string; expiresAt: Date; reason: string } }) => {
        if (!revoked.has(where.sid)) revoked.set(where.sid, create);
        return revoked.get(where.sid);
      }
    },
    $executeRaw: async (_s: TemplateStringsArray, at: Date, _at2: Date, userId: string) => {
      for (const u of users.values()) {
        if (u.id === userId) {
          const prev = u.sessionsValidAfter?.getTime() ?? 0;
          u.sessionsValidAfter = new Date(Math.max(prev, at.getTime()));
        }
      }
      return 1;
    }
  }
}));

vi.mock('@/lib/services/user-queries', () => ({
  resolveSessionAccess: async (uid: string) => {
    if (state.dbDown) throw new Error('db down');
    const u = users.get(uid);
    return u ? { role: u.role, user: { id: u.id, sessionsValidAfter: u.sessionsValidAfter } } : null;
  }
}));

vi.mock('@/lib/auth/session-user-resolve', () => ({
  resolveDbUserForSession: async (uid: string) => {
    if (state.dbDown) throw new Error('db down');
    return users.get(uid) ?? null;
  }
}));

beforeAll(() => {
  process.env.NEXTAUTH_SECRET = 'test-secret-for-session-revocation';
});

const session = await import('@/lib/auth/session');
const rev = await import('@/lib/auth/session-revocation');
const { buildSignedSessionToken } = await import('@/lib/auth/session-crypto');

const firebase = new Map<string, { validAfterMs: number; disabled: boolean }>();
let firebaseDown = false;

function addUser(uid: string, role = 'ROLE_USER'): FakeUser {
  const u = { id: `id-${uid}`, uid, email: `${uid}@example.com`, role, sessionsValidAfter: null };
  users.set(uid, u);
  firebase.set(uid, { validAfterMs: 0, disabled: false });
  return u;
}

const login = (uid: string) =>
  session.buildSessionCookie(uid, `${uid}@example.com`, users.get(uid)!.role as never);
const resolve = (t: string) => session.resolveSessionFromToken(t);

const originalEnv = process.env.NODE_ENV;
function setEnv(v: string) {
  (process.env as Record<string, string>).NODE_ENV = v;
}

beforeEach(() => {
  users.clear();
  revoked.clear();
  firebase.clear();
  state.dbDown = false;
  firebaseDown = false;
  rev.__setFirebaseLookupForTests(async (uid) => {
    if (firebaseDown) throw new Error('firebase down');
    return firebase.get(uid) ?? { validAfterMs: Number.MAX_SAFE_INTEGER, disabled: true };
  });
});

afterEach(() => {
  setEnv(originalEnv ?? 'test');
  vi.useRealTimers();
});

describe('sunucu taraflı oturum iptali', () => {
  it('1 — kopyalanmış çerez: çıkıştan sonra kopya reddedilir', async () => {
    addUser('a');
    const cookie = login('a');
    const copy = `${cookie}`;
    expect(await resolve(copy)).not.toBeNull();

    await rev.revokeSessionTokens([cookie], 'logout');
    expect(await resolve(cookie)).toBeNull();
    expect(await resolve(copy)).toBeNull();
  });

  it('2 — şifre sıfırlama (Firebase tokensValidAfterTime): eski oturumlar düşer, yeni oturum geçerli', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-09T10:00:00Z') });
    addUser('a');
    const old = login('a');
    expect(await resolve(old)).not.toBeNull();

    vi.setSystemTime(new Date('2026-12-09T10:05:00Z'));
    firebase.set('a', { validAfterMs: Date.now(), disabled: false });
    rev.__setFirebaseLookupForTests(async (uid) => firebase.get(uid)!); // önbelleği sıfırla

    expect(await resolve(old)).toBeNull();
    vi.setSystemTime(new Date('2026-12-09T10:05:01Z'));
    expect(await resolve(login('a'))).not.toBeNull();
  });

  it('2b — hesap engelleme (Firebase disabled) tüm oturumları geçersiz kılar', async () => {
    addUser('a');
    const s = login('a');
    firebase.set('a', { validAfterMs: 0, disabled: true });
    rev.__setFirebaseLookupForTests(async (uid) => firebase.get(uid)!);
    expect(await resolve(s)).toBeNull();
  });

  it('3 — admin rolü kaldırıldı: mevcut çerez admin yetkisi taşımaz', async () => {
    addUser('admin', 'ROLE_ADMIN');
    const s = login('admin');
    expect((await resolve(s))?.role).toBe('ROLE_ADMIN');
    users.get('admin')!.role = 'ROLE_USER';
    const after = await resolve(s);
    expect(after?.role).toBe('ROLE_USER');
    expect(session.sessionHasRole(after, ['ROLE_ADMIN', 'ROLE_SUPER_ADMIN'] as never)).toBe(false);
  });

  it('4 — A→B geçişi: A çıkışı B oturumunu etkilemez, A kopyası geri dönmez', async () => {
    addUser('a');
    addUser('b');
    const a = login('a');
    await rev.revokeSessionTokens([a]);
    const b = login('b');
    expect((await resolve(b))?.uid).toBe('b');
    expect(await resolve(a)).toBeNull();
  });

  it('5 — çoklu sekme: yenilenen çerez aynı sid ile kalır, çıkış hepsini kapatır', async () => {
    addUser('a');
    const tab1 = login('a');
    const s = (await resolve(tab1))!;
    const refreshed = session.buildSessionCookie('a', 'a@example.com', s.role, undefined, {
      sid: s.sid,
      iat: s.iat
    });
    const s2 = (await resolve(refreshed))!;
    expect(s2.sid).toBe(s.sid);
    expect(s2.iat).toBe(s.iat);

    await rev.revokeSessionTokens([refreshed]);
    expect(await resolve(tab1)).toBeNull();
    expect(await resolve(refreshed)).toBeNull();
  });

  it('6 — çoklu cihaz: tek çıkış diğer cihazı etkilemez; tüm cihazlardan çıkış hepsini kapatır', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-09T10:00:00Z') });
    const u = addUser('a');
    const phone = login('a');
    const laptop = login('a');

    await rev.revokeSessionTokens([phone]);
    expect(await resolve(phone)).toBeNull();
    expect(await resolve(laptop)).not.toBeNull();

    vi.setSystemTime(new Date('2026-12-09T10:01:00Z'));
    await rev.revokeAllSessionsForUserId(u.id);
    expect(await resolve(laptop)).toBeNull();

    vi.setSystemTime(new Date('2026-12-09T10:01:01Z'));
    expect(await resolve(login('a'))).not.toBeNull();
  });

  it('7 — doğrulama altyapısı erişilemez: production fail-closed', async () => {
    addUser('a');
    const s = login('a');
    setEnv('production');

    state.dbDown = true;
    expect(await resolve(s)).toBeNull();
    state.dbDown = false;

    firebaseDown = true; // önbellek yok → reddet
    expect(await resolve(s)).toBeNull();

    firebaseDown = false;
    expect(await resolve(s)).not.toBeNull(); // önbelleği doldurur
    firebaseDown = true;
    expect(await resolve(s)).not.toBeNull(); // taze önbellek (≤60 sn)
  });

  it('7b — Firebase önbelleği 15 dakikadan eskiyse ve Firebase erişilemezse reddedilir', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-09T10:00:00Z') });
    addUser('a');
    const s = login('a');
    setEnv('production');
    expect(await resolve(s)).not.toBeNull();
    firebaseDown = true;
    vi.setSystemTime(new Date('2026-12-09T10:10:00Z'));
    expect(await resolve(s)).not.toBeNull();
    vi.setSystemTime(new Date('2026-12-09T10:16:00Z'));
    expect(await resolve(s)).toBeNull();
  });

  it('8 — canlandırma yok: iptal edilmiş sid ile yenileme / köprü / eski ID token reddedilir', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-09T10:00:00Z') });
    const u = addUser('a');
    const s = login('a');
    const parsed = (await resolve(s))!;
    await rev.revokeSessionTokens([s]);

    // aynı sid ile yeniden imzalanmış çerez de reddedilir
    const revived = session.buildSessionCookie('a', 'a@example.com', parsed.role, undefined, {
      sid: parsed.sid,
      iat: parsed.iat
    });
    expect(await resolve(revived)).toBeNull();

    // panel-handoff köprüsü
    expect(
      await session.isSessionContinuityValid({ uid: 'a', sid: parsed.sid, iat: parsed.iat! })
    ).toBe(false);

    // tüm cihazlardan çıkış sonrası eski ID token ile oturum oluşturma
    const issuedBefore = Date.now() - 1000;
    vi.setSystemTime(new Date('2026-12-09T10:00:05Z'));
    await rev.revokeAllSessionsForUserId(u.id);
    expect(await rev.isIdTokenBeforeUserCutoff('a', undefined, issuedBefore)).toBe(true);
    expect(await rev.isIdTokenBeforeUserCutoff('a', undefined, Date.now())).toBe(false);
  });

  it('8b — sid taşımayan eski çerez çıkışı kullanıcının eski oturumlarını keser', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-09T10:00:00Z') });
    addUser('a');
    const legacy = buildSignedSessionToken({
      uid: 'a',
      email: 'a@example.com',
      role: 'ROLE_USER',
      exp: Date.now() + session.SESSION_EXPIRES_MS
    });
    expect(await resolve(legacy)).not.toBeNull();
    vi.setSystemTime(new Date('2026-12-09T10:00:10Z'));
    const res = await rev.revokeSessionTokens([legacy]);
    expect(res.userWide).toBe(1);
    expect(await resolve(legacy)).toBeNull();
    vi.setSystemTime(new Date('2026-12-09T10:00:11Z'));
    expect(await resolve(login('a'))).not.toBeNull();
  });

  it('mutlak ömür: yenilemeler oturumu ilk oluşturmadan 30 günden fazla uzatamaz', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-09T10:00:00Z') });
    addUser('a');
    const iat = Date.now() - session.SESSION_ABSOLUTE_MAX_MS + 60_000;
    const t = session.buildSessionCookie('a', 'a@example.com', 'ROLE_USER' as never, undefined, {
      sid: 'sid-old',
      iat
    });
    expect(await resolve(t)).not.toBeNull();
    vi.setSystemTime(new Date(Date.now() + 120_000));
    expect(await resolve(t)).toBeNull();
    expect(rev.SESSION_REVOCATION_RETENTION_MS).toBe(session.SESSION_ABSOLUTE_MAX_MS);
  });

  it('amaçlı (panel-handoff) token oturum çerezi olarak kabul edilmez', async () => {
    addUser('a');
    const handoff = buildSignedSessionToken({
      uid: 'a',
      email: 'a@example.com',
      role: 'ROLE_USER',
      purpose: 'panel-handoff',
      exp: Date.now() + 120_000
    });
    expect(await resolve(handoff)).toBeNull();
  });
});
