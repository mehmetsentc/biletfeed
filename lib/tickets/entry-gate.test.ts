import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { entryBlocked, resolveLostEntryClaim } from './entry-gate';

const live = (status: string, entryCount = 0) => ({ status, entryCount, deletedAt: null });

describe('kapı girişi — kaybedilen koşullu yazım sonucu', () => {
  it('iade yarışı kazandıysa REFUNDED, iptal kazandıysa CANCELLED döner (her politika)', () => {
    for (const policy of ['single', 'multiple', 'unlimited'] as const) {
      expect(resolveLostEntryClaim(live('REFUNDED'), policy)).toBe('REFUNDED');
      expect(resolveLostEntryClaim(live('CANCELLED'), policy)).toBe('CANCELLED');
    }
  });

  it('başka okutma kazandıysa USED', () => {
    expect(resolveLostEntryClaim(live('USED', 1), 'single')).toBe('USED');
    expect(resolveLostEntryClaim(live('VALID', 1), 'single')).toBe('USED');
  });

  it('silinmiş / bulunamayan / token değişmiş bilet INVALID', () => {
    expect(resolveLostEntryClaim(null, 'single')).toBe('INVALID');
    expect(resolveLostEntryClaim({ status: 'VALID', entryCount: 0, deletedAt: new Date() }, 'single')).toBe('INVALID');
    expect(resolveLostEntryClaim(live('VALID', 0), 'single')).toBe('INVALID');
    expect(resolveLostEntryClaim(live('VALID', 3), 'multiple')).toBe('INVALID');
  });

  it('entryBlocked yalnız tek girişli politikada engeller', () => {
    expect(entryBlocked('single', 0, 'VALID')).toBe(false);
    expect(entryBlocked('single', 1, 'VALID')).toBe(true);
    expect(entryBlocked('single', 0, 'USED')).toBe(true);
    expect(entryBlocked('multiple', 5, 'VALID')).toBe(false);
  });
});

describe('kapı girişi — yazımlar koşullu ve atomik', () => {
  const src = readFileSync('lib/services/ticket-validation.ts', 'utf8');

  it('kombine (gün bazlı) yol bileti yalnız VALID ve silinmemişken sahiplenir', () => {
    const combo = src.slice(src.indexOf('if (useDayScopedCombo) {'), src.indexOf('const markAsUsed'));
    // Her bilet yazımı koşullu updateMany; koşulsuz update yok
    expect(combo).not.toMatch(/tx\.purchasedTicket\.update\(/);
    const writes = combo.match(/tx\.purchasedTicket\.updateMany\(\{\s*where: \{[^}]*\}/g) ?? [];
    expect(writes.length).toBe(2);
    for (const w of writes) {
      expect(w).toContain("status: 'VALID'");
      expect(w).toContain('deletedAt: null');
    }
  });
});
