import { describe, expect, it } from 'vitest';
import type { ScrapedEventRaw } from '@/lib/scraper/types';
import { TURKEY_PROVINCES, isKnownLocationSlug, resolveLocation, toLocationKey } from './provinces';
import { summarizeValidation, validateScrapedEvent } from './validate';
import { effectiveFreshnessMode, getFreshnessMode, getImportMode, planStaleExternalEvents } from './freshness';

const NOW = new Date('2026-12-08T12:00:00Z');
const day = 86400_000;

function raw(over: Partial<ScrapedEventRaw> = {}): ScrapedEventRaw {
  return {
    platform: 'PASSO',
    externalId: 'p-123',
    externalUrl: 'https://www.passo.com.tr/tr/etkinlik/konser/123',
    title: 'Demo Konser',
    description: 'Açıklama',
    coverImage: 'https://image.passo.com.tr/x.jpg',
    citySlug: 'izmir',
    cityName: 'İzmir',
    categorySlug: 'muzik',
    eventType: 'concert',
    startDate: new Date(NOW.getTime() + 5 * day),
    endDate: new Date(NOW.getTime() + 5 * day + 3 * 3600_000),
    price: 450,
    isFree: false,
    ...over
  };
}

describe('81 il sözlüğü', () => {
  it('81 il, benzersiz plaka ve slug', () => {
    expect(TURKEY_PROVINCES).toHaveLength(81);
    expect(new Set(TURKEY_PROVINCES.map((p) => p.plate)).size).toBe(81);
    expect(new Set(TURKEY_PROVINCES.map((p) => p.slug)).size).toBe(81);
  });

  it('Türkçe ad, ASCII slug, büyük harf ve ilçe adları çözülür', () => {
    expect(resolveLocation('İZMİR')?.slug).toBe('izmir');
    expect(resolveLocation('Şanlıurfa')?.slug).toBe('sanliurfa');
    expect(resolveLocation('Iğdır')?.slug).toBe('igdir');
    expect(resolveLocation('Bodrum')).toMatchObject({ slug: 'mugla', kind: 'district' });
    expect(resolveLocation('Kadıköy, İstanbul')?.slug).toBe('istanbul');
    expect(resolveLocation('Afyonkarahisar')?.slug).toBe('afyon'); // mevcut DB slug'ı korunur
    expect(resolveLocation('online')).toMatchObject({ slug: 'online', kind: 'other' });
  });

  it('bilinmeyen veya boş girdi sessizce İstanbul olmaz', () => {
    expect(resolveLocation('')).toBeNull();
    expect(resolveLocation('Atlantis')).toBeNull();
    expect(isKnownLocationSlug('atlantis')).toBe(false);
    expect(toLocationKey('Çanakkale Boğazı')).toBe('canakkale-bogazi');
  });
});

