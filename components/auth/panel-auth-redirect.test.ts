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

  it('panel alt alanı (dev): temiz yol', () => {
    expect(
      resolvePanelRedirectTarget('redirect=%2Forganizator-panel%2Fsiparisler', 'panel.localhost')
    ).toBe('/siparisler');
    expect(resolvePanelRedirectTarget('', 'panel.localhost')).toBe('/baslangic');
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
