import { describe, expect, it } from 'vitest';
import { buildSessionDedupeHash, dedupeBatch, matchEvents, titleSimilarity } from '@/lib/discovery/dedupe-match';

const at = (iso: string) => new Date(iso);
const base = { title: 'Duman Konseri', startDate: at('2026-12-20T18:00:00Z'), citySlug: 'istanbul', venue: 'Zorlu PSM' };

describe('seans duyarlı eşleştirme', () => {
  it('farklı kaynak, aynı başlık/saat/mekan → aynı etkinlik', () => {
    const r = matchEvents({ ...base, platform: 'BUBILET', externalId: 'a' }, { ...base, title: 'DUMAN - Konser', platform: 'PASSO', externalId: 'b' });
    expect(r.verdict).toBe('same');
  });
  it('aynı gün farklı saat → farklı seans (birleşmez)', () => {
    const r = matchEvents(base, { ...base, startDate: at('2026-12-20T20:00:00Z') });
    expect(r.verdict).toBe('different_session');
  });
  it('farklı gün → farklı', () => {
    expect(matchEvents(base, { ...base, startDate: at('2026-12-21T18:00:00Z') }).verdict).toBe('different');
  });
  it('farklı il → farklı', () => {
    expect(matchEvents(base, { ...base, citySlug: 'ankara' }).verdict).toBe('different');
  });
  it('kısmen benzer başlık → belirsiz (inceleme)', () => {
    const r = matchEvents(base, { ...base, title: 'Duman Akustik Gece', venue: 'Zorlu PSM' });
    expect(['ambiguous', 'same']).toContain(r.verdict);
    const r2 = matchEvents({ ...base, title: 'Yıldız Tilbe Konseri' }, { ...base, title: 'Yıldız Tilbe & Konuk' , venue: 'Başka Mekan'});
    expect(r2.verdict).toBe('ambiguous');
  });
  it('aynı dış kimlik farklı seans kimliği → farklı seans', () => {
    const r = matchEvents({ ...base, platform: 'PASSO', externalId: 'x', sessionId: '1' }, { ...base, platform: 'PASSO', externalId: 'x', sessionId: '2' });
    expect(r.verdict).toBe('different_session');
  });
  it('Türkçe karakter ve büyük/küçük harf duyarsız', () => {
    expect(titleSimilarity('ŞEBNEM FERAH', 'şebnem ferah')).toBe(1);
  });
  it('seans hash saati içerir', () => {
    expect(buildSessionDedupeHash('x', at('2026-12-20T18:00:00Z'), 'istanbul')).not.toBe(
      buildSessionDedupeHash('x', at('2026-12-20T21:00:00Z'), 'istanbul')
    );
    expect(buildSessionDedupeHash('x', at('2026-12-20T18:03:00Z'), 'istanbul')).toBe(
      buildSessionDedupeHash('x', at('2026-12-20T18:00:00Z'), 'istanbul')
    );
  });
  it('dedupeBatch: kopyalar birleşir, seanslar ayrı kalır', () => {
    const items = [
      { ...base, platform: 'PASSO', externalId: '1' },
      { ...base, platform: 'BUBILET', externalId: '2' },
      { ...base, platform: 'BUBILET', externalId: '3', startDate: at('2026-12-20T20:00:00Z') }
    ];
    const r = dedupeBatch(items, (cur, inc) => inc.platform === 'BUBILET' && cur.platform !== 'BUBILET');
    expect(r.kept).toHaveLength(2);
    expect(r.merged).toHaveLength(1);
    expect(r.kept[0]!.platform).toBe('BUBILET');
  });
});