describe('etkinlik doğrulama', () => {
  it('geçerli kayıt kabul edilir', () => {
    const r = validateScrapedEvent(raw(), NOW);
    expect(r.valid).toBe(true);
    expect(r.errors).toEqual([]);
  });

  it('yabancı alan adına giden link reddedilir', () => {
    const r = validateScrapedEvent(raw({ externalUrl: 'https://passo.com.tr.evil.example/x' }), NOW);
    expect(r.valid).toBe(false);
    expect(r.errors.map((e) => e.code)).toContain('url_foreign_domain');
    expect(validateScrapedEvent(raw({ externalUrl: 'http://www.passo.com.tr/x' }), NOW).errors[0].code).toBe('url_invalid');
  });

  it('geçmiş, çok ileri ve okunamayan tarih reddedilir', () => {
    const past = new Date(NOW.getTime() - 2 * day);
    expect(validateScrapedEvent(raw({ startDate: past, endDate: past }), NOW).errors[0].code).toBe('event_past');
    const far = new Date(NOW.getTime() + 900 * day);
    expect(validateScrapedEvent(raw({ startDate: far, endDate: far }), NOW).errors[0].code).toBe('start_too_far');
    expect(validateScrapedEvent(raw({ startDate: new Date('x') }), NOW).errors[0].code).toBe('start_invalid');
  });

  it('bitiş başlangıçtan önceyse düzeltilir', () => {
    const r = validateScrapedEvent(raw({ endDate: new Date(NOW.getTime()) }), NOW);
    expect(r.valid).toBe(true);
    expect(r.event.endDate.getTime() - r.event.startDate.getTime()).toBe(3 * 3600_000);
    expect(r.warnings.map((w) => w.code)).toContain('end_before_start');
  });

  it('fiyat ve ücretsiz bayrağı', () => {
    expect(validateScrapedEvent(raw({ price: -1 }), NOW).valid).toBe(false);
    expect(validateScrapedEvent(raw({ price: Number.NaN }), NOW).valid).toBe(false);
    const r = validateScrapedEvent(raw({ isFree: true, price: 100 }), NOW);
    expect(r.valid).toBe(true);
    expect(r.event.isFree).toBe(false);
  });

  it('şehir ilçe adından normalize edilir, bilinmeyen şehir reddedilir', () => {
    const r = validateScrapedEvent(raw({ citySlug: 'cesme', cityName: 'Çeşme' }), NOW);
    expect(r.valid).toBe(true);
    expect(r.event.citySlug).toBe('izmir');
    expect(r.event.cityName).toBe('İzmir');
    expect(validateScrapedEvent(raw({ citySlug: 'atlantis', cityName: 'Atlantis' }), NOW).errors[0].code).toBe('city_unknown');
  });

  it('özet kod bazında sayar', () => {
    const s = summarizeValidation([
      validateScrapedEvent(raw(), NOW),
      validateScrapedEvent(raw({ title: '' }), NOW)
    ]);
    expect(s).toMatchObject({ checked: 2, valid: 1, rejected: 1 });
    expect(s.byCode.title_missing).toBe(1);
  });
});

