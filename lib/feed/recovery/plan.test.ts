import { describe, expect, it } from 'vitest';
import manifest from '@/lib/feed/recovery/manifest-2026-12-08.json';
import {
  assertNotUnderRecoveryReview,
  classifyRecoveryRow,
  computePlanHash,
  contentHash,
  missingChecks,
  type RecoveryManifest,
  type RecoveryRow
} from '@/lib/feed/recovery/plan';

const m = manifest as RecoveryManifest;
const item = m.items[0];

function row(over: Partial<RecoveryRow> = {}): RecoveryRow {
  return {
    id: item.id,
    slug: 's',
    title: item.title,
    summary: 'özet',
    content: 'metin',
    coverImage: 'https://firebasestorage.googleapis.com/x.webp',
    status: 'published',
    publishedAt: new Date(item.publishedAt),
    deletedAt: null,
    aiMetadata: { autoPublishedAt: '2026-12-06T17:55:00.000Z' },
    ...over
  };
}

describe('07.2 manifest bütünlüğü', () => {
  it('720 benzersiz ID; 706 + 14 ayrı grup', () => {
    expect(m.count).toBe(720);
    expect(new Set(m.items.map((i) => i.id)).size).toBe(720);
    const groups = m.items.reduce<Record<string, number>>((a, i) => ({ ...a, [i.group]: (a[i.group] ?? 0) + 1 }), {});
    expect(groups).toEqual({ A_2026_12_06_admin_bulk: 706, B_2026_12_07_08_cron: 14 });
    const classes = m.items.reduce<Record<string, number>>((a, i) => ({ ...a, [i.class]: (a[i.class] ?? 0) + 1 }), {});
    expect(classes).toEqual({ FACTUAL_RISK: 399, RIGHTS_UNVERIFIED: 116, NEEDS_REVIEW: 101, ARCHIVE_RECOMMENDED: 101, OUTDATED: 3 });
  });
});

describe('classifyRecoveryRow', () => {
  it('rapordaki gibi yayında → unpublish', () => {
    expect(classifyRecoveryRow(item, row(), m).decision).toBe('unpublish');
  });
  it('kayıt yok → not_found; silinmiş / yayında değil → skip_status', () => {
    expect(classifyRecoveryRow(item, undefined, m).decision).toBe('not_found');
    expect(classifyRecoveryRow(item, row({ deletedAt: new Date() }), m).decision).toBe('skip_status');
    expect(classifyRecoveryRow(item, row({ status: 'archived' }), m).decision).toBe('skip_status');
  });
  it('rapordan sonra editör izi → separate_review (otomatik değiştirilmez)', () => {
    expect(classifyRecoveryRow(item, row({ title: 'Editör düzeltti' }), m).decision).toBe('separate_review');
    expect(classifyRecoveryRow(item, row({ publishedAt: new Date('2026-12-09T10:00:00Z') }), m).decision).toBe('separate_review');
    expect(classifyRecoveryRow(item, row({ aiMetadata: { approvedBy: 'u1' } }), m).decision).toBe('separate_review');
    expect(classifyRecoveryRow(item, row({ aiMetadata: { lastEditedAt: '2026-12-09T00:00:00Z' } }), m).decision).toBe('separate_review');
    expect(classifyRecoveryRow(item, row({ aiMetadata: { coverSource: 'admin', coverSetBy: 'u1' } }), m).decision).toBe('separate_review');
    // rapordan ÖNCEKİ editör izi rapora zaten yansımıştır
    expect(classifyRecoveryRow(item, row({ aiMetadata: { lastUpdateAt: '2026-11-01T00:00:00Z' } }), m).decision).toBe('unpublish');
  });
  it('idempotent: aynı rapor kapsamında incelemede → already_done; editör karar verdiyse dokunulmaz', () => {
    const recovery = { reportId: m.reportId };
    expect(classifyRecoveryRow(item, row({ status: 'review', aiMetadata: { recovery, editorialReview: { reportId: m.reportId } } }), m).decision).toBe('already_done');
    expect(
      classifyRecoveryRow(item, row({ status: 'published', aiMetadata: { recovery, editorialReview: { reportId: m.reportId, verification: { by: 'u1' } } } }), m).decision
    ).toBe('editor_decided');
    expect(classifyRecoveryRow(item, row({ status: 'archived', aiMetadata: { recovery, editorialReview: { decision: 'archive' } } }), m).decision).toBe('editor_decided');
  });
});

describe('plan özeti ve kontrol listesi', () => {
  it('planHash kümeye ve içerik parmak izine bağlı; sıra bağımsız', () => {
    const a = computePlanHash('r', [{ id: 'b', hash: '1' }, { id: 'a', hash: '2' }]);
    expect(a).toBe(computePlanHash('r', [{ id: 'a', hash: '2' }, { id: 'b', hash: '1' }]));
    expect(a).not.toBe(computePlanHash('r', [{ id: 'a', hash: '2' }, { id: 'b', hash: 'X' }]));
    expect(a).not.toBe(computePlanHash('r', [{ id: 'a', hash: '2' }]));
    expect(contentHash(row())).not.toBe(contentHash(row({ content: 'değişti' })));
  });
  it('incelemedeki haber kontrol listesi olmadan yayınlanamaz', () => {
    expect(() => assertNotUnderRecoveryReview({ editorialReview: { reportId: m.reportId } })).toThrow(/kontrol listesi/);
    expect(() => assertNotUnderRecoveryReview({ editorialReview: { reportId: m.reportId, verification: { by: 'u1' } } })).not.toThrow();
    expect(() => assertNotUnderRecoveryReview({})).not.toThrow();
    expect(missingChecks({ source: true, facts: true })).toEqual(['imageRights', 'originality', 'freshness']);
    expect(missingChecks({ source: true, facts: true, imageRights: true, originality: true, freshness: true })).toEqual([]);
  });
});
