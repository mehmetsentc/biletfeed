import { describe, expect, it, vi } from 'vitest';
import { shouldLoadAuthSdkNow, type AuthSdkSignals } from './auth-sdk-gate';

const base = (over: Partial<AuthSdkSignals> = {}): AuthSdkSignals => ({
  isNative: false,
  isGateOrPanel: false,
  oauthRedirectPending: false,
  hasPersistedFirebaseUser: async () => false,
  hasServerSession: async () => false,
  ...over
});

describe('shouldLoadAuthSdkNow (GÖREV 08.2)', () => {
  it('anonim ziyaretçi (hiç sinyal yok) → SDK bekletilir', async () => {
    expect(await shouldLoadAuthSdkNow(base())).toBe(false);
  });
  it('native / kapı-panel / OAuth dönüşü → ağ çağrısı yapmadan hemen yüklenir', async () => {
    const idb = vi.fn(async () => false);
    for (const over of [{ isNative: true }, { isGateOrPanel: true }, { oauthRedirectPending: true }]) {
      expect(await shouldLoadAuthSdkNow(base({ ...over, hasPersistedFirebaseUser: idb }))).toBe(true);
    }
    expect(idb).not.toHaveBeenCalled();
  });
  it('tarayıcıda kalıcı Firebase kullanıcısı veya sunucu oturumu → yüklenir', async () => {
    expect(await shouldLoadAuthSdkNow(base({ hasPersistedFirebaseUser: async () => true }))).toBe(true);
    expect(await shouldLoadAuthSdkNow(base({ hasServerSession: async () => true }))).toBe(true);
  });
  it('belirsizlikte (IndexedDB veya ağ hatası) yüklenir — mevcut davranışa düşer', async () => {
    expect(await shouldLoadAuthSdkNow(base({ hasPersistedFirebaseUser: async () => { throw new Error('idb'); } }))).toBe(true);
    expect(await shouldLoadAuthSdkNow(base({ hasServerSession: async () => { throw new Error('ağ'); } }))).toBe(true);
  });
});
