import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/db/prisma', () => ({ prisma: {}, ensureDbConnection: async () => undefined }));
import { editorialEventSchema, pickDuplicateCandidates } from './editorial-events';

const valid = {
  title: 'Kent Orkestrası Yeni Yıl Konseri',
  citySlug: 'izmir',
  organizerSlug: 'izmir-bb',
  categorySlug: 'muzik',
  startDate: '2026-12-30T17:00:00.000Z',
  endDate: '2026-12-30T19:00:00.000Z',
  isFree: true,
  listingMode: 'free_entry',
  description: 'Editoryal açıklama metni, en az on karakter.'
};

describe('editorialEventSchema', () => {
  it('geçerli girdi', () => {
    expect(editorialEventSchema.safeParse(valid).success).toBe(true);
  });
  it('BiletFeed satışı (sell) editoryal akışta açılamaz', () => {
    expect(editorialEventSchema.safeParse({ ...valid, listingMode: 'sell' }).success).toBe(false);
  });
  it('dış bilet modunda link zorunlu ve güvenli olmalı', () => {
    expect(editorialEventSchema.safeParse({ ...valid, isFree: false, listingMode: 'external_ticket' }).success).toBe(false);
    expect(editorialEventSchema.safeParse({ ...valid, isFree: false, listingMode: 'external_ticket', externalTicketUrl: 'https://bit.ly/x' }).success).toBe(false);
    expect(editorialEventSchema.safeParse({ ...valid, isFree: false, listingMode: 'external_ticket', externalTicketUrl: 'https://www.biletix.com/e/1' }).success).toBe(true);
  });
  it('görsel hakkı beyan edilmeden kapak yok; bitiş başlangıçtan önce olamaz', () => {
    expect(editorialEventSchema.safeParse({ ...valid, coverImage: 'https://cdn.example.com/a.jpg' }).success).toBe(false);
    expect(editorialEventSchema.safeParse({ ...valid, coverImage: 'https://cdn.example.com/a.jpg', imageRights: 'licensed' }).success).toBe(true);
    expect(editorialEventSchema.safeParse({ ...valid, endDate: '2026-12-29T10:00:00.000Z' }).success).toBe(false);
  });
});

describe('pickDuplicateCandidates', () => {
  const row = (id: string, title: string, start: string, city = 'izmir') => ({
    id, slug: id, title, startDate: new Date(start), city: { slug: city }, venue: { name: 'Ahmed Adnan Saygun Sanat Merkezi' }
  });
  it('aynı gün aynı il benzer başlık → aday; farklı il/gün → değil', () => {
    const c = pickDuplicateCandidates(
      { title: valid.title, citySlug: 'izmir', venueName: 'Ahmed Adnan Saygun Sanat Merkezi', starts: [new Date(valid.startDate)] },
      [
        row('a', 'Kent Orkestrası Yeni Yıl Konseri', '2026-12-30T17:00:00.000Z'),
        row('b', 'Kent Orkestrası Yeni Yıl Konseri', '2026-12-30T17:00:00.000Z', 'ankara'),
        row('c', 'Kent Orkestrası Yeni Yıl Konseri', '2026-12-31T17:00:00.000Z'),
        row('d', 'Tamamen Başka Bir Tiyatro', '2026-12-30T17:00:00.000Z')
      ]
    );
    expect(c.map((x) => x.id)).toEqual(['a']);
    expect(c[0]!.verdict).toBe('same');
  });
});
