import { describe, expect, it } from 'vitest';
import { shouldStayOnPageAfterCityChoice } from './city-navigation';

describe('shouldStayOnPageAfterCityChoice', () => {
  const checkout = '/etkinlik/konser/bilet/tt-1/odeme';

  it('otomatik açılan seçimde ödeme sayfasında kalır', () => {
    expect(shouldStayOnPageAfterCityChoice({ pathname: checkout, autoPrompted: true })).toBe(true);
  });

  it('otomatik açılan seçimde etkinlik detayında kalır', () => {
    expect(shouldStayOnPageAfterCityChoice({ pathname: '/etkinlik/konser', autoPrompted: true })).toBe(true);
  });

  it('kullanıcının açtığı seçimde etkinlik listesine gider (mevcut davranış)', () => {
    expect(shouldStayOnPageAfterCityChoice({ pathname: '/etkinlik/konser', autoPrompted: false })).toBe(false);
    expect(shouldStayOnPageAfterCityChoice({ pathname: '/etkinlikler', autoPrompted: false })).toBe(false);
  });

  it('ana sayfada ve refreshOnly ile her zaman kalır', () => {
    expect(shouldStayOnPageAfterCityChoice({ pathname: '/', autoPrompted: false })).toBe(true);
    expect(shouldStayOnPageAfterCityChoice({ pathname: checkout, autoPrompted: false, refreshOnly: true })).toBe(true);
  });
});
