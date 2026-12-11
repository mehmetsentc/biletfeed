import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/services/user-queries', () => ({
  resolveSessionAccess: async () => ({ role: 'ROLE_ADMIN', user: null })
}));
type FakeGateRow = { id: string; organizerId: string; eventId: string; expiresAt: Date };
const gateRows = new Map<string, FakeGateRow>();

vi.mock('@/lib/db/prisma', () => ({
  isDatabaseConfigured: () => true,
  prisma: {
    authSessionRevocation: { findUnique: async () => null },
    scannerGateCode: {
      findUnique: async ({ where }: { where: { id: string } }) => gateRows.get(where.id) ?? null,
      findFirst: async ({
        where
      }: {
        where: { organizerId: string; eventId?: string; expiresAt: { gt: Date } };
      }) =>
        [...gateRows.values()].find(
          (r) =>
            r.organizerId === where.organizerId &&
            (where.eventId === undefined || r.eventId === where.eventId) &&
            r.expiresAt > where.expiresAt.gt
        ) ?? null
    }
  }
}));

const ORG = '11111111-1111-4111-8111-111111111111';
const EV = '22222222-2222-4222-8222-222222222222';
const GATE = '33333333-3333-4333-8333-333333333333';
const OTHER_GATE = '44444444-4444-4444-8444-444444444444';

beforeAll(() => {
  process.env.NEXTAUTH_SECRET = 'test-secret-for-session-scope';
  // Bu dosya kapı kodu kontrolünü ölçer. CI'daki sahte FIREBASE_ADMIN_* ile
  // Firebase iptal kontrolü hata fırlatır ve production dışı catch oturumu kabul
  // eder; sonuç ortama bağlı olmasın diye Firebase kontrolü kapatılır.
  process.env.SESSION_REVOCATION_FIREBASE_CHECK = 'off';
});

const {
  buildScannerSessionCookie,
  buildSessionCookie,
  resolveSessionFromToken,
  SCANNER_SESSION_MAX_MS
} = await import('@/lib/auth/session');
const { buildSignedSessionToken } = await import('@/lib/auth/session-crypto');

function addGate(id: string, over: Partial<FakeGateRow> = {}) {
  gateRows.set(id, {
    id,
    organizerId: ORG,
    eventId: EV,
    expiresAt: new Date(Date.now() + 3600_000),
    ...over
  });
}

describe('kapı kodu (scanner) oturum kapsamı', () => {
  beforeEach(() => {
    gateRows.clear();
    addGate(GATE);
  });

  const scanner = (gateCodeId: string | undefined = GATE) =>
    buildScannerSessionCookie({
      uid: 'owner-uid',
      email: 'owner@example.com',
      role: 'ROLE_ORGANIZER',
      organizerId: ORG,
      eventId: EV,
      gateCodeId,
      gateExpiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000
    });

  it('varsayılan doğrulama scanner oturumunu reddeder (panel / organizatör API)', async () => {
    await expect(resolveSessionFromToken(scanner())).resolves.toBeNull();
  });

  it('tarama uçları scanner oturumunu kapsamıyla kabul eder', async () => {
    const s = await resolveSessionFromToken(scanner(), { allowScanner: true });
    expect(s).toMatchObject({
      uid: 'owner-uid',
      scope: 'scanner',
      scannerOrganizerId: ORG,
      scannerEventId: EV,
      scannerGateCodeId: GATE
    });
  });

  it('scanner oturumu en fazla 24 saat geçerlidir', () => {
    const token = scanner();
    const payload = JSON.parse(
      Buffer.from(token.slice(0, token.lastIndexOf('.')), 'base64url').toString()
    ) as { exp: number };
    expect(payload.exp - Date.now()).toBeLessThanOrEqual(SCANNER_SESSION_MAX_MS);
  });

  it('normal oturum etkilenmez', async () => {
    const t = buildSessionCookie('u', 'u@example.com', 'ROLE_USER');
    const s = await resolveSessionFromToken(t);
    expect(s?.uid).toBe('u');
    expect(s?.scope).toBeUndefined();
  });

  it('bilinmeyen kapsam reddedilir', async () => {
    const t = buildSignedSessionToken({ uid: 'u', role: 'ROLE_USER', scope: 'x', exp: Date.now() + 60_000 });
    await expect(resolveSessionFromToken(t, { allowScanner: true })).resolves.toBeNull();
  });

  it('kod iptal edilince (satır silinir) oturum bir sonraki istekte reddedilir', async () => {
    const t = scanner();
    await expect(resolveSessionFromToken(t, { allowScanner: true })).resolves.not.toBeNull();
    gateRows.delete(GATE);
    await expect(resolveSessionFromToken(t, { allowScanner: true })).resolves.toBeNull();
  });

  it('başka bir aktif kodun oturumu etkilenmez', async () => {
    addGate(OTHER_GATE);
    const other = scanner(OTHER_GATE);
    gateRows.delete(GATE);
    await expect(resolveSessionFromToken(scanner(), { allowScanner: true })).resolves.toBeNull();
    await expect(resolveSessionFromToken(other, { allowScanner: true })).resolves.toMatchObject({
      scannerGateCodeId: OTHER_GATE
    });
  });

  it('süresi dolmuş kod satırı oturumu geçersiz kılar', async () => {
    const t = scanner();
    gateRows.get(GATE)!.expiresAt = new Date(Date.now() - 1);
    await expect(resolveSessionFromToken(t, { allowScanner: true })).resolves.toBeNull();
  });

  it('kod satırı başka organizatöre / etkinliğe aitse reddedilir', async () => {
    const t = scanner();
    gateRows.get(GATE)!.eventId = '55555555-5555-4555-8555-555555555555';
    await expect(resolveSessionFromToken(t, { allowScanner: true })).resolves.toBeNull();
    gateRows.get(GATE)!.eventId = EV;
    gateRows.get(GATE)!.organizerId = '66666666-6666-4666-8666-666666666666';
    await expect(resolveSessionFromToken(t, { allowScanner: true })).resolves.toBeNull();
  });

  it('eski (gid taşımayan) oturum: etkinlik için aktif kod varken kabul, hiç kalmayınca red', async () => {
    const legacy = scanner(undefined);
    await expect(resolveSessionFromToken(legacy, { allowScanner: true })).resolves.toMatchObject({
      scope: 'scanner'
    });
    gateRows.delete(GATE);
    await expect(resolveSessionFromToken(legacy, { allowScanner: true })).resolves.toBeNull();
  });

  it('biçimsiz gid reddedilir', async () => {
    const t = buildSignedSessionToken({
      sid: 's',
      iat: Date.now(),
      uid: 'owner-uid',
      role: 'ROLE_ORGANIZER',
      scope: 'scanner',
      sOrg: ORG,
      sEv: EV,
      gid: 'not-a-uuid',
      exp: Date.now() + 60_000
    });
    await expect(resolveSessionFromToken(t, { allowScanner: true })).resolves.toBeNull();
  });
});
