/**
 * LAUNCH 02 — organizatör satış kapısı, iptal/erteleme izlenebilirliği ve
 * organizatörler arası izolasyon (gerçek yerel PostgreSQL; e-posta gönderilmez).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: () => {}
}));
vi.mock('@/lib/email/send-event-approved-email', () => ({
  sendEventApprovedEmail: vi.fn(async () => undefined)
}));

const url = process.env.DB_INTEGRATION_URL;
const enabled = Boolean(url) && process.env.DATABASE_URL === url;
const suite = enabled ? describe : describe.skip;

suite('etkinlik operasyonları (gerçek PostgreSQL)', () => {
  let db: PrismaClient;
  const tag = `ops${Date.now()}`;
  let refs: { orgA: string; orgB: string; userA: string; buyer: string; city: string; category: string };

  beforeAll(async () => {
    if (/neon\.tech|biletfeed\.com/i.test(url!)) throw new Error('Yalnızca yerel veritabanı');
    db = new PrismaClient({ datasourceUrl: url });
    const mk = (s: string) =>
      db.user.create({ data: { firebaseUid: `${tag}-${s}`, email: `${tag}-${s}@example.test`, displayName: s } });
    const [ua, ub, buyer] = await Promise.all([mk('a'), mk('b'), mk('buyer')]);
    const orgA = await db.organizer.create({
      data: { slug: `${tag}-a`, name: 'Org A', description: 'x', ownerId: ua.id, status: 'approved' }
    });
    const orgB = await db.organizer.create({
      data: { slug: `${tag}-b`, name: 'Org B', description: 'x', ownerId: ub.id, status: 'approved' }
    });
    const city = await db.city.create({ data: { slug: `${tag}-c`, name: 'C' } });
    const category = await db.category.create({ data: { slug: `${tag}-k`, name: 'K' } });
    refs = { orgA: orgA.id, orgB: orgB.id, userA: ua.id, buyer: buyer.id, city: city.id, category: category.id };
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  async function makeEvent(opts: { slug: string; status: 'pending' | 'published'; price: number; org?: string }) {
    const start = new Date(Date.now() + 10 * 864e5);
    return db.event.create({
      data: {
        slug: `${tag}-${opts.slug}`,
        title: opts.slug,
        description: 'x',
        organizerId: opts.org ?? refs.orgA,
        cityId: refs.city,
        categoryId: refs.category,
        coverImage: 'https://example.test/c.jpg',
        startDate: start,
        endDate: new Date(start.getTime() + 3 * 36e5),
        status: opts.status,
        isFree: opts.price === 0,
        ticketTypes: {
          create: {
            name: 'Genel',
            price: opts.price,
            quantity: 50,
            capacity: 50,
            saleStartDate: new Date(Date.now() - 864e5),
            saleEndDate: start
          }
        }
      },
      include: { ticketTypes: true }
    });
  }

  it('doğrulanmamış organizatörün ücretli etkinliği onaylanamaz; doğrulama + fatura profili sonrası onaylanır', async () => {
    const { approveEvent } = await import('./event-approvals');
    const ev = await makeEvent({ slug: 'paid', status: 'pending', price: 250 });
    await expect(approveEvent(ev.id)).rejects.toThrow(/doğrulanmadı/);
    expect((await db.event.findUnique({ where: { id: ev.id } }))?.status).toBe('pending');

    const { updateOrganizerVerified } = await import('./admin-dashboard');
    await updateOrganizerVerified(refs.orgA, true, 'admin-test');
    await expect(approveEvent(ev.id)).rejects.toThrow(/fatura\/IBAN/);

    await db.organizerBillingProfile.create({
      data: {
        organizerId: refs.orgA,
        iban: 'TR330006100519786457841326',
        companyLegalName: 'Org A Ltd. Şti.',
        taxOffice: 'Konak',
        taxNumber: '1234567890',
        invoiceAddress: 'Alsancak Mah. 1 Sk. No:1 İzmir'
      }
    });
    await approveEvent(ev.id);
    expect((await db.event.findUnique({ where: { id: ev.id } }))?.status).toBe('published');
  }, 30_000);

  it('ücretsiz etkinlik doğrulama olmadan onaylanır', async () => {
    const { approveEvent } = await import('./event-approvals');
    const ev = await makeEvent({ slug: 'free', status: 'pending', price: 0, org: refs.orgB });
    await approveEvent(ev.id);
    expect((await db.event.findUnique({ where: { id: ev.id } }))?.status).toBe('published');
  }, 30_000);

  it('yayındaki ücretsiz etkinliğe sonradan ücretli bilet eklemek doğrulanmamış organizatörde reddedilir', async () => {
    const { updateOrganizerEvent } = await import('./organizer-events');
    const ev = await makeEvent({ slug: 'free2paid', status: 'published', price: 0, org: refs.orgB });
    await expect(
      updateOrganizerEvent({
        organizerId: refs.orgB,
        eventId: ev.id,
        isFree: false,
        ticketCategories: [{ name: 'VIP', price: 500, capacity: 10 } as never]
      })
    ).rejects.toThrow(/Ücretli satış onaylanamaz/);
    const types = await db.ticketType.findMany({ where: { eventId: ev.id, deletedAt: null } });
    expect(types.every((t) => t.price === 0)).toBe(true);
  }, 30_000);

  it('organizatör başka organizatörün etkinliğini düzenleyemez/iptal edemez', async () => {
    const { updateOrganizerEvent, updateOrganizerEventStatus } = await import('./organizer-events');
    const ev = await makeEvent({ slug: 'iso', status: 'published', price: 0, org: refs.orgA });
    await expect(
      updateOrganizerEvent({ organizerId: refs.orgB, eventId: ev.id, title: 'ele geçirildi' })
    ).rejects.toThrow(/bulunamadı/);
    await expect(updateOrganizerEventStatus(refs.orgB, ev.id, 'cancelled')).rejects.toThrow(/bulunamadı/);
    expect((await db.event.findUnique({ where: { id: ev.id } }))?.status).toBe('published');
  }, 30_000);

  async function sellOne(eventId: string, ticketTypeId: string) {
    const order = await db.order.create({
      data: {
        userId: refs.buyer,
        eventId,
        organizerId: refs.orgA,
        subtotal: 250,
        total: 250,
        paymentProvider: 'iyzico',
        status: 'pending',
        items: { create: { ticketTypeId, quantity: 1, unitPrice: 250 } }
      }
    });
    const { fulfillPaidOrder } = await import('./orders');
    await fulfillPaidOrder({ orderId: order.id, provider: 'iyzico', providerPaymentId: `${tag}-${eventId}` });
    return order;
  }

  it('iptal: satış anında durur, bilet/sipariş korunur, audit kaydı etkilenen müşteri sayısıyla yazılır', async () => {
    const { updateOrganizerEventStatus } = await import('./organizer-events');
    const { loadCheckoutContext } = await import('./orders');
    const ev = await makeEvent({ slug: 'cancel', status: 'published', price: 250 });
    const order = await sellOne(ev.id, ev.ticketTypes[0].id);

    await updateOrganizerEventStatus(refs.orgA, ev.id, 'cancelled', refs.userA);

    await expect(
      loadCheckoutContext({ userId: refs.buyer, eventSlug: ev.slug, quantity: 1, ticketTypeId: ev.ticketTypes[0].id })
    ).rejects.toThrow();
    expect((await db.order.findUnique({ where: { id: order.id } }))?.status).toBe('paid');
    expect(await db.purchasedTicket.count({ where: { orderId: order.id, status: 'VALID' } })).toBe(1);

    const audit = await db.accountingAuditLog.findFirst({ where: { entityId: ev.id, action: 'event.cancelled' } });
    expect(audit).not.toBeNull();
    expect(audit?.before).toMatchObject({ paidOrders: 1, activeTickets: 1 });
  }, 30_000);

  it('erteleme: eski/yeni tarih etkinlikte saklanır ve audit kaydı yazılır; biletler geçerli kalır', async () => {
    const { updateOrganizerEvent } = await import('./organizer-events');
    const { toMockEvent, eventInclude } = await import('@/lib/mappers/event');
    const ev = await makeEvent({ slug: 'postpone', status: 'published', price: 250 });
    const order = await sellOne(ev.id, ev.ticketTypes[0].id);
    const newStart = new Date(ev.startDate.getTime() + 14 * 864e5);
    const newEnd = new Date(newStart.getTime() + 3 * 36e5);

    await updateOrganizerEvent({
      organizerId: refs.orgA,
      eventId: ev.id,
      actorUserId: refs.userA,
      startDate: newStart,
      endDate: newEnd
    });

    const row = await db.event.findUniqueOrThrow({ where: { id: ev.id }, include: eventInclude });
    const mapped = toMockEvent(row);
    expect(mapped.scheduleHistory?.at(-1)).toMatchObject({
      fromStart: ev.startDate.toISOString(),
      toStart: newStart.toISOString()
    });
    const audit = await db.accountingAuditLog.findFirst({ where: { entityId: ev.id, action: 'event.rescheduled' } });
    expect(audit).not.toBeNull();
    expect(await db.purchasedTicket.count({ where: { orderId: order.id, status: 'VALID' } })).toBe(1);
  }, 30_000);
});
