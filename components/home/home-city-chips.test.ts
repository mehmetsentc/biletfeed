import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const cityState = {
  citySlug: 'istanbul',
  cities: [] as Array<{ slug: string; name: string; count?: number }>,
  setCity: vi.fn(),
  openCityPicker: vi.fn(),
  detectingLocation: false,
  hasChosenCity: false
};

vi.mock('@/components/providers/city-provider', () => ({
  useCity: () => cityState
}));
vi.mock('@/components/providers', () => ({
  useTranslations: () => ({
    filters: { changeCity: 'Şehir değiştir' },
    nav: { cities: 'Şehirler' },
    location: { detecting: 'Konum tespit ediliyor' }
  })
}));

const { HomeCityChips } = await import('@/components/home/home-city-chips');

describe('HomeCityChips — CLS koruması (GÖREV 08)', () => {
  beforeEach(() => {
    cityState.cities = [];
    cityState.detectingLocation = false;
  });

  it('aktif şehir yokken konum tespiti sürse bile hiçbir şey render etmez', () => {
    cityState.detectingLocation = true;
    expect(renderToStaticMarkup(createElement(HomeCityChips))).toBe('');
  });

  it('aktif şehir varsa barı render eder', () => {
    cityState.cities = [{ slug: 'istanbul', name: 'İstanbul', count: 3 }];
    const html = renderToStaticMarkup(createElement(HomeCityChips));
    expect(html).toContain('İstanbul');
  });
});
