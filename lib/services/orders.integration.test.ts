/**
 * Ödeme tamamlama regresyon testi (gerçek PostgreSQL).
 *
 * Varsayılan `npm test`'te ATLANIR. Yalnızca yerel/izole veritabanıyla:
 *
 *   DB_INTEGRATION_URL=postgresql://postgres@localhost:55432/biletfeed_test \
 *   DATABASE_URL=$DB_INTEGRATION_URL npm run test:integration
 *
 * (Dosyalar sıralı çalışmalı: testler bağlantıları zorla keser.)
 *
 * Amaç: bağlantı politikası (sorgu uzantısı + pgbouncer modu) altında
 * eşzamanlı ödeme callback'lerinin çift bilet / çift ödeme üretmediğini ve
 * bağlantı kopmasında ödeme yazmasının yeniden denenmediğini doğrulamak.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';

// Sipariş sonrası e-posta/muhasebe `after()` ile planlanır; test istek
// kapsamı dışında çalıştığı için yan işler atlanır (konu: bilet/ödeme tutarlılığı).
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: () => {}
}));

const url = process.env.DB_INTEGRATION_URL;
const enabled = Boolean(url) && process.env.DATABASE_URL === url;
const suite = enabled ? describe : describe.skip;

suite('fulfillPaidOrder (gerçek PostgreSQL)', () => {
  let admin: PrismaClient;
  const tag = `it${Date.now()}`;
  let ids: { user: string; organizer: string; event: string; ticketType: string };

  beforeAll(async () => {
    if (/neon\.tech|biletfeed\.com/i.test(url!)) throw new Error('Yalnızca yerel veritabanı');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    admin = new PrismaClient({ datasourceUrl: url });
    const user = await admin.user.create({
      data: { firebaseUid: `${tag}-uid`, email: `${tag}@example.test`, displayName: 'IT' }
    });
    const organizer = await admin.organizer.create({
      data: { slug: `${tag}-org`, name: 'IT Org', description: 'x', ownerId: user.id }
    });
    const city = await admin.city.create({ data: { slug: `${tag}-city`, name: 'IT City' } });
    const category = await admin.category.create({ data: { slug: `${tag}-cat`, name: 'IT Cat' } });
    const start = new Date(Date.now() + 7 * 864e5);
    const event = await admin.event.create({
      data: {
        slug: `${tag}-event`,
        title: 'IT Event',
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
    const ticketType = await admin.ticketType.create({
      data: {
        eventId: event.id,
        name: 'Genel',
        price: 100,
        quantity: 100,
        capacity: 100,
        saleStartDate: new Date(Date.now() - 864e5),
        saleEndDate: start
      }
    });
    ids = { user: user.id, organizer: organizer.id, event: event.id, ticketType: ticketType.id };
  });

  afterAll(async () => {
    await admin?.$disconnect();
  });

  async function createPendingOrder(quantity: number, userId = ids.user) {
    return admin.order.create({
      data: {
        userId,
        eventId: ids.event,
        organizerId: ids.organizer,
        subtotal: 100 * quantity,
        total: 100 * quantity,
        paymentProvider: 'iyzico',
        status: 'pending',
        items: { create: { ticketTypeId: ids.ticketType, quantity, unitPrice: 100 } }
      }
    });
  }

  it('aynı siparişe 6 eşzamanlı callback → tam olarak 1 set bilet', async () => {
    const { fulfillPaidOrder } = await import('./orders');
    const order = await createPendingOrder(2);

    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () =>
        fulfillPaidOrder({ orderId: order.id, provider: 'iyzico', providerPaymentId: `${tag}-pay-1` })
      )
    );
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const reasons = results
      .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
      .map((r) => String((r.reason as Error)?.message ?? r.reason).slice(-200));
    expect(reasons).toEqual([]);
    expect(fulfilled.length).toBe(6);
    const fresh = fulfilled.filter(
      (r) => r.status === 'fulfilled' && !r.value.alreadyFulfilled
    );
    expect(fresh).toHaveLength(1);

    const tickets = await admin.purchasedTicket.count({ where: { orderId: order.id } });
    expect(tickets).toBe(2);
    const saved = await admin.order.findUnique({ where: { id: order.id } });
    expect(saved?.status).toBe('paid');
    expect(saved?.paymentId).toBe(`${tag}-pay-1`);
  }, 30_000);

  it('aynı ödeme kimliğiyle tekrar callback yeni bilet üretmez', async () => {
    const { fulfillPaidOrder } = await import('./orders');
    const order = await createPendingOrder(1);
    const first = await fulfillPaidOrder({ orderId: order.id, provider: 'iyzico', providerPaymentId: `${tag}-pay-2` });
    const second = await fulfillPaidOrder({ orderId: order.id, provider: 'iyzico', providerPaymentId: `${tag}-pay-2` });
    expect(first.alreadyFulfilled).toBe(false);
    expect(second.alreadyFulfilled).toBe(true);
    expect(await admin.purchasedTicket.count({ where: { orderId: order.id } })).toBe(1);
  }, 30_000);

  it('bağlantı kopması sonrası callback yeniden denenince tek set bilet oluşur', async () => {
    const { fulfillPaidOrder } = await import('./orders');
    const { prisma } = await import('@/lib/db/prisma');
    const order = await createPendingOrder(3);

    await prisma.order.count(); // uygulama havuzunu ısıt
    await admin.$executeRawUnsafe(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
       WHERE datname = current_database() AND pid <> pg_backend_pid()`
    );
    await new Promise((r) => setTimeout(r, 200));
    // admin bağlantısı da kesildi; yeniden bağlanır
    await admin.$disconnect();

    let firstError: unknown = null;
    try {
      await fulfillPaidOrder({ orderId: order.id, provider: 'iyzico', providerPaymentId: `${tag}-pay-3` });
    } catch (error) {
      firstError = error; // kabul edilebilir: PSP callback'i tekrar gönderir
    }
    // PSP'nin tekrar callback'i (ya da ilk deneme zaten başarılıysa idempotent dönüş)
    const retry = await fulfillPaidOrder({ orderId: order.id, provider: 'iyzico', providerPaymentId: `${tag}-pay-3` });

    expect(retry.ticketCount).toBe(3);
    expect(await admin.purchasedTicket.count({ where: { orderId: order.id } })).toBe(3);
    if (firstError) expect(retry.alreadyFulfilled).toBe(false);
  }, 30_000);
  it('başarısız ödeme callback’i: sipariş iptal, bilet yok, işlem failed', async () => {
    const { failPendingOrder } = await import('./orders');
    const order = await createPendingOrder(1);
    await failPendingOrder({ orderId: order.id, provider: 'iyzico', providerPaymentId: `${tag}-fail-1` });
    const saved = await admin.order.findUnique({ where: { id: order.id } });
    expect(saved?.status).toBe('cancelled');
    expect(await admin.purchasedTicket.count({ where: { orderId: order.id } })).toBe(0);
    // Tekrar fail callback'i idempotent
    await failPendingOrder({ orderId: order.id, provider: 'iyzico', providerPaymentId: `${tag}-fail-1` });
    expect((await admin.order.findUnique({ where: { id: order.id } }))?.status).toBe('cancelled');
  }, 30_000);

  it('PSP tahsil ettiyse iptal edilmiş (biletsiz) sipariş ödeme callback’iyle tamamlanır', async () => {
    const { failPendingOrder, fulfillPaidOrder } = await import('./orders');
    // Ayrı kullanıcı: aynı etkinlikte başka ödenmiş siparişi olan kullanıcıda
    // fonksiyon bilinçli olarak o siparişe yönlendirir (bkz. sonraki BELGELEME testi).
    const late = await admin.user.create({
      data: { firebaseUid: `${tag}-late-uid`, email: `${tag}-late@example.test`, displayName: 'IT2' }
    });
    const order = await createPendingOrder(1, late.id);
    await failPendingOrder({ orderId: order.id, provider: 'iyzico' });
    const r = await fulfillPaidOrder({ orderId: order.id, provider: 'iyzico', providerPaymentId: `${tag}-late-1` });
    expect(r.alreadyFulfilled).toBe(false);
    expect(await admin.purchasedTicket.count({ where: { orderId: order.id } })).toBe(1);
    expect((await admin.order.findUnique({ where: { id: order.id } }))?.status).toBe('paid');
  }, 30_000);

  it('gecikmiş fail callback’i, aynı anda ödenen siparişi iptal etmez', async () => {
    const { failPendingOrder } = await import('./orders');
    const order = await createPendingOrder(1);
    // Ödeme işlemi satırı kilitlemiş ve 'paid' yazmış ama henüz commit etmemiş.
    let releaseLock!: () => void;
    const held = new Promise<void>((r) => (releaseLock = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const payTx = admin.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${order.id}::uuid FOR UPDATE`;
      await tx.order.update({ where: { id: order.id }, data: { status: 'paid', paymentId: `${tag}-race-1` } });
      locked();
      await held;
    }, { timeout: 20_000 });
    await isLocked;
    const fail = failPendingOrder({ orderId: order.id, provider: 'iyzico', providerPaymentId: `${tag}-race-fail` });
    await new Promise((r) => setTimeout(r, 300)); // fail işlemi kilidi beklesin
    releaseLock();
    await payTx;
    await fail;
    expect((await admin.order.findUnique({ where: { id: order.id } }))?.status).toBe('paid');
  }, 30_000);

  it('işlem sırasında bağlantı koparsa yarım bilet kalmaz; PSP tekrarında tek set oluşur', async () => {
    const { fulfillPaidOrder } = await import('./orders');
    const order = await createPendingOrder(2);
    // Satırı kilitle: fulfill FOR UPDATE'te bekler, o sırada backend'i öldür.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const lockTx = admin.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${order.id}::uuid FOR UPDATE`;
      locked();
      await held;
    }, { timeout: 20_000 });
    await isLocked;
    const pending = fulfillPaidOrder({ orderId: order.id, provider: 'iyzico', providerPaymentId: `${tag}-kill-1` })
      .then(() => 'ok', (e: { code?: string; message?: string }) => e.code ?? 'ERR');
    await new Promise((r) => setTimeout(r, 300));
    const killed = await admin.$queryRaw<{ n: bigint }[]>`
      SELECT count(pg_terminate_backend(pid)) AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`;
    expect(Number(killed[0].n)).toBeGreaterThanOrEqual(1);
    expect(await pending).not.toBe('ok');
    release();
    await lockTx;
    expect(await admin.purchasedTicket.count({ where: { orderId: order.id } })).toBe(0);
    expect((await admin.order.findUnique({ where: { id: order.id } }))?.status).toBe('pending');
    const retry = await fulfillPaidOrder({ orderId: order.id, provider: 'iyzico', providerPaymentId: `${tag}-kill-1` });
    expect(retry.alreadyFulfilled).toBe(false);
    expect(await admin.purchasedTicket.count({ where: { orderId: order.id } })).toBe(2);
  }, 30_000);

  it('GÖREV 02: iptal edilmiş siparişe geç tahsilat, kullanıcının başka ödenmiş siparişi olsa da biletlenir ve işaretlenir', async () => {
    const { failPendingOrder, fulfillPaidOrder } = await import('./orders');
    const order = await createPendingOrder(1); // ids.user'ın zaten ödenmiş siparişleri var
    await failPendingOrder({ orderId: order.id, provider: 'iyzico' });
    const r = await fulfillPaidOrder({ orderId: order.id, provider: 'iyzico', providerPaymentId: `${tag}-dup-1` });
    expect(r.alreadyFulfilled).toBe(false);
    expect(r.orderId).toBe(order.id);
    expect(r.possibleDuplicate).toBe(true);
    expect(await admin.purchasedTicket.count({ where: { orderId: order.id } })).toBe(1);
    expect((await admin.order.findUnique({ where: { id: order.id } }))?.status).toBe('paid');
  }, 30_000);

  it('BELGELEME: eski veride paid ama biletsiz sipariş callback’te alreadyFulfilled + 0 bilet döner (tespit: salt okunur denetim sorgusu, GÖREV 03)', async () => {
    const { fulfillPaidOrder } = await import('./orders');
    const order = await createPendingOrder(1);
    await admin.order.update({ where: { id: order.id }, data: { status: 'paid', paymentId: `${tag}-orphan-1` } });
    const r = await fulfillPaidOrder({ orderId: order.id, provider: 'iyzico', providerPaymentId: `${tag}-orphan-1` });
    expect(r).toMatchObject({ alreadyFulfilled: true, ticketCount: 0 });
    expect(await admin.purchasedTicket.count({ where: { orderId: order.id } })).toBe(0);
  }, 30_000);
  it('iç mutabakat kaydı PSP kesintisini tahmini olarak işaretler (sağlayıcı doğrulaması yok)', async () => {
    const { reconcilePayment } = await import('@/lib/accounting/reconciliation');
    const order = await createPendingOrder(1);
    const row = await reconcilePayment({
      orderId: order.id,
      provider: 'iyzico',
      providerRef: `${tag}-pay-fee`,
      expectedAmount: 106
    });
    expect(row.feeAmount).toBeCloseTo(3.06, 2);
    expect(row.metadata).toMatchObject({
      feeSource: 'estimated',
      estimatedFeeRate: 0.0289,
      providerVerified: false
    });
  }, 30_000);
});
