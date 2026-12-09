import { describe, expect, it } from 'vitest';
import {
  applyOverride,
  canAutoDraft,
  canAutoPublish,
  canFetch,
  canUseSourceImage,
  currentSearchYear,
  NEWS_SOURCE_REGISTRY,
  resolveSearchQuery,
  canManualDraft,
  effectiveRights,
  NEWS_RIGHTS
} from '@/lib/feed/news-sources';

describe('haber kaynağı kaydı ve izin kapısı', () => {
  it('uluslararası yayınların hiçbiri otomatik izinli/etkin değil', () => {
    for (const id of ['billboard', 'rolling-stone', 'nme', 'variety-music', 'mbw', 'djmag', 'mixmag', 'ra', 'edm-com', 'beatport-news', 'pitchfork']) {
      const s = NEWS_SOURCE_REGISTRY.find((x) => x.id === id);
      expect(s, id).toBeTruthy();
      expect(s!.active, id).toBe(false);
      expect(canAutoDraft(s!), id).toBe(false);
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

  it('izin sınıfı tek başına hak vermez — her hak ayrı açılmalı', () => {
    // Haklar açıkça verilmeden facts_only / licensed hiçbir şey yapamaz
    expect(canAutoDraft({ license: 'facts_only' })).toBe(false);
    expect(canManualDraft({ license: 'facts_only' })).toBe(false);
    expect(canAutoPublish({ license: 'licensed' })).toBe(false);
    expect(canUseSourceImage({ license: 'press_release' })).toBe(false);
    expect(canFetch({ license: 'licensed', active: true })).toBe(false);
    // owned tam haklı
    expect(canAutoPublish({ license: 'owned' })).toBe(true);
    expect(canUseSourceImage({ license: 'owned' })).toBe(true);
    expect(canFetch({ license: 'owned', active: true })).toBe(true);
  });

  it('açık haklarla kapılar ayrı ayrı açılır', () => {
    const facts = { license: 'facts_only' as const, rights: { autoFetch: true, metadata: true, aiProcessing: true, originalArticle: true } };
    expect(canFetch({ ...facts, active: true })).toBe(true);
    expect(canAutoDraft(facts)).toBe(true);
    expect(canUseSourceImage(facts)).toBe(false); // görsel hakkı ayrı
    expect(canAutoPublish({ ...facts, rights: { ...facts.rights, publish: true } })).toBe(false); // sınıf izin vermez
    // facts_only: otomatik erişim hakkı yoksa otomatik taslak yok, ama editör elle isteyebilir
    const manualOnly = { license: 'facts_only' as const, rights: { aiProcessing: true, originalArticle: true } };
    expect(canAutoDraft(manualOnly)).toBe(false);
    expect(canManualDraft(manualOnly)).toBe(true);
    expect(canUseSourceImage({ license: 'press_release', rights: { imageUse: true } })).toBe(true);
  });

  it('not_permitted hiçbir hakkı açamaz; unverified otomatik taslak üretemez', () => {
    const all = Object.fromEntries(NEWS_RIGHTS.map((k) => [k, true]));
    expect(effectiveRights('not_permitted', all).imageUse).toBe(false);
    expect(canManualDraft({ license: 'not_permitted', rights: all })).toBe(false);
    expect(canAutoDraft({ license: 'unverified', rights: all })).toBe(false);
    expect(canAutoPublish({ license: 'unverified', rights: all })).toBe(false);
  });

  it('arama sorgusu yılı sabit değil, takvimden gelir', () => {
    const src = NEWS_SOURCE_REGISTRY.find((s) => s.id === 'tavily-festival-tr')!;
    expect(resolveSearchQuery(src, new Date('2027-05-01T00:00:00Z'))?.query).toContain('2027');
    expect(currentSearchYear(new Date('2026-12-31T22:00:00Z'))).toBe(2027);
  });
});
