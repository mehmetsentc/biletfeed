import { describe, expect, it } from 'vitest';
import { describeScanError, describeScanOutcome } from './scan-outcome';

describe('describeScanOutcome', () => {
  it('yalnız VALID başarı tonundadır', () => {
    expect(describeScanOutcome('VALID').tone).toBe('success');
    for (const s of ['USED', 'EXPIRED', 'CANCELLED', 'REFUNDED', 'INVALID', 'X']) {
      expect(describeScanOutcome(s).tone).not.toBe('success');
    }
  });
  it('durumları ayırır', () => {
    expect(describeScanOutcome('USED').kind).toBe('used');
    expect(describeScanOutcome('CANCELLED').kind).toBe('cancelled');
    expect(describeScanOutcome('REFUNDED').kind).toBe('refunded');
  });
  it('yanlış etkinlik ve yetki mesajlarını tanır', () => {
    expect(describeScanOutcome('INVALID', 'Bu bilet seçili etkinliğe ait değil').kind).toBe('wrong_event');
    expect(describeScanOutcome('INVALID', 'Bu kapı kodu yalnızca tanımlı etkinlik için geçerlidir').kind).toBe('wrong_event');
    expect(describeScanOutcome('INVALID', 'Bu bilet için yetkiniz yok.').kind).toBe('unauthorized');
    expect(describeScanOutcome('INVALID', 'Bilet bulunamadı').kind).toBe('invalid');
  });
  it('çevrimdışı ve bağlantı hatası asla başarı değildir', () => {
    expect(describeScanError('offline').tone).not.toBe('success');
    expect(describeScanError('offline').title).toMatch(/onaylanmadı/);
    expect(describeScanError('network').title).toMatch(/onaylanmadı/);
  });
});
