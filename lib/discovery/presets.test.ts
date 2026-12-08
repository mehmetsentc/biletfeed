import { describe, expect, it } from 'vitest';
import { istanbulDayKey, matchesAllPresets, matchesDiscoveryPreset, presetDayRange, type PresetEvent } from '@/lib/discovery/presets';

// 2026-12-09 Çarşamba 23:30 İstanbul = 20:30 UTC
const NOW = new Date('2026-12-09T20:30:00Z');
const ev = (startIso: string, over: Partial<PresetEvent> = {}): PresetEvent => ({
  startDate: startIso, categorySlug: 'muzik', isFree: false, citySlug: 'izmir', title: 'Konser', ...over
});

describe('İstanbul saat dilimi', () => {
  it('UTC 21:30 → İstanbul ertesi gün', () => {
    expect(istanbulDayKey(new Date('2026-12-09T21:30:00Z'))).toBe('2026-12-10');
  });
  it('Bugün/Yarın İstanbul gününe göre', () => {
    expect(matchesDiscoveryPreset(ev('2026-12-09T20:00:00Z'), 'bugun', { now: NOW })).toBe(true);
    // UTC'de aynı gün ama İstanbul'da ertesi gün 00:30
    expect(matchesDiscoveryPreset(ev('2026-12-09T21:30:00Z'), 'bugun', { now: NOW })).toBe(false);
    expect(matchesDiscoveryPreset(ev('2026-12-09T21:30:00Z'), 'yarin', { now: NOW })).toBe(true);
  });
  it('Hafta sonu = Cumartesi–Pazar; Bu hafta Pazar dahil', () => {
    expect(presetDayRange('hafta-sonu', NOW)).toEqual(['2026-12-12', '2026-12-13']);
    expect(presetDayRange('bu-hafta', NOW)).toEqual(['2026-12-09', '2026-12-13']);
    expect(presetDayRange('bu-ay', NOW)).toEqual(['2026-12-09', '2026-12-31']);
    const sunday = new Date('2026-12-13T10:00:00Z');
    expect(presetDayRange('hafta-sonu', sunday)).toEqual(['2026-12-13', '2026-12-13']);
  });
  it('çok günlü festival aralıkla kesişirse dahil', () => {
    const f = ev('2026-12-05T10:00:00Z', { endDate: '2026-12-12T20:00:00Z', categorySlug: 'festival' });
    expect(matchesDiscoveryPreset(f, 'hafta-sonu', { now: NOW })).toBe(true);
  });
});

describe('tür ve diğer ön ayarlar', () => {
  it('elektronik / gece hayatı / stand-up / kültür', () => {
    expect(matchesDiscoveryPreset(ev('2026-12-12T20:00:00Z', { title: 'Techno Night w/ DJ X' }), 'elektronik-muzik', { now: NOW })).toBe(true);
    expect(matchesDiscoveryPreset(ev('2026-12-12T20:00:00Z', { title: 'Cuma Gecesi Kulüp Partisi' }), 'gece-hayati', { now: NOW })).toBe(true);
    expect(matchesDiscoveryPreset(ev('2026-12-12T20:00:00Z', { title: 'Cem Yılmaz Stand-Up', categorySlug: 'diger' }), 'stand-up', { now: NOW })).toBe(true);
    expect(matchesDiscoveryPreset(ev('2026-12-12T20:00:00Z', { title: 'Kuğu Gölü Balesi', categorySlug: 'diger' }), 'kultur-sanat', { now: NOW })).toBe(true);
    expect(matchesDiscoveryPreset(ev('2026-12-12T20:00:00Z', { title: 'Duman' }), 'tiyatro', { now: NOW })).toBe(false);
  });
  it('Şehrimdeki seçili şehir yoksa boş', () => {
    expect(matchesDiscoveryPreset(ev('2026-12-12T20:00:00Z'), 'sehrimde', { now: NOW })).toBe(false);
    expect(matchesDiscoveryPreset(ev('2026-12-12T20:00:00Z'), 'sehrimde', { now: NOW, userCitySlug: 'izmir' })).toBe(true);
  });
  it('Yeni eklenenler createdAt yoksa dahil edilmez (uydurma yok)', () => {
    expect(matchesDiscoveryPreset(ev('2026-12-12T20:00:00Z'), 'yeni-eklenenler', { now: NOW })).toBe(false);
    expect(matchesDiscoveryPreset(ev('2026-12-12T20:00:00Z', { createdAt: '2026-12-08T10:00:00Z' }), 'yeni-eklenenler', { now: NOW })).toBe(true);
  });
  it('ön ayarlar birlikte uygulanır (VE)', () => {
    const e = ev('2026-12-12T20:00:00Z', { isFree: true });
    expect(matchesAllPresets(e, ['hafta-sonu', 'konserler', 'ucretsiz'], { now: NOW })).toBe(true);
    expect(matchesAllPresets(e, ['bugun', 'konserler'], { now: NOW })).toBe(false);
  });
});
