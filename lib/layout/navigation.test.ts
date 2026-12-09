import { describe, expect, it } from 'vitest';
import {
  isCheckoutFocusPath,
  shouldHideBottomNav,
  shouldHideSiteFooter,
  shouldHideSiteHeader
} from '@/lib/layout/navigation';

describe('Checkout Focus Mode yolları', () => {
  it('bilet seçimi, ödeme, 3DS ve sonuç ekranları', () => {
    for (const p of [
      '/etkinlik/konser/bilet',
      '/etkinlik/konser/bilet/tt-1',
      '/etkinlik/konser/bilet/tt-1/odeme',
      '/etkinlik/konser/bilet/koltuklar/odeme',
      '/etkinlik/konser/bilet/basarili',
      '/odeme/islem/o-1',
      '/odeme/guvenli/o-1',
      '/odeme/kart/o-1',
      '/odeme/basarili',
      '/odeme/basarisiz',
      '/sepet',
      '/sepet/odeme'
    ]) {
      expect(isCheckoutFocusPath(p)).toBe(true);
    }
  });
  it('diğer sayfalar etkilenmez', () => {
    for (const p of ['/', '/etkinlikler', '/etkinlik/konser', '/etkinlik/biletli-konser', '/biletlerim', '/odemeler', null]) {
      expect(isCheckoutFocusPath(p)).toBe(false);
    }
  });
});

describe('davetiye / bilet odak ekranı', () => {
  it('davetiye sayfasında site menüsü ve alt bar gizlenir', () => {
    expect(shouldHideSiteHeader('/davetiye/abc')).toBe(true);
    expect(shouldHideBottomNav('/davetiye/abc')).toBe(true);
    expect(shouldHideSiteFooter('/davetiye/abc')).toBe(true);
  });

  it('Biletlerim menüsü kapanmaz', () => {
    expect(shouldHideSiteHeader('/biletlerim')).toBe(false);
    expect(shouldHideBottomNav('/biletlerim')).toBe(false);
  });
});
