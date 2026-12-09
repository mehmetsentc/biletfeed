import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RevokedIdTokenError, verifyIdTokenViaRestApi } from '@/lib/auth/verify-id-token';

/** Firebase accounts:lookup yanıtı sahte; gerçek sağlayıcı testi DEĞİLDİR. */
function jwt(claims: Record<string, unknown>): string {
  const b = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b({ alg: 'RS256' })}.${b(claims)}.sig`;
}

let lookup: Record<string, unknown> = {};
beforeEach(() => {
  process.env.NEXT_PUBLIC_FIREBASE_API_KEY = 'test-key';
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ users: [{ localId: 'u1', email: 'a@example.com', emailVerified: true, ...lookup }] }), { status: 200 })));
});
afterEach(() => {
  vi.unstubAllGlobals();
  lookup = {};
});

const T = (iso: string) => Math.floor(Date.parse(iso) / 1000);

describe('verifyIdTokenViaRestApi — iptal edilmiş kimlik doğrulama', () => {
  it('yenilenmiş token (yeni iat) eski auth_time ile validSince sonrası kabul edilmez', async () => {
    lookup = { validSince: String(T('2026-12-09T10:05:00Z')) };
    const token = jwt({ iat: T('2026-12-09T10:06:00Z'), auth_time: T('2026-12-09T10:00:00Z') });
    await expect(verifyIdTokenViaRestApi(token)).rejects.toBeInstanceOf(RevokedIdTokenError);
  });

  it('validSince sonrası yeniden kimlik doğrulama kabul edilir; aynı saniye kabul (Firebase semantiği)', async () => {
    lookup = { validSince: String(T('2026-12-09T10:05:00Z')) };
    const fresh = jwt({ iat: T('2026-12-09T10:05:00Z'), auth_time: T('2026-12-09T10:05:00Z') });
    const r = await verifyIdTokenViaRestApi(fresh);
    expect(r.authTimeMs).toBe(T('2026-12-09T10:05:00Z') * 1000);
  });

  it('engellenmiş kullanıcı reddedilir', async () => {
    lookup = { disabled: true };
    const token = jwt({ iat: T('2026-12-09T10:00:00Z'), auth_time: T('2026-12-09T10:00:00Z') });
    await expect(verifyIdTokenViaRestApi(token)).rejects.toBeInstanceOf(RevokedIdTokenError);
  });

  it('auth_time taşımayan token reddedilir', async () => {
    const token = jwt({ iat: T('2026-12-09T10:00:00Z') });
    await expect(verifyIdTokenViaRestApi(token)).rejects.toBeInstanceOf(RevokedIdTokenError);
  });
});
