/**
 * Onaylı etkinlikte yeniden moderasyon entegrasyon testleri (gerçek PostgreSQL, GÖREV 06.4).
 * Varsayılan `npm test`'te ATLANIR; yalnız yerel DB:
 *
 *   DB_INTEGRATION_URL=postgresql://postgres:postgres@localhost:5432/biletfeed_disc_it \
 *   DATABASE_URL=$DB_INTEGRATION_URL npx vitest run lib/services/event-revisions.integration.test.ts
 *
 * Kapsam: yazım düzeltmesi doğrudan uygulanır; önemli değişiklik canlıya yansımaz,
 * revizyonda bekler; onay uygular + bilet sahibi varsa duyuru; red canlıyı korur;
 * taslağa alıp yeniden yayınlama ile moderasyon atlanamaz; satılmış bilette satış şekli
 * değişmez; acil iptal/erteleme anında yayınlanır, organizatör sistem duyurusunu silemez.
 * Test siparişi yalnızca bu yerel DB'de, ödeme sağlayıcısı çağrılmadan oluşturulur.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';

vi.mock('@/lib/email/send-event-approved-email', () => ({ sendEventApprovedEmail: async () => undefined }));

const url = process.env.DB_INTEGRATION_URL;
const enabled = Boolean(url) && process.env.DATABASE_URL === url;
const suite = enabled ? describe : describe.skip;
const tag = `rv${Date.now().toString(36)}`;

suite('onaylı etkinlik düzenleme moderasyonu (gerçek PostgreSQL)', () => {
  let db: PrismaClient;
  let organizerId: string;
  let userId: string;
  let rev: typeof import('./event-revisions');
  let svc: typeof import('./organizer-events');
  let rules: typeof import('./event-rules');
  const start = new Date(Date.now() + 30 * 86400_000);
  const end = new Date(start.getTime() + 3 * 3600_000);

  async function publishedEvent(title: string) {
    const ev = await svc.createOrganizerEvent({
      organizerId,
      title,
      description: 'Sanatçı yeni albümünü ilk kez seslendirecek, kapılar 20:00 saatinde açılıyor.',
      categorySlug: `${tag}-kat`,
      citySlug: `${tag}-sehir`,
      venueName: `${tag} Sahne`,
      startDate: start,
      endDate: end,
      isFree: true,
      price: 0,
      capacity: 0,
      listingMode: 'free_entry',
      status: 'pending'
    });
    await db.event.update({ where: { id: ev.id }, data: { status: 'published', approvedAt: new Date() } });
    return ev.id;
  }

  beforeAll(async () => {
    if (/neon\.tech|biletfeed\.com/i.test(url!)) throw new Error('Yalnızca yerel veritabanı');
    vi.stubEnv('VERCEL_ENV', '');
    db = new PrismaClient({ datasourceUrl: url });
    await db.city.upsert({ where: { slug: `${tag}-sehir` }, update: {}, create: { slug: `${tag}-sehir`, name: `${tag} Şehir` } });
    await db.city.upsert({ where: { slug: `${tag}-sehir2` }, update: {}, create: { slug: `${tag}-sehir2`, name: `${tag} Şehir 2` } });
    await db.category.upsert({ where: { slug: `${tag}-kat` }, update: {}, create: { slug: `${tag}-kat`, name: `${tag} Kategori` } });
    const user = await db.user.create({ data: { firebaseUid: `${tag}-uid`, email: `${tag}@example.test`, displayName: 'Test Org' } });
    userId = user.id;
    const org = await db.organizer.create({ data: { slug: `${tag}-org`, name: 'Test Org', description: 'x', ownerId: user.id } });
    organizerId = org.id;
    rev = await import('./event-revisions');
    svc = await import('./organizer-events');
    rules = await import('./event-rules');
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await db?.$disconnect();
  });

  it('yazım düzeltmesi doğrudan uygulanır, revizyon oluşmaz', async () => {
    const id = await publishedEvent(`${tag} Akustik Gece`);
    const d = await rev.moderateOrganizerEdit({ organizerId, eventId: id, patch: { title: `${tag} Akustik Gecee` }, actorUid: userId });
    expect(d.mode).toBe('revision');
    expect(d.significant).toEqual([]);
    await rev.applyOrganizerEventPatch(organizerId, id, d.livePatch);
    const row = await db.event.findUniqueOrThrow({ where: { id } });
    expect(row.title).toBe(`${tag} Akustik Gecee`);
    expect((row.seo as Record<string, unknown> | null)?.pendingRevision).toBeUndefined();
  });

  it('önemli değişiklik canlıya yansımaz; onay uygular, red canlıyı korur', async () => {
    const id = await publishedEvent(`${tag} Rock Gecesi`);
    const before = await db.event.findUniqueOrThrow({ where: { id }, include: { city: true } });
    const newStart = new Date(start.getTime() + 86400_000);
    const d = await rev.moderateOrganizerEdit({
      organizerId,
      eventId: id,
      patch: { title: `${tag} Tamamen Başka Etkinlik`, citySlug: `${tag}-sehir2`, startDate: newStart.toISOString(), rules: 'Yeni kural metni' },
      actorUid: userId
    });
    expect(d.significant).toEqual(['title', 'city', 'dates']);
    expect(d.livePatch).toEqual({ rules: 'Yeni kural metni' });
    await rev.applyOrganizerEventPatch(organizerId, id, d.livePatch);

    const live = await db.event.findUniqueOrThrow({ where: { id }, include: { city: true } });
    expect(live.title).toBe(before.title);
    expect(live.city?.slug).toBe(before.city?.slug);
    expect(live.startDate.getTime()).toBe(before.startDate.getTime());
    expect(live.status).toBe('published');

    const pending = await rev.listPendingEventRevisions();
    expect(pending.find((p) => p.id === id)?.revision.fields).toEqual(['title', 'city', 'dates']);

    const res = await rev.approveEventRevision(id, 'admin-test');
    expect(res.holderNotice).toBe(false); // satılmış bilet yok
    const after = await db.event.findUniqueOrThrow({ where: { id }, include: { city: true } });
    expect(after.title).toBe(`${tag} Tamamen Başka Etkinlik`);
    expect(after.city?.slug).toBe(`${tag}-sehir2`);
    expect(after.startDate.getTime()).toBe(newStart.getTime());
    const seo = after.seo as Record<string, unknown>;
    expect(seo.pendingRevision).toBeUndefined();
    expect((seo.moderationLog as Array<{ action: string }>).map((l) => l.action)).toEqual([
      'revision_submitted',
      'revision_approved'
    ]);

    // Red: canlı aynen kalır
    await rev.moderateOrganizerEdit({ organizerId, eventId: id, patch: { venueName: `${tag} Başka Mekan` }, actorUid: userId });
    await rev.rejectEventRevision(id, 'admin-test', 'Mekan doğrulanamadı');
    const rejected = await db.event.findUniqueOrThrow({ where: { id }, include: { venue: true } });
    expect(rejected.venue?.name).toBe(`${tag} Sahne`);
    expect(await rev.listPendingEventRevisions().then((r) => r.some((x) => x.id === id))).toBe(false);
  });

  it('moderasyon atlanamaz: taslağa al → önemli değişiklik → onay düşer, doğrudan yayın reddedilir', async () => {
    const id = await publishedEvent(`${tag} Caz Akşamı`);
    await svc.updateOrganizerEventStatus(organizerId, id, 'draft');
    const d = await rev.moderateOrganizerEdit({ organizerId, eventId: id, patch: { title: `${tag} Bambaşka Parti` }, actorUid: userId });
    expect(d.mode).toBe('reset_approval');
    await rev.applyOrganizerEventPatch(organizerId, id, d.livePatch);
    const row = await db.event.findUniqueOrThrow({ where: { id } });
    expect(row.approvedAt).toBeNull();
    await expect(svc.updateOrganizerEventStatus(organizerId, id, 'published')).rejects.toThrow(/doğrudan yayınlayamazsınız/);
  });

  it('bilet sahibi varken: satış şekli değişmez; tarih değişikliği onayında duyuru oluşur', async () => {
    const id = await publishedEvent(`${tag} Festival`);
    const tt = await db.ticketType.create({
      data: { eventId: id, name: 'Genel', type: 'general', price: 0, currency: 'TRY', quantity: 10, sold: 1, capacity: 10, saleStartDate: new Date(), saleEndDate: end, status: 'active' }
    });
    const order = await db.order.create({
      data: { userId, eventId: id, organizerId, subtotal: 0, total: 0, paymentProvider: 'test-yerel', status: 'paid' }
    });
    await db.purchasedTicket.create({
      data: { orderId: order.id, ticketTypeId: tt.id, ticketCode: `${tag}-T1`, userId, eventId: id, validationToken: 'x' }
    });

    await expect(
      rev.moderateOrganizerEdit({ organizerId, eventId: id, patch: { isFree: false, price: 100 }, actorUid: userId })
    ).rejects.toThrow(/satış şekli veya ücret modeli/);

    const newStart = new Date(start.getTime() + 2 * 86400_000);
    const d = await rev.moderateOrganizerEdit({ organizerId, eventId: id, patch: { startDate: newStart.toISOString() }, actorUid: userId });
    expect(d.significant).toEqual(['dates']);
    const res = await rev.approveEventRevision(id, 'admin-test');
    expect(res.holderNotice).toBe(true);
    const ann = await db.eventAnnouncement.findMany({ where: { eventId: id } });
    expect(ann.some((a) => a.titleTr === 'Etkinlik bilgileri güncellendi' && a.sortOrder < 0)).toBe(true);
  });

  it('acil erteleme anında yayınlanır; organizatör kural kaydıyla sistem duyurusunu silemez; iptal durumu değiştirir', async () => {
    const id = await publishedEvent(`${tag} Açık Hava`);
    await rev.postUrgentEventNotice({ eventId: id, organizerId, actorUid: userId, kind: 'postpone', message: 'Hava muhalefeti nedeniyle etkinlik ertelenmiştir.' });
    let row = await db.event.findUniqueOrThrow({ where: { id } });
    expect(row.tags).toContain('ertelendi');
    expect(row.status).toBe('published');

    await rules.saveEventRuleSet(id, organizerId, {
      selectedRules: [],
      customRules: [],
      announcements: [{ titleTr: 'Organizatör duyurusu', contentTr: 'Otopark ücretsizdir.' }]
    });
    const ann = await db.eventAnnouncement.findMany({ where: { eventId: id }, orderBy: { sortOrder: 'asc' } });
    expect(ann.map((a) => a.titleTr)).toEqual(['Etkinlik ertelendi', 'Organizatör duyurusu']);

    await rev.postUrgentEventNotice({ eventId: id, organizerId, actorUid: userId, kind: 'cancel', message: 'Etkinlik iptal edilmiştir, iade süreci duyurulacaktır.' });
    row = await db.event.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe('cancelled');
    const log = (row.seo as Record<string, unknown>).moderationLog as Array<{ action: string }>;
    expect(log.map((l) => l.action)).toEqual(['urgent_postpone', 'urgent_cancel']);
    // Başka organizatörün etkinliğine bildirim yapılamaz
    await expect(
      rev.postUrgentEventNotice({ eventId: id, organizerId: '00000000-0000-0000-0000-000000000000', actorUid: userId, kind: 'cancel', message: 'Yetkisiz deneme mesajı burada.' })
    ).rejects.toThrow(/bulunamadı/);
  });
});
