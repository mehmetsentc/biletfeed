import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  assertNoEmulatorOnVercel,
  emulatorCspSource,
  resolveServerAuthEmulatorHost,
  FirebaseEmulatorMisconfiguredError
} from './emulator';

const safe = {
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'demo-biletfeed-auth'
};

describe('Firebase Auth Emulator — fail-closed korumalar', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('emulator değişkeni yoksa null (gerçek Firebase, production davranışı değişmez)', () => {
    expect(resolveServerAuthEmulatorHost({ NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'biletfeed' })).toBeNull();
  });

  it('izole yerel yapılandırmada host döner', () => {
    expect(resolveServerAuthEmulatorHost(safe)).toBe('127.0.0.1:9099');
    expect(resolveServerAuthEmulatorHost({ ...safe, FIREBASE_AUTH_EMULATOR_HOST: 'localhost:9099' })).toBe('localhost:9099');
  });

  it.each([
    ['production proje kimliği', { NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'biletfeed' }],
    ['Vercel production', { VERCEL: '1', VERCEL_ENV: 'production' }],
    ['Vercel preview', { VERCEL_ENV: 'preview' }],
    ['uzak host', { FIREBASE_AUTH_EMULATOR_HOST: 'emulator.example.com:9099' }],
    ['portsuz host', { FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1' }],
    ['gerçek servis hesabı JSON', { FIREBASE_SERVICE_ACCOUNT_JSON: '{}' }],
    ['gerçek servis hesabı anahtarı', { FIREBASE_ADMIN_PRIVATE_KEY: 'x' }],
    ['farklı admin proje kimliği', { FIREBASE_ADMIN_PROJECT_ID: 'biletfeed' }]
  ])('güvensiz yapılandırma reddedilir: %s', (_label, extra) => {
    expect(() => resolveServerAuthEmulatorHost({ ...safe, ...extra })).toThrow(FirebaseEmulatorMisconfiguredError);
  });

  it('Vercel build: emulator değişkeni varsa build durur', () => {
    expect(() => assertNoEmulatorOnVercel({ VERCEL: '1', FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' })).toThrow();
    expect(() => assertNoEmulatorOnVercel({ VERCEL_ENV: 'preview', NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' })).toThrow();
    expect(() => assertNoEmulatorOnVercel({ VERCEL: '1' })).not.toThrow();
    expect(() => assertNoEmulatorOnVercel({ NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' })).not.toThrow();
  });

  it('CSP: emulator kaynağı yalnızca Vercel dışı + loopback', () => {
    expect(emulatorCspSource({ NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' })).toBe('http://127.0.0.1:9099');
    expect(emulatorCspSource({ VERCEL: '1', NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' })).toBeNull();
    expect(emulatorCspSource({ NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST: 'evil.com:9099' })).toBeNull();
    expect(emulatorCspSource({})).toBeNull();
  });

  it('istemci: production proje kimliğiyle emulator bağlanmaz, hata verir', async () => {
    vi.stubEnv('NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST', '127.0.0.1:9099');
    vi.stubEnv('NEXT_PUBLIC_FIREBASE_PROJECT_ID', 'biletfeed');
    const { resolveClientAuthEmulatorUrl } = await import('./emulator');
    expect(() => resolveClientAuthEmulatorUrl()).toThrow(FirebaseEmulatorMisconfiguredError);
    vi.stubEnv('NEXT_PUBLIC_FIREBASE_PROJECT_ID', 'demo-biletfeed-auth');
    expect(resolveClientAuthEmulatorUrl()).toBe('http://127.0.0.1:9099');
    vi.stubEnv('NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST', '');
    expect(resolveClientAuthEmulatorUrl()).toBeNull();
  });

  it('REST doğrulama: emulator yokken production identitytoolkit adresi kullanılır', async () => {
    vi.stubEnv('NEXT_PUBLIC_FIREBASE_API_KEY', 'k');
    vi.stubEnv('FIREBASE_AUTH_EMULATOR_HOST', '');
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ users: [{ localId: 'u1' }] })));
    vi.stubGlobal('fetch', fetchMock);
    const { verifyIdTokenViaRestApi } = await import('@/lib/auth/verify-id-token');
    await verifyIdTokenViaRestApi('t');
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toMatch(/^https:\/\/identitytoolkit\.googleapis\.com\/v1\/accounts:lookup/);
    vi.unstubAllGlobals();
  });

  it('REST doğrulama: güvensiz emulator yapılandırmasında istek atılmaz', async () => {
    vi.stubEnv('NEXT_PUBLIC_FIREBASE_API_KEY', 'k');
    vi.stubEnv('FIREBASE_AUTH_EMULATOR_HOST', '127.0.0.1:9099');
    vi.stubEnv('NEXT_PUBLIC_FIREBASE_PROJECT_ID', 'biletfeed');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { verifyIdTokenViaRestApi } = await import('@/lib/auth/verify-id-token');
    await expect(verifyIdTokenViaRestApi('t')).rejects.toThrow(FirebaseEmulatorMisconfiguredError);
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