describe('güncellik planı v2', () => {
  const ev = (id: string, platform: 'PASSO' | 'BUBILET', lastSeenDaysAgo: number | null, extra: Record<string, unknown> = {}) => ({
    id,
    externalPlatform: platform,
    externalEventId: id,
    lastScrapedAt: lastSeenDaysAgo === null ? null : new Date(NOW.getTime() - lastSeenDaysAgo * day),
    startDate: new Date(NOW.getTime() + 10 * day),
    ...extra
  });
  const ok = (fetched = 50, seen: string[] = []) => ({ outcome: 'success' as const, complete: true, fetched, seenExternalIds: seen });
  // Son görülmeden sonra 1 tam tarama daha olmuş (bu çalıştırma ile 2)
  const hist = { healthyRunTimes: [new Date(NOW.getTime() - 1 * day)], healthyRunFetched: [50, 52] };
  const fresh = Array.from({ length: 9 }, (_, i) => `f${i}`);

  it('tam taramada görülmeyen + grace aşan + 2 tam tarama kaçıran kayıt adaydır', () => {
    const events = [...fresh.map((id) => ev(id, 'PASSO', 0)), ev('stale', 'PASSO', 5)];
    const plan = planStaleExternalEvents(events, { PASSO: ok(50, fresh) }, { PASSO: hist }, { now: NOW });
    expect(plan.staleIds).toEqual(['stale']);
    expect(plan.platforms.PASSO.action).toBe('apply');
  });

  it('bu taramada görülen kayıt lastScrapedAt eski olsa da aday değildir', () => {
    const events = [...fresh.map((id) => ev(id, 'PASSO', 0)), ev('seen', 'PASSO', 5)];
    expect(planStaleExternalEvents(events, { PASSO: ok(50, [...fresh, 'seen']) }, { PASSO: hist }, { now: NOW }).staleIds).toEqual([]);
  });

  it('tek tam tarama yetmez (en az 2 gerekir)', () => {
    const events = [...fresh.map((id) => ev(id, 'PASSO', 0)), ev('stale', 'PASSO', 5)];
    const plan = planStaleExternalEvents(events, { PASSO: ok(50, fresh) }, { PASSO: { healthyRunTimes: [], healthyRunFetched: [50] } }, { now: NOW });
    expect(plan.staleIds).toEqual([]);
    expect(plan.platforms.PASSO.waitingMoreScans).toBe(1);
  });

  it('eksik / başarısız / hız sınırlı taramada hiçbir şey yapılmaz', () => {
    const events = [ev('a', 'BUBILET', 10)];
    expect(planStaleExternalEvents(events, { BUBILET: { ...ok(), complete: false } }, { BUBILET: hist }, { now: NOW }).platforms.BUBILET.action).toBe('skipped_incomplete');
    expect(planStaleExternalEvents(events, { BUBILET: { ...ok(), rateLimited: true } }, { BUBILET: hist }, { now: NOW }).staleIds).toEqual([]);
    expect(planStaleExternalEvents(events, { BUBILET: { ...ok(), outcome: 'partial' } }, {}, { now: NOW }).platforms.BUBILET.action).toBe('skipped_unhealthy');
    expect(planStaleExternalEvents(events, {}, {}, { now: NOW }).platforms.BUBILET.action).toBe('skipped_unhealthy');
  });

  it('anormal hacim düşüşünde işlem yapılmaz', () => {
    const events = [ev('a', 'PASSO', 10)];
    expect(planStaleExternalEvents(events, { PASSO: ok(20) }, { PASSO: hist }, { now: NOW }).platforms.PASSO.action).toBe('skipped_volume_drop');
  });

  it('%30 koruması korunur', () => {
    const events = [ev('a', 'PASSO', 10), ev('b', 'PASSO', 10), ev('c', 'PASSO', 0)];
    const plan = planStaleExternalEvents(events, { PASSO: ok(50, ['c']) }, { PASSO: hist }, { now: NOW });
    expect(plan.staleIds).toEqual([]);
    expect(plan.platforms.PASSO.action).toBe('skipped_ratio');
  });

  it('düşük hacimli kaynakta mutlak sınır uygulanır', () => {
    const lowHist = { healthyRunTimes: [new Date(NOW.getTime() - day)], healthyRunFetched: [4, 4] };
    const two = [ev('a', 'PASSO', 10), ev('b', 'PASSO', 10), ev('c', 'PASSO', 0), ev('d', 'PASSO', 0)];
    const p1 = planStaleExternalEvents(two, { PASSO: ok(4, ['c', 'd']) }, { PASSO: lowHist }, { now: NOW });
    expect(p1.platforms.PASSO.lowVolume).toBe(true);
    expect(p1.staleIds.sort()).toEqual(['a', 'b']);
    const three = [ev('a', 'PASSO', 10), ev('b', 'PASSO', 10), ev('x', 'PASSO', 10), ev('c', 'PASSO', 0)];
    expect(planStaleExternalEvents(three, { PASSO: ok(4, ['c']) }, { PASSO: lowHist }, { now: NOW }).platforms.PASSO.action).toBe('skipped_low_volume_cap');
  });

  it('başka kaynakta yakın zamanda görülen etkinlik korunur', () => {
    const events = [...fresh.map((id) => ev(id, 'PASSO', 0)), ev('multi', 'PASSO', 5, { otherSourceLastSeenAt: NOW })];
    const plan = planStaleExternalEvents(events, { PASSO: ok(50, fresh) }, { PASSO: hist }, { now: NOW });
    expect(plan.staleIds).toEqual([]);
    expect(plan.platforms.PASSO.keptMultiSource).toBe(1);
  });

  it('geçmiş etkinliklere dokunulmaz; modlar güvenli varsayılan', () => {
    const past = { ...ev('p', 'PASSO', 10), startDate: new Date(NOW.getTime() - day) };
    expect(planStaleExternalEvents([past], { PASSO: ok() }, { PASSO: hist }, { now: NOW }).staleIds).toEqual([]);
    expect(getFreshnessMode({})).toBe('dry_run');
    expect(getFreshnessMode({ DISCOVERY_FRESHNESS_MODE: 'apply' })).toBe('apply');
    expect(getFreshnessMode({ DISCOVERY_FRESHNESS_MODE: 'yes' })).toBe('dry_run');
    expect(getImportMode({})).toBe('dry_run');
    expect(effectiveFreshnessMode({ DISCOVERY_FRESHNESS_MODE: 'apply' })).toBe('dry_run');
    expect(effectiveFreshnessMode({ DISCOVERY_FRESHNESS_MODE: 'apply', DISCOVERY_IMPORT_MODE: 'import' })).toBe('apply');
  });
});
