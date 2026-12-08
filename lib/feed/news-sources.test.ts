import { describe, expect, it } from 'vitest';
import {
  applyOverride,
  canAutoDraft,
  canAutoPublish,
  canFetch,
  canUseSourceImage,
  currentSearchYear,
  NEWS_SOURCE_REGISTRY,
  resolveSearchQuery
} from '@/lib/feed/news-sources';

describe('haber kaynağı kaydı ve izin kapısı', () => {
  it('uluslararası yayınların hiçbiri otomatik izinli/etkin değil', () => {
    for (const id of ['billboard', 'rolling-stone', 'nme', 'variety-music', 'mbw', 'djmag', 'mixmag', 'ra', 'edm-com', 'beatport-news', 'pitchfork']) {
      const s = NEWS_SOURCE_REGISTRY.find((x) => x.id === id);
      expect(s, id).toBeTruthy();
      expect(s!.active, id).toBe(false);
      expect(canAutoDraft(s!.license), id).toBe(false);
    }
  });

  it('yalnızca BiletFeed içeriği varsayılan etkin', () => {
    expect(NEWS_SOURCE_REGISTRY.filter((s) => s.active).map((s) => s.id)).toEqual(['biletfeed-events']);
  });

  it('not_permitted kaynak admin etkinleştirse bile çekilmez', () => {
    const dj = NEWS_SOURCE_REGISTRY.find((s) => s.id === 'djmag')!;
    const eff = applyOverride(dj, { active: true });
    expect(eff.active).toBe(false);
    expect(canFetch(eff)).toBe(false);
  });

  it('izin sınıfı kapıları', () => {
    expect(canAutoDraft('facts_only')).toBe(true);
    expect(canAutoPublish('facts_only')).toBe(false);
    expect(canUseSourceImage('facts_only')).toBe(false);
    expect(canUseSourceImage('unverified')).toBe(false);
    expect(canAutoPublish('owned')).toBe(true);
  });

  it('arama sorgusu yılı sabit değil, takvimden gelir', () => {
    const src = NEWS_SOURCE_REGISTRY.find((s) => s.id === 'tavily-festival-tr')!;
    expect(resolveSearchQuery(src, new Date('2027-05-01T00:00:00Z'))?.query).toContain('2027');
    expect(currentSearchYear(new Date('2026-12-31T22:00:00Z'))).toBe(2027);
  });
});
