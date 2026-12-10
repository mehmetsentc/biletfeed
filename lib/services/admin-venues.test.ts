import { describe, expect, it } from 'vitest';
import { buildVenueWhere } from './admin-venues';

describe('buildVenueWhere', () => {
  it('aktif filtresi yayında ve bitmemiş etkinliği arar', () => {
    const w = JSON.stringify(buildVenueWhere({ activity: 'aktif', page: 1 }, new Date('2026-01-01T00:00:00Z')));
    expect(w).toContain('"some"');
    expect(w).toContain('"published"');
  });
  it('geçersiz şehir kimliğini yok sayar', () => {
    expect(JSON.stringify(buildVenueWhere({ cityId: 'x', page: 1 }))).not.toContain('cityId');
  });
});
