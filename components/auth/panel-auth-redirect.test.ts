import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/providers/auth-provider', () => ({ useAuth: () => ({}) }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));

import { resolvePanelRedirectTarget } from './panel-auth-redirect';

const PREVIEW = 'biletfeed-git-staging-launch-03-shenteam1.vercel.app';

describe('resolvePanelRedirectTarget', () => {
  it('ana site / Preview: panel route korunur, kısa yola çevrilmez', () => {
    expect(
      resolvePanelRedirectTarget('redirect=%2Forganizator-panel%2Fbaslangic', PREVIEW)
    ).toBe('/organizator-panel/baslangic');
    expect(
      resolvePanelRedirectTarget('redirect=%2Forganizator-panel%2Fetkinlikler%3Fdurum%3Dtaslak', PREVIEW)
    ).toBe('/organizator-panel/etkinlikler?durum=taslak');
  });

  it('ana site: redirect yoksa panel başlangıcı', () => {
    expect(resolvePanelRedirectTarget('', PREVIEW)).toBe('/organizator-panel/baslangic');
    expect(resolvePanelRedirectTarget('redirect=%2Fbaslangic', PREVIEW)).toBe(
      '/organizator-panel/baslangic'
    );
  });

  // Kök alan adı env'den okunur (CI'da NEXT_PUBLIC_ROOT_DOMAIN=biletfeed.com tanımlı):
  // her iki durum da açıkça sabitlenir, test ortama bağlı kalmaz.
  const ROOT_ENV = [
    'NEXT_PUBLIC_CANONICAL_HOST',
    'NEXT_PUBLIC_ROOT_DOMAIN',
    'NEXT_PUBLIC_APP_URL',
    'NEXT_PUBLIC_SITE_URL'
  ] as const;

  // domain.ts kök alanı modül yüklenirken de okur: env sabitlendikten sonra modül yeniden yüklenir.
  async function loadWithEnv(env: Partial<Record<(typeof ROOT_ENV)[number], string>>) {
    for (const key of ROOT_ENV) vi.stubEnv(key, env[key] ?? '');
    vi.resetModules();
    return (await import('./panel-auth-redirect')).resolvePanelRedirectTarget;
  }

  it('panel alt alanı (dev, kök alan adı yok): temiz yol', async () => {
    try {
      const resolve = await loadWithEnv({});
      expect(
        resolve('redirect=%2Forganizator-panel%2Fsiparisler', 'panel.localhost')
      ).toBe('/siparisler');
      expect(resolve('', 'panel.localhost')).toBe('/baslangic');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('panel alt alanı (production kök alan adı): temiz yol', async () => {
    try {
      const resolve = await loadWithEnv({ NEXT_PUBLIC_ROOT_DOMAIN: 'biletfeed.com' });
      expect(
        resolve('redirect=%2Forganizator-panel%2Fsiparisler', 'panel.biletfeed.com')
      ).toBe('/siparisler');
      expect(resolve('', 'panel.biletfeed.com')).toBe('/baslangic');
      // Kök alan adı tanımlıyken panel.localhost panel alanı sayılmaz
      expect(resolve('', 'panel.localhost')).toBe('/organizator-panel/baslangic');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('açık yönlendirme reddedilir', () => {
    for (const bad of [
      'https://evil.example/x',
      '//evil.example',
      '/\\evil.example',
      'javascript:alert(1)',
      '/x%0d%0aSet-Cookie:a=b'
    ]) {
      const target = resolvePanelRedirectTarget(
        `redirect=${encodeURIComponent(bad)}`,
        PREVIEW
      );
      expect(target.startsWith('/organizator-panel') || target.startsWith('/x')).toBe(true);
      expect(target).not.toMatch(/evil|javascript/);
    }
  });
});
