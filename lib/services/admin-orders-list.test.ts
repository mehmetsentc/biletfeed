import { describe, expect, it } from 'vitest';
import { buildOrderWhere } from './admin-orders-list';

const base = { tab: 'tumu' as const, page: 1 };

describe('buildOrderWhere', () => {
  it('silinmiş siparişleri her zaman dışarıda bırakır', () => {
    expect(JSON.stringify(buildOrderWhere(base))).toContain('"deletedAt":null');
  });

  it('ödeme işlemleri sekmesi yalnız ücretli ödenmiş/iade siparişleri alır', () => {
    const w = JSON.stringify(buildOrderWhere({ ...base, tab: 'odemeler' }));
    expect(w).toContain('"gt":0');
    expect(w).toContain('"paid","refunded"');
  });

  it('arama müşteri e-postasına bakmaz', () => {
    const w = JSON.stringify(buildOrderWhere({ ...base, q: 'kisi@example.com' }));
    expect(w).not.toContain('email');
  });

  it('geçersiz etkinlik kimliğini yok sayar', () => {
    const w = JSON.stringify(buildOrderWhere({ ...base, eventId: "x' OR 1=1" }));
    expect(w).not.toContain('eventId');
  });
});
