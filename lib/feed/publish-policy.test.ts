import { describe, expect, it } from 'vitest';
import { assertPublishAllowed, autoPublishBlockReason, deriveLifecycle, resolveAutoPublishPolicy } from '@/lib/feed/publish-policy';
import { publishCandidateFromMeta } from '@/lib/feed/post-meta';

const good = { license: 'owned' as const, factCheckOk: true, coverAllowed: true, isAiGenerated: true };

describe('yayın politikası', () => {
  it('otomatik yayın varsayılan KAPALI (production dahil)', () => {
    expect(resolveAutoPublishPolicy({ VERCEL_ENV: 'production' }).enabled).toBe(false);
    expect(resolveAutoPublishPolicy({ VERCEL_ENV: 'production', FEED_DAILY_AUTOPUBLISH: 'off' }).enabled).toBe(false);
    expect(resolveAutoPublishPolicy({ VERCEL_ENV: 'production', FEED_DAILY_AUTOPUBLISH: 'on' }).enabled).toBe(true);
  });

  it('Preview ve yerelde otomatik yayın her zaman kapalı', () => {
    expect(resolveAutoPublishPolicy({ VERCEL_ENV: 'preview', FEED_DAILY_AUTOPUBLISH: 'on' }).enabled).toBe(false);
    expect(resolveAutoPublishPolicy({ FEED_DAILY_AUTOPUBLISH: 'on' }).enabled).toBe(false);
  });

  it('otomasyon opt-in yokken yayınlayamaz (yetkisiz yayın)', () => {
    expect(() => assertPublishAllowed({ kind: 'automation' }, good, { VERCEL_ENV: 'production' })).toThrow(/Otomatik yayın engellendi/);
  });

  it('admin yayını onaydır ama kimlik zorunlu', () => {
    expect(() => assertPublishAllowed({ kind: 'admin', uid: '' }, good, {})).toThrow(/kimliği/);
    expect(() => assertPublishAllowed({ kind: 'admin', uid: 'u1' }, { ...good, license: 'unverified', factCheckOk: false }, {})).not.toThrow();
  });

  it('opt-in açıkken bile izinsiz kaynak, olgu uyarısı veya kapak hakkı yoksa otomasyon yayınlamaz', () => {
    const on = { enabled: true, reason: '' };
    expect(autoPublishBlockReason({ ...good, license: 'facts_only' }, on)).toMatch(/Kaynak sınıfı/);
    expect(autoPublishBlockReason({ ...good, license: 'unverified' }, on)).toMatch(/Kaynak sınıfı/);
    expect(autoPublishBlockReason({ ...good, factCheckOk: false }, on)).toMatch(/Olgu/);
    expect(autoPublishBlockReason({ ...good, coverAllowed: false }, on)).toMatch(/Kapak/);
    expect(autoPublishBlockReason(good, on)).toBeNull();
  });

  it('eski AI kayıtları izinsiz sayılır; olgu kontrolü yoksa geçmez', () => {
    const c = publishCandidateFromMeta({}, true);
    expect(c.license).toBe('unverified');
    expect(c.factCheckOk).toBe(false);
    expect(c.coverAllowed).toBe(false);
    expect(publishCandidateFromMeta({ coverSource: 'branded' }, false)).toMatchObject({ license: 'owned', coverAllowed: true, factCheckOk: true });
  });

  it('yaşam döngüsü eşlemesi', () => {
    expect(deriveLifecycle({ queue: { status: 'pending', stage: 'discovery' } })).toBe('DISCOVERED');
    expect(deriveLifecycle({ queue: { status: 'pending', stage: 'analysis' } })).toBe('VALIDATED');
    expect(deriveLifecycle({ post: { status: 'review' } })).toBe('EDITORIAL_REVIEW');
    expect(deriveLifecycle({ post: { status: 'scheduled' } })).toBe('APPROVED');
    expect(deriveLifecycle({ post: { status: 'published' } })).toBe('PUBLISHED');
    expect(deriveLifecycle({ post: { status: 'published', lastUpdateAt: 'x' } })).toBe('UPDATED');
    expect(deriveLifecycle({ post: { status: 'archived' } })).toBe('ARCHIVED');
  });
});
