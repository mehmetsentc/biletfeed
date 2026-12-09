import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/services/user-queries', () => ({
  resolveSessionAccess: async () => ({ role: 'ROLE_ADMIN', user: null })
}));
vi.mock('@/lib/db/prisma', () => ({
  isDatabaseConfigured: () => true,
  prisma: { authSessionRevocation: { findUnique: async () => null } }
}));

beforeAll(() => {
  process.env.NEXTAUTH_SECRET = 'test-secret-for-session-scope';
});

const {
  buildScannerSessionCookie,
  buildSessionCookie,
  resolveSessionFromToken,
  SCANNER_SESSION_MAX_MS
} = await import('@/lib/auth/session');
const { buildSignedSessionToken } = await import('@/lib/auth/session-crypto');

describe('kapı kodu (scanner) oturum kapsamı', () => {
  const scanner = () =>
    buildScannerSessionCookie({
      uid: 'owner-uid',
      email: 'owner@example.com',
      role: 'ROLE_ORGANIZER',
      organizerId: 'org-1',
      eventId: 'ev-1',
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
      scannerOrganizerId: 'org-1',
      scannerEventId: 'ev-1'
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
});
