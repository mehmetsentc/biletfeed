import { describe, expect, it } from 'vitest';
import {
  affectsTicketHolders,
  appendModerationLog,
  classifyEventEdit,
  editModerationMode,
  isMinorDescriptionEdit,
  isMinorTitleEdit,
  mergeRevision,
  MODERATION_LOG_LIMIT,
  readPendingRevision,
  splitEventPatch,
  type EventEditSnapshot
} from './edit-moderation';

const base: EventEditSnapshot = {
  title: 'Mor ve Ötesi Konseri',
  description:
    'Mor ve Ötesi, yeni albümünün şarkılarını ilk kez sahnede seslendirecek. Kapılar 20:00 saatinde açılıyor ve konser iki saat sürecek.',
  performers: [{ name: 'Mor ve Ötesi' }],
  venueId: 'v1',
  venueName: 'Zorlu PSM',
  venueAddress: 'Zincirlikuyu',
  citySlug: 'istanbul',
  categorySlug: 'konser',
  startDate: new Date('2027-03-01T17:00:00Z'),
  endDate: new Date('2027-03-01T20:00:00Z'),
  externalLink: null,
  listingMode: 'sell',
  isFree: false,
  isOnline: false,
  onlineUrl: null,
  coverImage: 'https://firebasestorage.googleapis.com/a.jpg',
  gallery: [],
  mediaAssets: null
};

describe('önemsiz düzenleme sezgisi', () => {
  it('başlıktaki yazım düzeltmesi önemsizdir', () => {
    expect(isMinorTitleEdit('Mor ve Ötesi Konsri', 'Mor ve Ötesi Konseri')).toBe(true);
    expect(isMinorTitleEdit('mor ve ötesi konseri', 'Mor ve Ötesi Konseri')).toBe(true);
  });
  it('başlıkta isim veya rakam değişimi önemlidir', () => {
    expect(isMinorTitleEdit('Mor ve Ötesi Konseri', 'Duman Konseri')).toBe(false);
    expect(isMinorTitleEdit('Festival 2026', 'Festival 2027')).toBe(false);
  });
  it('açıklamada yazım düzeltmesi önemsiz, saat/niteliğin değişmesi önemli', () => {
    const fixed = base.description.replace('seslendirecek', 'seslendircek');
    expect(isMinorDescriptionEdit(fixed, base.description)).toBe(true);
    expect(isMinorDescriptionEdit(base.description, base.description.replace('20:00', '21:00'))).toBe(false);
    expect(
      isMinorDescriptionEdit(base.description, 'Etkinlik iptal edildi. Yerine akustik bir söyleşi yapılacak, sanatçı katılmayacak.')
    ).toBe(false);
  });
});

describe('classifyEventEdit', () => {
  it('değişmeyen değerler önemli sayılmaz', () => {
    expect(
      classifyEventEdit(base, {
        title: base.title,
        venueId: 'v1',
        startDate: base.startDate.toISOString(),
        performers: [{ name: 'mor ve ötesi', artistId: 'a1' }],
        tags: ['rock'],
        rules: 'yeni kural',
        capacity: 500
      })
    ).toEqual([]);
  });
  it('listelenen tüm önemli alanları yakalar', () => {
    const fields = classifyEventEdit(base, {
      title: 'Duman Konseri',
      performers: [{ name: 'Duman' }],
      venueName: 'Volkswagen Arena',
      citySlug: 'ankara',
      startDate: '2027-03-02T17:00:00.000Z',
      externalLink: 'https://www.biletix.com/x',
      listingMode: 'external_ticket',
      isFree: true,
      coverImage: 'https://firebasestorage.googleapis.com/b.jpg',
      description: 'Tamamen farklı bir etkinlik açıklaması, nitelik değişti ve tarih 2 Mart oldu.'
    });
    expect(fields).toEqual([
      'title',
      'performers',
      'venue',
      'city',
      'dates',
      'externalLink',
      'listingMode',
      'isFree',
      'images',
      'description'
    ]);
  });
  it('seans tarihleri değişirse önemlidir', () => {
    const snap = {
      ...base,
      sessions: [
        { eventId: 'e1', startDate: base.startDate, endDate: base.endDate },
        { eventId: 'e2', startDate: new Date('2027-03-08T17:00:00Z'), endDate: new Date('2027-03-08T20:00:00Z') }
      ]
    };
    const same = snap.sessions.map((s) => ({ eventId: s.eventId, startDate: s.startDate.toISOString(), endDate: s.endDate.toISOString() }));
    expect(classifyEventEdit(snap, { sessions: same })).toEqual([]);
    const moved = [same[0], { ...same[1]!, startDate: '2027-03-09T17:00:00.000Z' }];
    expect(classifyEventEdit(snap, { sessions: moved })).toEqual(['dates']);
  });
});

describe('splitEventPatch ve mod', () => {
  it('önemli alan grubu revizyona, gerisi canlıya', () => {
    const { livePatch, revisionPatch } = splitEventPatch(
      { title: 'Duman', venueId: 'v2', venueName: 'Arena', rules: 'x', capacity: 10, startDate: undefined },
      ['title', 'venue']
    );
    expect(revisionPatch).toEqual({ title: 'Duman', venueId: 'v2', venueName: 'Arena' });
    expect(livePatch).toEqual({ rules: 'x', capacity: 10 });
  });
  it('onaysız etkinlik doğrudan, yayındaki onaylı revizyon, yayında olmayan onaylı onay düşürür', () => {
    expect(editModerationMode({ status: 'draft', approvedAt: null })).toBe('direct');
    expect(editModerationMode({ status: 'pending', approvedAt: null })).toBe('direct');
    expect(editModerationMode({ status: 'published', approvedAt: new Date() })).toBe('revision');
    // Moderasyonu atlama girişimi: taslağa al → değiştir → yeniden yayınla
    expect(editModerationMode({ status: 'draft', approvedAt: new Date() })).toBe('reset_approval');
    expect(editModerationMode({ status: 'cancelled', approvedAt: new Date() })).toBe('reset_approval');
  });
  it('bilet sahiplerini etkileyen alanlar', () => {
    expect(affectsTicketHolders(['dates'])).toBe(true);
    expect(affectsTicketHolders(['venue'])).toBe(true);
    expect(affectsTicketHolders(['images', 'description'])).toBe(false);
  });
});

describe('revizyon kaydı', () => {
  it('bekleyen revizyonlar birleşir, yeni değer önceliklidir', () => {
    const a = { patch: { title: 'A', venueId: 'v2' }, fields: ['title', 'venue'] as const, submittedAt: '1', submittedBy: 'u', holderImpact: false };
    const b = { patch: { title: 'B' }, fields: ['title'] as const, submittedAt: '2', submittedBy: 'u', holderImpact: true };
    const m = mergeRevision({ ...a, fields: [...a.fields] }, { ...b, fields: [...b.fields] });
    expect(m.patch).toEqual({ title: 'B', venueId: 'v2' });
    expect(m.fields).toEqual(['title', 'venue']);
    expect(m.holderImpact).toBe(true);
  });
  it('seo içinden okuma ve log sınırı', () => {
    expect(readPendingRevision(null)).toBeNull();
    expect(readPendingRevision({ pendingRevision: { patch: {}, fields: [] } })).not.toBeNull();
    let log: unknown = [];
    for (let i = 0; i < MODERATION_LOG_LIMIT + 5; i++) {
      log = appendModerationLog(log, { at: String(i), by: 'u', action: 'revision_submitted' });
    }
    expect((log as unknown[]).length).toBe(MODERATION_LOG_LIMIT);
  });
});
