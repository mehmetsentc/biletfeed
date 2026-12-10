import { describe, expect, it } from 'vitest';
import { isPanelNavActive, panelNavHref } from './panel-nav';

describe('panelNavHref', () => {
  it('panel host: temiz yol', () => {
    expect(panelNavHref('/organizator-panel/etkinlikler', true)).toBe('/etkinlikler');
  });
  it('ana site / yerel: /organizator-panel öneki', () => {
    expect(panelNavHref('/organizator-panel/etkinlikler', false)).toBe('/organizator-panel/etkinlikler');
    expect(panelNavHref('/etkinlikler', false)).toBe('/organizator-panel/etkinlikler');
  });
});

describe('isPanelNavActive', () => {
  it('iki yol biçiminde de eşleşir', () => {
    expect(isPanelNavActive('/etkinlikler', '/organizator-panel/etkinlikler')).toBe(true);
    expect(isPanelNavActive('/organizator-panel/etkinlikler', '/organizator-panel/etkinlikler')).toBe(true);
  });
  it('etkinlik detay/düzenle sayfaları Etkinlikler altında', () => {
    expect(isPanelNavActive('/etkinlik/abc/duzenle', '/organizator-panel/etkinlikler')).toBe(true);
  });
  it('genel bakış alt sayfalarda etkin değil', () => {
    expect(isPanelNavActive('/baslangic', '/organizator-panel/baslangic')).toBe(true);
    expect(isPanelNavActive('/etkinlikler', '/organizator-panel/baslangic')).toBe(false);
  });
  it('önek benzerliği yanlış eşleşme üretmez', () => {
    expect(isPanelNavActive('/biletler-arsivi', '/organizator-panel/biletler')).toBe(false);
    expect(isPanelNavActive('/yardim/makale/x', '/organizator-panel/yardim')).toBe(true);
  });
  it('boş yol', () => {
    expect(isPanelNavActive(null, '/organizator-panel/etkinlikler')).toBe(false);
  });
});
