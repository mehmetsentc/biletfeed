/**
 * LAUNCH 01 — Ticari kabul akışı (gerçek PostgreSQL, sahte PSP yok: ödeme
 * sonucu doğrudan `fulfillPaidOrder` ile verilir; iyzico doğrulaması DEĞİLDİR).
 *
 * Varsayılan `npm test`'te ATLANIR. Yalnızca yerel/izole veritabanıyla:
 *   DB_INTEGRATION_URL=… DATABASE_URL=… npm run test:integration
 *
 * Kapsam: ödenmiş sipariş → bilet → muhasebe kayıtları (fatura, ödeme kaydı,
 * organizatör hakedişi, gelir erteleme; tekrar çağrıda çift kayıt yok) → QR
 * doğrulama (eşzamanlı iki okutmada tek giriş, ikinci okutma reddi, giriş
 * geçmişi) → yetkisiz personel, yanlış etkinlik, iptal edilmiş bilet reddi.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: () => {}
}));
// Dış yan etki yok: fatura e-postası ve e-belge gönderimi sahte
vi.mock('@/lib/accounting/email', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/accounting/email')>()),
  sendInvoiceEmail: vi.fn(async () => undefined)
}));
vi.mock('@/lib/accounting/einvoice/submit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/accounting/einvoice/submit')>()),
  submitInvoiceToGib: vi.fn(async () => undefined)
}));

const url = process.env.DB_INTEGRATION_URL;
const enabled = Boolean(url) && process.env.DATABASE_URL === url;
const suite = enabled ? describe : describe.skip;

suite('LAUNCH 01 ticari kabul (gerçek PostgreSQL)', () => {
  let admin: PrismaClient;
  const tag = `ca${Date.now()}`;
  let ids: {
    buyer: string;
    ownerUid: string;
    ownerId: string;
    organizer: string;
    otherOrganizer: string;
    event: string;
    otherEvent: string;
    ticketType: string;
  };

  beforeAll(async () => {
    if (/neon\.tech|biletfeed\.com/i.test(url!)) throw new Error('Yalnızca yerel veritabanı');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    admin = new PrismaClient({ datasourceUrl: url });
    const buyer = await admin.user.create({
      data: { firebaseUid: `${tag}-buyer`, email: `${tag}-buyer@example.test`, displayName: 'Alıcı' }
    });
    const owner = await admin.user.create({
      data: { firebaseUid: `${tag}-owner`, email: `${tag}-owner@example.test`, displayName: 'Org Sahibi' }
    });
    const otherOwner = await admin.user.create({
      data: { firebaseUid: `${tag}-other`, email: `${tag}-other@example.test`, displayName: 'Başka Org' }
    });
    const organizer = await admin.organizer.create({
      data: { slug: `${tag}-org`, name: 'Kabul Org', description: 'x', ownerId: owner.id, status: 'approved' }
    });
    const otherOrganizer = await admin.organizer.create({
      data: { slug: `${tag}-org2`, name: 'Diğer Org', description: 'x', ownerId: otherOwner.id, status: 'approved' }
    });
    const city = await admin.city.create({ data: { slug: `${tag}-city`, name: 'Kabul Şehir' } });
    const category = await admin.category.create({ data: { slug: `${tag}-cat`, name: 'Kabul Kategori' } });
    const start = new Date(Date.now() + 7 * 864e5);
    const mkEvent = (slug: string) =>
      admin.event.create({
        data: {
          slug,
          title: `Kabul Etkinliği ${slug}`,
          description: 'x',
          organizerId: organizer.id,
          cityId: city.id,
          categoryId: category.id,
          coverImage: 'https://example.test/c.jpg',
          startDate: start,
          endDate: new Date(start.getTime() + 3 * 36e5),
          status: 'published'
        }
      });
    const event = await mkEvent(`${tag}-event`);
    const otherEvent = await mkEvent(`${tag}-event2`);
    const ticketType = await admin.ticketType.create({
      data: {
        eventId: event.id,
        name: 'Genel',
        price: 100,
        quantity: 2,
        capacity: 2,
        saleStartDate: new Date(Date.now() - 864e5),
        saleEndDate: start
      }
    });
    ids = {
      buyer: buyer.id,
      ownerUid: owner.firebaseUid,
      ownerId: owner.id,
      organizer: organizer.id,
      otherOrganizer: otherOrganizer.id,
      event: event.id,
      otherEvent: otherEvent.id,
      ticketType: ticketType.id
    };
  });

  afterAll(async () => {
    await admin?.$disconnect();
  });

  /** Hizmet bedelli sipariş: 1 × 100 TL bilet + 6 TL hizmet bedeli = 106 TL */
  async function paidOrder(paymentRef: string) {
    const { fulfillPaidOrder } = await import('./orders');
    const order = await admin.order.create({
      data: {
        userId: ids.buyer,
        eventId: ids.event,
        organizerId: ids.organizer,
        subtotal: 100,
        commission: 6,
        total: 106,
        paymentProvider: 'iyzico',
        status: 'pending',
        items: { create: { ticketTypeId: ids.ticketType, quantity: 1, unitPrice: 100 } }
      }
    });
    const res = await fulfillPaidOrder({ orderId: order.id, provider: 'iyzico', providerPaymentId: paymentRef });
    expect(res.alreadyFulfilled).toBe(false);
    const ticket = await admin.purchasedTicket.findFirstOrThrow({ where: { orderId: order.id } });
    return { order, ticket };
  }

  const scanAsOwner = async (ticketCode: string, extra: Record<string, unknown> = {}) => {
    const { validateTicketInput } = await import('./ticket-validation');
    return validateTicketInput({
      ticketCode,
      scannerUid: ids.ownerUid,
      scannerUserId: ids.ownerId,
      scannerOrganizerId: ids.organizer,
      device: 'kabul-testi',
      ...extra
    });
  };

  let first: Awaited<ReturnType<typeof paidOrder>>;

  it('ödeme → sipariş paid, tek bilet, stok düşer; ikinci callback yeni bilet üretmez', async () => {
    first = await paidOrder(`${tag}-pay-1`);
    const { fulfillPaidOrder } = await import('./orders');
    const again = await fulfillPaidOrder({ orderId: first.order.id, provider: 'iyzico', providerPaymentId: `${tag}-pay-1` });
    expect(again.alreadyFulfilled).toBe(true);
    expect(await admin.purchasedTicket.count({ where: { orderId: first.order.id } })).toBe(1);
    expect((await admin.order.findUniqueOrThrow({ where: { id: first.order.id } })).status).toBe('paid');
    expect((await admin.ticketType.findUniqueOrThrow({ where: { id: ids.ticketType } })).sold).toBe(1);
    expect(first.ticket.status).toBe('VALID');
  }, 30_000);

  it('muhasebe: fatura 106 TL (KDV ayrıştırılmış), hakediş brüt 106 / komisyon 6 / net 100; tekrar çağrı çift kayıt üretmez', async () => {
    const { processOrderAccounting } = await import('@/lib/accounting/fulfillment');
    await processOrderAccounting(first.order.id);
    await processOrderAccounting(first.order.id);

    const invoices = await admin.invoice.findMany({ where: { orderId: first.order.id } });
    expect(invoices).toHaveLength(1);
    const inv = invoices[0]!;
    expect(inv.totalGross).toBeCloseTo(106, 2);
    expect(inv.subtotalNet + inv.vatAmount).toBeCloseTo(106, 2);

    const payouts = await admin.organizerPayout.findMany({ where: { orderId: first.order.id } });
    expect(payouts).toHaveLength(1);
    expect(payouts[0]!.grossAmount).toBeCloseTo(106, 2);
    expect(payouts[0]!.commissionAmount).toBeCloseTo(6, 2);
    expect(payouts[0]!.netAmount).toBeCloseTo(100, 2);

    expect(await admin.paymentReconciliation.count({ where: { orderId: first.order.id } })).toBe(1);
    expect(await admin.revenueRecognition.count({ where: { orderId: first.order.id } })).toBe(1);
  }, 30_000);

  it('yetkisiz personel (başka organizatör) bileti okutamaz, bilet kullanılmaz', async () => {
    const { validateTicketInput } = await import('./ticket-validation');
    const other = await admin.organizer.findUniqueOrThrow({ where: { id: ids.otherOrganizer }, include: { owner: true } });
    const r = await validateTicketInput({
      ticketCode: first.ticket.ticketCode,
      scannerUid: other.owner.firebaseUid,
      scannerUserId: other.ownerId,
      scannerOrganizerId: other.id
    });
    expect(r.status).toBe('INVALID');
    expect((await admin.purchasedTicket.findUniqueOrThrow({ where: { id: first.ticket.id } })).status).toBe('VALID');
  }, 30_000);

  it('yanlış etkinlik kapısı → reddedilir', async () => {
    const r = await scanAsOwner(first.ticket.ticketCode, { gateEventId: ids.otherEvent });
    expect(r.status).toBe('INVALID');
    expect((await admin.purchasedTicket.findUniqueOrThrow({ where: { id: first.ticket.id } })).status).toBe('VALID');
  }, 30_000);

  it('aynı QR iki cihazdan eşzamanlı okutulur → tam olarak bir geçerli giriş; üçüncü okutma USED; giriş geçmişi kaydedilir', async () => {
    const results = await Promise.all([
      scanAsOwner(first.ticket.ticketCode, { device: 'kapı-A' }),
      scanAsOwner(first.ticket.ticketCode, { device: 'kapı-B' })
    ]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual(['USED', 'VALID']);

    const third = await scanAsOwner(first.ticket.ticketCode, { device: 'kapı-C' });
    expect(third.status).toBe('USED');

    const fresh = await admin.purchasedTicket.findUniqueOrThrow({ where: { id: first.ticket.id } });
    expect(fresh.status).toBe('USED');
    expect(fresh.entryCount).toBe(1);
    const logs = await admin.ticketCheckIn.findMany({ where: { ticketId: first.ticket.id } });
    expect(logs.filter((l) => l.result === 'VALID').length).toBeLessThanOrEqual(1);
    expect(logs.filter((l) => l.result === 'USED').length).toBeGreaterThanOrEqual(2);
  }, 30_000);

  it('ayrı sipariş parasız iptal edilir → bilet okutmada CANCELLED/REFUNDED reddi, stok geri gelir', async () => {
    const second = await paidOrder(`${tag}-pay-2`);
    expect((await admin.ticketType.findUniqueOrThrow({ where: { id: ids.ticketType } })).sold).toBe(2);
    const { processOrderRefund } = await import('./order-refund');
    const r = await processOrderRefund({ orderId: second.order.id, cancelOnly: true, reason: 'kabul testi', actorRole: 'admin' });
    expect(r.ok).toBe(true);
    const t = await admin.purchasedTicket.findUniqueOrThrow({ where: { id: second.ticket.id } });
    expect(['CANCELLED', 'REFUNDED']).toContain(t.status);
    expect(t.deletedAt).not.toBeNull();
    // Parasız iptal bileti soft-delete eder: kapıda "bulunamadı" (INVALID) olarak
    // reddedilir — giriş verilmez; iade (REFUNDED) bileti ayrıca aşağıda test edilir.
    const scan = await scanAsOwner(second.ticket.ticketCode);
    expect(scan.status).toBe('INVALID');
    expect((await admin.purchasedTicket.findUniqueOrThrow({ where: { id: second.ticket.id } })).entryCount).toBe(0);
    expect((await admin.ticketType.findUniqueOrThrow({ where: { id: ids.ticketType } })).sold).toBe(1);
  }, 30_000);
  it('iade edilmiş (REFUNDED) bilet okutulursa REFUNDED reddi, giriş verilmez ve kayıt düşülür', async () => {
    const third = await paidOrder(`${tag}-pay-3`);
    await admin.purchasedTicket.update({ where: { id: third.ticket.id }, data: { status: 'REFUNDED' } });
    const scan = await scanAsOwner(third.ticket.ticketCode);
    expect(scan.status).toBe('REFUNDED');
    const fresh = await admin.purchasedTicket.findUniqueOrThrow({ where: { id: third.ticket.id } });
    expect(fresh.entryCount).toBe(0);
    expect(await admin.ticketCheckIn.count({ where: { ticketId: third.ticket.id, result: 'REFUNDED' } })).toBe(1);
  }, 30_000);
});
