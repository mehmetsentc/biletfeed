import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const signOutMock = vi.fn(async () => undefined);
let importCount = 0;

vi.mock('@/lib/firebase/auth-runtime', () => {
  importCount += 1;
  return {
    signOut: signOutMock,
    getFirebaseAuth: () => ({ currentUser: null }),
    ensureAuthReady: async () => ({ currentUser: null })
  };
});

describe('lazy-auth (GÖREV 08.1)', () => {
  beforeEach(() => {
    vi.resetModules();
    importCount = 0;
    signOutMock.mockClear();
  });

  it('SDK eşzamanlı çağrılarda bir kez yüklenir ve argümanlar aynen iletilir', async () => {
    const lazy = await import('@/lib/firebase/lazy-auth');
    const auth = { currentUser: null } as never;
    await Promise.all([lazy.firebaseSignOut(auth), lazy.firebaseSignOut(auth), lazy.ensureAuthReady()]);
    expect(importCount).toBe(1);
    expect(signOutMock).toHaveBeenCalledTimes(2);
    expect(signOutMock).toHaveBeenCalledWith(auth);
  });

  it('ilk auth çağrısı bekleyen dinleyicileri bir kez uyandırır (anonim SDK kapısı)', async () => {
    const lazy = await import('@/lib/firebase/lazy-auth');
    const cb = vi.fn();
    lazy.onAuthRuntimeRequested(cb);
    expect(cb).not.toHaveBeenCalled();
    await lazy.ensureAuthReady();
    await lazy.ensureAuthReady();
    expect(cb).toHaveBeenCalledTimes(1);
    const late = vi.fn();
    lazy.onAuthRuntimeRequested(late);
    expect(late).toHaveBeenCalledTimes(1);
  });

  it('tek seferlik geçici hata çağırana yansımaz (dahili bir yeniden deneme)', async () => {
    let calls = 0;
    vi.doMock('@/lib/firebase/auth-runtime', () => {
      calls += 1;
      if (calls === 1) throw new Error('chunk load failed');
      return { signOut: signOutMock };
    });
    const lazy = await import('@/lib/firebase/lazy-auth');
    await expect(lazy.loadAuthRuntime()).resolves.toHaveProperty('signOut');
    vi.doUnmock('@/lib/firebase/auth-runtime');
  });

  it('yükleme hatası kalıcı değildir: sonraki çağrı yeniden dener', async () => {
    let calls = 0;
    vi.doMock('@/lib/firebase/auth-runtime', () => {
      calls += 1;
      // ilk deneme + dahili tek yeniden deneme başarısız
      if (calls <= 2) throw new Error('chunk load failed');
      return { signOut: signOutMock };
    });
    const lazy = await import('@/lib/firebase/lazy-auth');
    await expect(lazy.loadAuthRuntime()).rejects.toThrow();
    // Ağ hatasında tarayıcı import()'u yeniden dener; burada mock kaydını yenileyerek benzetiyoruz.
    vi.doMock('@/lib/firebase/auth-runtime', () => ({ signOut: signOutMock }));
    await expect(lazy.loadAuthRuntime()).resolves.toHaveProperty('signOut');
    vi.doUnmock('@/lib/firebase/auth-runtime');
  });

  it('her sayfada yüklenen modüller Firebase SDK değerini statik import etmez', () => {
    for (const file of [
      'components/providers/auth-provider.tsx',
      'lib/firebase/lazy-auth.ts',
      'lib/firebase/config.ts',
      'lib/firebase/auth-errors.ts',
      'lib/auth/client-session.ts'
    ]) {
      const src = readFileSync(join(process.cwd(), file), 'utf8');
      const staticValueImports = src
        .split('\n')
        .filter((l) => /^import\s/.test(l) && !/^import type\s/.test(l))
        .filter((l) => /from '(firebase\/|@\/lib\/firebase\/(client|auth-runtime|storage|google-auth|apple-auth)'|@\/lib\/auth\/firebase-session-sync')/.test(l));
      expect({ file, staticValueImports }).toEqual({ file, staticValueImports: [] });
    }
  });
});
