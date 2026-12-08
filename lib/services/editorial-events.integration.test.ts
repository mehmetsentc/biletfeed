/**
 * Organizatör satışsız listeleme + editoryal etkinlik entegrasyon testleri
 * (gerçek PostgreSQL). Varsayılan `npm test`'te ATLANIR; yalnız yerel DB:
 *
 *   DB_INTEGRATION_URL=postgresql://postgres:postgres@localhost:5432/biletfeed_disc_it \
 *   DATABASE_URL=$DB_INTEGRATION_URL npx vitest run lib/services/editorial-events.integration.test.ts
 *
 * Kapsam: satışsız gönderim bilet tipi açmaz ve onay kuyruğuna düşer; onay
 * yayına alır; kötü link ve sistem etiketi reddi; editoryal yinelenen tespiti
 * (409) ve bilinçli onayla oluşturma; finansal tablolara dokunulmaz.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';

vi.mock('@/lib/email/send-event-approved-email', () => ({ sendEventApprovedEmail: async () => undefined }));

const url = process.env.DB_INTEGRATION_URL;
const enabled = Boolean(url) && process.env.DATABASE_URL === url;
const suite = enabled ? describe : describe.skip;
const tag = `ed${Date.now().toString(36)}`;

suite('satışsız listeleme ve editoryal etkinlik (gerçek PostgreSQL)', () => {
  let db: PrismaClient;
  let organizerId: string;
  let svc: typeof import('./organizer-events');
  let ed: typeof import('./editorial-events');
  let approvals: typeof import('./event-approvals');
  const start = new Date(Date.now() + 20 * 86400_000);
  const end = new Date(start.getTime() + 2 * 3600_000);
  let finBefore: { orders: number; items: number };

  beforeAll(async () => {
    if (/neon\.tech|biletfeed\.com/i.test(url!)) throw new Error('Yalnızca yerel veritabanı');
    vi.stubEnv('VERCEL_ENV', '');
    db = new PrismaClient({ datasourceUrl: url });
    await db.city.upsert({ where: { slug: `${tag}-sehir` }, update: {}, create: { slug: `${tag}-sehir`, name: `${tag} Şehir` } });
    await db.category.upsert({ where: { slug: `${tag}-kat` }, update: {}, create: { slug: `${tag}-kat`, name: `${tag} Kategori` } });
    const user = await db.user.create({ data: { firebaseUid: `${tag}-uid`, email: `${tag}@example.test`, displayName: 'Test Org' } });
    const org = await db.organizer.create({ data: { slug: `${tag}-org`, name: 'Test Org', description: 'x', ownerId: user.id } });
    organizerId = org.id;
    svc = await import('./organizer-events');
    ed = await import('./editorial-events');
    approvals = await import('./event-approvals');
    finBefore = { orders: await db.order.count(), items: await db.orderItem.count() };
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await db?.$disconnect();
  });

  const base = () => ({
    organizerId,
    title: `${tag} Ücretsiz Park Konseri`,
    description: 'Organizatör açıklaması, en az on karakter.',
    categorySlug: `${tag}-kat`,
    citySlug: `${tag}-sehir`,
    venueName: `${tag} Park`,
    startDate: start,
    endDate: end,
    isFree: true,
    price: 0,
    capacity: 0,
    status: 'pending' as const
  });

  it('ücretsiz giriş: bilet tipi açılmaz, mod etiketi eklenir, onay kuyruğuna düşer, onayla yayınlanır', async () => {
    const ev = await svc.createOrganizerEvent({ ...base(), listingMode: 'free_entry', tags: ['erisim-external-ticket', 'park'] });
    const row = await db.event.findUniqueOrThrow({ where: { id: ev.id }, include: { ticketTypes: true } });
    expect(row.ticketTypes).toHaveLength(0);
    expect(row.listingType).toBe('internal');
    expect(row.status).toBe('pending');
    // Kullanıcının yazdığı sistem etiketi atılır, doğru mod etiketi eklenir
    expect(row.tags).toEqual(expect.arrayContaining(['park', 'erisim-free-entry']));
    expect(row.tags).not.toContain('erisim-external-ticket');

    const pending = await approvals.listPendingInternalEvents();
    expect(pending.some((p: { id: string }) => p.id === ev.id)).toBe(true);
    await approvals.approveInternalEvent(ev.id);
    const after = await db.event.findUniqueOrThrow({ where: { id: ev.id } });
    expect(after.status).toBe('published');
    expect(after.approvedAt).not.toBeNull();
  });

  it('yetkili platform linki: link Event.externalUrl, bilet tipi yok', async () => {
    const ev = await svc.createOrganizerEvent({
      ...base(),
      title: `${tag} Harici Biletli Gösteri`,
      isFree: false,
      price: 300,
      listingMode: 'external_ticket',
      externalLink: 'https://www.biletix.com/etkinlik/XYZ#a'
    });
    const row = await db.event.findUniqueOrThrow({ where: { id: ev.id }, include: { ticketTypes: true } });
    expect(row.externalUrl).toBe('https://www.biletix.com/etkinlik/XYZ');
    expect(row.ticketTypes).toHaveLength(0);
  });

  it('kötü amaçlı link ve linksiz zorunlu mod reddedilir (kayıt oluşmaz)', async () => {
    const before = await db.event.count({ where: { organizerId } });
    await expect(svc.createOrganizerEvent({ ...base(), title: `${tag} K1`, listingMode: 'reservation', externalLink: 'https://bit.ly/x' })).rejects.toThrow(/Kısaltılmış/);
    await expect(svc.createOrganizerEvent({ ...base(), title: `${tag} K2`, listingMode: 'reservation' })).rejects.toThrow(/bağlantı gerekli/);
    await expect(svc.createOrganizerEvent({ ...base(), title: `${tag} K3`, listingMode: 'external_ticket', externalLink: 'https://www.biletfeed.com/odeme' })).rejects.toThrow(/BiletFeed/);
    expect(await db.event.count({ where: { organizerId } })).toBe(before);
  });

  it('organizatör güncellemesi listeleme modu etiketini değiştiremez', async () => {
    const ev = await svc.createOrganizerEvent({ ...base(), title: `${tag} Mod Koruma`, listingMode: 'info', status: 'draft' });
    await svc.updateOrganizerEvent({ eventId: ev.id, organizerId, tags: ['yeni-etiket', 'erisim-external-ticket'] } as never);
    const row = await db.event.findUniqueOrThrow({ where: { id: ev.id } });
    expect(row.tags).toEqual(expect.arrayContaining(['yeni-etiket', 'erisim-info']));
    expect(row.tags).not.toContain('erisim-external-ticket');
  });

  it('editoryal: yinelenen şüphesinde oluşturmaz; bilinçli onayla oluşturur ve denetim izi bırakır', async () => {
    const input = ed.editorialEventSchema.parse({
      title: `${tag} Ücretsiz Park Konseri`,
      citySlug: `${tag}-sehir`,
      district: 'Konak',
      venueName: `${tag} Park`,
      organizerSlug: `${tag}-org`,
      categorySlug: `${tag}-kat`,
      startDate: start.toISOString(),
      endDate: end.toISOString(),
      isFree: true,
      listingMode: 'free_entry',
      officialSourceUrl: 'https://kultur.ornek.gov.tr/etkinlik/1',
      description: 'Editoryal açıklama, en az on karakter.',
      status: 'published'
    });
    const dup = await ed.createEditorialEvent(input, 'admin-uid-test');
    expect(dup.ok).toBe(false);
    if (!dup.ok && dup.reason === 'duplicate') expect(dup.duplicates[0]!.verdict).toBe('same');

    const ok = await ed.createEditorialEvent({ ...input, confirmDuplicate: true }, 'admin-uid-test');
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    const row = await db.event.findUniqueOrThrow({ where: { id: ok.eventIds[0]! }, include: { ticketTypes: true } });
    expect(row.status).toBe('published');
    expect(row.approvedAt).not.toBeNull();
    expect(row.ticketTypes).toHaveLength(0);
    expect(row.tags).toEqual(expect.arrayContaining(['editoryal', 'ilce-konak', 'erisim-free-entry']));
    const editorial = (row.seo as Record<string, any>).editorial;
    expect(editorial.createdBy).toBe('admin-uid-test');
    expect(editorial.officialSourceUrl).toBe('https://kultur.ornek.gov.tr/etkinlik/1');
    expect(editorial.duplicateOverride.length).toBeGreaterThan(0);
  });

  it('editoryal: bilinmeyen organizatör reddedilir', async () => {
    const r = await ed.createEditorialEvent(
      ed.editorialEventSchema.parse({
        title: `${tag} Yok`, citySlug: `${tag}-sehir`, organizerSlug: 'olmayan-org', categorySlug: `${tag}-kat`,
        startDate: start.toISOString(), endDate: end.toISOString(), isFree: true, listingMode: 'info',
        description: 'Editoryal açıklama, en az on karakter.'
      }),
      'admin-uid-test'
    );
    expect(r).toEqual({ ok: false, reason: 'organizer_not_found' });
  });

  it('finansal tablolara dokunulmaz', async () => {
    expect({ orders: await db.order.count(), items: await db.orderItem.count() }).toEqual(finBefore);
  });
});
