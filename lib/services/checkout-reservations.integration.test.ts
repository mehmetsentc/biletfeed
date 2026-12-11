/**
 * Ödeme bekleyen sipariş rezervasyonları (gerçek PostgreSQL, sahte PSP).
 *
 * Varsayılan `npm test`'te ATLANIR. Yalnızca yerel/izole veritabanıyla:
 *   DB_INTEGRATION_URL=... DATABASE_URL=$DB_INTEGRATION_URL npm run test:integration
 *
 * PSP modülü taklit edilir (gerçek istek yok). Ücretli akışın sipariş oluşturma
 * yolunu çalıştırmak için PAID_CHECKOUT_ENABLED yalnızca bu test sürecinde
 * vi.stubEnv ile açılır; uygulama yapılandırması değişmez.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { PaymentProvider, PaymentVerifyResult } from '@/lib/payments/types';

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: () => {}
}));

let sessionSeq = 0;
const createCheckoutSession = vi.fn(async () => ({
  provider: 'iyzico' as const,
  sessionId: `rsv-session-${++sessionSeq}`,
  checkoutUrl: 'https://example.test/pay'
}));
vi.mock('@/lib/payments/provider', () => ({
  getPaymentProvider: () => ({
    name: 'iyzico',
    isConfigured: () => true,
    createCheckoutSession,
    verifyCallback: vi.fn()
  })
}));

const url = process.env.DB_INTEGRATION_URL;
const enabled = Boolean(url) && process.env.DATABASE_URL === url;
const suite = enabled ? describe : describe.skip;

const BILLING = {
  isCorporate: false,
  companyName: undefined,
  taxNumber: undefined,
  taxOffice: undefined,
  billingAddress: 'Test Mah. 1, Kadıköy / İstanbul'
};

suite('ödeme bekleyen sipariş rezervasyonları (gerçek PostgreSQL)', () => {
  let admin: PrismaClient;
  const tag = `rsv${Date.now()}`;
  let ids: { organizer: string; event: string; slug: string; adminUser: string };
  let seq = 0;

  beforeAll(async () => {
    if (/neon\.tech|biletfeed\.com/i.test(url!)) throw new Error('Yalnızca yerel veritabanı');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    admin = new PrismaClient({ datasourceUrl: url });
    const user = await admin.user.create({
      data: { firebaseUid: `${tag}-uid`, email: `${tag}@example.test`, displayName: 'RSV' }
    });
    const organizer = await admin.organizer.create({
      data: {
        slug: `${tag}-org`,
        name: 'RSV Org',
        description: 'x',
        ownerId: user.id,
        status: 'approved',
        verified: true,
        billingProfiles: {
          create: {
            iban: 'TR330006100519786457841326',
            companyLegalName: 'RSV Test Ltd.',
            taxOffice: 'Kadıköy',
            taxNumber: '1234567890',
            invoiceAddress: 'Test Mah. 1, Kadıköy / İstanbul'
          }
        }
      }
    });
    const city = await admin.city.create({ data: { slug: `${tag}-city`, name: 'RSV City' } });
    const category = await admin.category.create({ data: { slug: `${tag}-cat`, name: 'RSV Cat' } });
    const start = new Date(Date.now() + 7 * 864e5);
    const event = await admin.event.create({
      data: {
        slug: `${tag}-event`, title: 'RSV Event', description: 'x',
        organizerId: organizer.id, cityId: city.id, categoryId: category.id,
        coverImage: 'https://example.test/c.jpg', startDate: start,
        endDate: new Date(start.getTime() + 3 * 36e5), status: 'published'
      }
    });
    ids = { organizer: organizer.id, event: event.id, slug: event.slug, adminUser: user.id };
  });

  afterEach(async () => {
    const { __setReconciliationProviderResolverForTests } = await import('@/lib/payments/reconciliation');
    __setReconciliationProviderResolverForTests(null);
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await admin?.$disconnect();
  });

  function enablePaidCheckout() {
    vi.stubEnv('PAYMENT_PROVIDER', 'iyzico');
    vi.stubEnv('PAID_CHECKOUT_ENABLED', 'true');
    // Sağlayıcı koruması (R13): production dışında yalnız sandbox (sahte değerler).
    vi.stubEnv('IYZICO_BASE_URL', 'https://sandbox-api.iyzipay.com');
    vi.stubEnv('IYZICO_API_KEY', 'sandbox-test-key');
    vi.stubEnv('IYZICO_SECRET_KEY', 'sandbox-test-secret');
    // Bu dosya stok/kupon rezervasyonunu ölçer (kupon pilotta kapalı): pilot kapalı.
    vi.stubEnv('PAID_PILOT_MODE', 'off');
  }

  async function ticketType(capacity: number, price = 100) {
    return admin.ticketType.create({
      data: {
        eventId: ids.event, name: `Genel ${++seq}`, price, quantity: capacity, capacity,
        saleStartDate: new Date(Date.now() - 864e5), saleEndDate: new Date(Date.now() + 6 * 864e5)
      }
    });
  }

  async function checkout(ticketTypeId: string, opts: { quantity?: number; couponCode?: string; email?: string } = {}) {
    const { createCheckout } = await import('./orders');
    const n = ++seq;
    return createCheckout({
      eventSlug: ids.slug,
      quantity: opts.quantity ?? 1,
      ticketTypeId,
      attendeeName: `Alıcı ${n}`,
      attendeeEmail: opts.email ?? `${tag}-buyer${n}@example.test`,
      attendeePhone: '5550000000',
      billing: BILLING,
      ...(opts.couponCode ? { couponCode: opts.couponCode } : {})
    });
  }

  async function counters(ticketTypeId: string) {
    const tt = await admin.ticketType.findUniqueOrThrow({ where: { id: ticketTypeId } });
    return { sold: tt.sold, held: tt.held, capacity: tt.capacity };
  }

  async function pay(orderId: string, paymentId: string) {
    const { handleVerifiedPayment } = await import('@/lib/payments/captures');
    const order = await admin.order.findUniqueOrThrow({ where: { id: orderId } });
    return handleVerifiedPayment({
      provider: 'iyzico',
      verified: { orderId, providerPaymentId: paymentId, amount: order.total, currency: 'TRY' }
    });
  }

  async function expire(orderId: string, msAgo = 60e3) {
    await admin.order.update({ where: { id: orderId }, data: { expiresAt: new Date(Date.now() - msAgo) } });
  }

  function expectInvariant(c: { sold: number; held: number; capacity: number }) {
    expect(c.held).toBeGreaterThanOrEqual(0);
    expect(c.sold).toBeGreaterThanOrEqual(0);
    expect(c.sold + c.held).toBeLessThanOrEqual(c.capacity);
  }

  // ── Stok rezervasyonu ────────────────────────────────────────────

  it('son bilet için 10 eşzamanlı ödeme başlatma: tam olarak bir rezervasyon', async () => {
    enablePaidCheckout();
    const tt = await ticketType(1);
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => checkout(tt.id)));
    const ok = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(9);
    for (const f of failed) expect(String(f.reason?.message)).toMatch(/yeterli bilet kalmadı|müsait değil/);
    const c = await counters(tt.id);
    expect(c).toMatchObject({ sold: 0, held: 1 });
    expectInvariant(c);
    expect(await admin.ticketHold.count({ where: { ticketTypeId: tt.id, status: 'held' } })).toBe(1);
    // Başarısız denemeler sipariş bırakmaz
    expect(await admin.order.count({ where: { items: { some: { ticketTypeId: tt.id } } } })).toBe(1);
  }, 60_000);

  it('ödeme: rezervasyon tam bir kez satışa döner (yinelenen callback’ler)', async () => {
    enablePaidCheckout();
    const tt = await ticketType(3);
    const res = await checkout(tt.id, { quantity: 2 });
    expect(await counters(tt.id)).toMatchObject({ sold: 0, held: 2 });
    const rs = await Promise.all(Array.from({ length: 4 }, () => pay(res.orderId, `${tag}-dup-${res.orderId}`)));
    expect(rs.every((r) => r.outcome === 'fulfilled')).toBe(true);
    const c = await counters(tt.id);
    expect(c).toMatchObject({ sold: 2, held: 0 });
    expectInvariant(c);
    const hold = await admin.ticketHold.findFirstOrThrow({ where: { orderId: res.orderId } });
    expect(hold.status).toBe('confirmed');
    expect(hold.confirmedAt).not.toBeNull();
    expect(await admin.purchasedTicket.count({ where: { orderId: res.orderId } })).toBe(2);
  }, 30_000);

  it('süre dolumu / başarısız ödeme: rezervasyon tam bir kez bırakılır', async () => {
    enablePaidCheckout();
    const { failPendingOrder, expireStalePendingOrders, releaseOrderReservations } = await import('./orders');
    const tt = await ticketType(2);
    const res = await checkout(tt.id, { quantity: 2 });
    await expire(res.orderId);
    await Promise.all([
      failPendingOrder({ orderId: res.orderId, provider: 'iyzico' }),
      failPendingOrder({ orderId: res.orderId, provider: 'iyzico' }),
      expireStalePendingOrders({ shouldCancel: async () => true })
    ]);
    await releaseOrderReservations({ orderId: res.orderId, reason: 'test' });
    const c = await counters(tt.id);
    expect(c).toMatchObject({ sold: 0, held: 0 });
    expectInvariant(c);
    const hold = await admin.ticketHold.findFirstOrThrow({ where: { orderId: res.orderId } });
    expect(hold).toMatchObject({ status: 'released', releaseReason: 'order_cancelled' });
    expect((await admin.order.findUniqueOrThrow({ where: { id: res.orderId } })).status).toBe('cancelled');
    // Bırakılan yer yeniden satılabilir
    const again = await checkout(tt.id, { quantity: 2 });
    expect(again.status).toBe('pending');
    expect(await counters(tt.id)).toMatchObject({ sold: 0, held: 2 });
  }, 30_000);

  it('süresi dolmuş rezervasyona geç ödeme: yer varsa yeniden ayrılıp biletlenir', async () => {
    enablePaidCheckout();
    const { failPendingOrder } = await import('./orders');
    const tt = await ticketType(2);
    const res = await checkout(tt.id);
    await failPendingOrder({ orderId: res.orderId, provider: 'iyzico' });
    expect(await counters(tt.id)).toMatchObject({ sold: 0, held: 0 });
    const r = await pay(res.orderId, `${tag}-late-ok`);
    expect(r.outcome).toBe('fulfilled');
    const c = await counters(tt.id);
    expect(c).toMatchObject({ sold: 1, held: 0 });
    expectInvariant(c);
    expect((await admin.order.findUniqueOrThrow({ where: { id: res.orderId } })).status).toBe('paid');
  }, 30_000);

  it('süresi dolmuş rezervasyona geç ödeme: yer başkasına geçtiyse refund_required (kayıtlı), stok aşılmaz', async () => {
    enablePaidCheckout();
    const { failPendingOrder } = await import('./orders');
    const tt = await ticketType(1);
    const a = await checkout(tt.id);
    await failPendingOrder({ orderId: a.orderId, provider: 'iyzico' });
    const b = await checkout(tt.id);
    expect(await counters(tt.id)).toMatchObject({ sold: 0, held: 1 });
    const late = await pay(a.orderId, `${tag}-late-x`);
    expect(late).toMatchObject({ outcome: 'refund_required', reason: 'insufficient_stock' });
    const cap = await admin.paymentCapture.findFirstOrThrow({ where: { providerPaymentId: `${tag}-late-x` } });
    expect(cap).toMatchObject({ orderId: a.orderId, status: 'refund_required' });
    expect(await admin.purchasedTicket.count({ where: { orderId: a.orderId } })).toBe(0);
    // B'nin rezervasyonu etkilenmedi; B ödeyince satılır
    expect(await counters(tt.id)).toMatchObject({ sold: 0, held: 1 });
    expect((await pay(b.orderId, `${tag}-b-ok`)).outcome).toBe('fulfilled');
    const c = await counters(tt.id);
    expect(c).toMatchObject({ sold: 1, held: 0 });
    expectInvariant(c);
  }, 30_000);

  it('bilet üretemeyen tahsilat (iptal edilmiş etkinlik): refund_required ve rezervasyon bırakılır', async () => {
    enablePaidCheckout();
    const ev = await admin.event.findUniqueOrThrow({ where: { id: ids.event } });
    const start = new Date(Date.now() + 8 * 864e5);
    const other = await admin.event.create({
      data: {
        slug: `${tag}-cxl-${++seq}`, title: 'RSV İptal', description: 'x',
        organizerId: ids.organizer, cityId: ev.cityId, categoryId: ev.categoryId,
        coverImage: 'https://example.test/c.jpg', startDate: start,
        endDate: new Date(start.getTime() + 36e5), status: 'published'
      }
    });
    const tt = await admin.ticketType.create({
      data: {
        eventId: other.id, name: 'Genel', price: 100, quantity: 5, capacity: 5,
        saleStartDate: new Date(Date.now() - 864e5), saleEndDate: start
      }
    });
    const { createCheckout } = await import('./orders');
    const res = await createCheckout({
      eventSlug: other.slug, quantity: 1, ticketTypeId: tt.id,
      attendeeName: 'İptal', attendeeEmail: `${tag}-cxl@example.test`, attendeePhone: '5550000000', billing: BILLING
    });
    expect(await counters(tt.id)).toMatchObject({ held: 1 });
    await admin.event.update({ where: { id: other.id }, data: { status: 'cancelled' } });
    const r = await pay(res.orderId, `${tag}-cxl-pay`);
    expect(r).toMatchObject({ outcome: 'refund_required', reason: 'event_cancelled' });
    expect(await counters(tt.id)).toMatchObject({ sold: 0, held: 0 });
    expect(await admin.purchasedTicket.count({ where: { orderId: res.orderId, status: 'VALID' } })).toBe(0);
  }, 30_000);

  it('belirsiz PSP durumu rezervasyonu korur; admin kapatınca tam bir kez bırakılır', async () => {
    enablePaidCheckout();
    const { __setReconciliationProviderResolverForTests, runPaymentReconciliation } = await import('@/lib/payments/reconciliation');
    const { resolveCaptureManually } = await import('./admin-finance');
    const tt = await ticketType(1);
    const res = await checkout(tt.id);
    await expire(res.orderId);
    const provider: PaymentProvider = {
      name: 'iyzico',
      isConfigured: () => true,
      createCheckoutSession: async () => { throw new Error('not used'); },
      verifyCallback: async () => { throw new Error('not used'); },
      retrieveCheckoutStatus: async (o): Promise<PaymentVerifyResult | null> =>
        o.id === res.orderId ? null : { valid: true, orderId: o.id, providerPaymentId: '', status: 'failed' }
    };
    __setReconciliationProviderResolverForTests(() => provider);
    await runPaymentReconciliation();
    expect((await admin.order.findUniqueOrThrow({ where: { id: res.orderId } })).status).toBe('pending');
    expect(await counters(tt.id)).toMatchObject({ held: 1 });
    // 48 saat sonra: manual_review işareti, rezervasyon hâlâ bağlı
    await expire(res.orderId, 49 * 3600e3);
    const report = await runPaymentReconciliation();
    expect(report.unknownEscalated).toBeGreaterThanOrEqual(1);
    expect(await counters(tt.id)).toMatchObject({ held: 1 });
    const marker = await admin.paymentCapture.findFirstOrThrow({ where: { orderId: res.orderId } });
    expect(marker.status).toBe('manual_review');
    await resolveCaptureManually({ captureId: marker.id, note: 'PSP panelinde ödeme yok', actorId: ids.adminUser });
    expect(await counters(tt.id)).toMatchObject({ sold: 0, held: 0 });
    expect((await admin.ticketHold.findFirstOrThrow({ where: { orderId: res.orderId } })).status).toBe('released');
  }, 30_000);

  it('ücretsiz sipariş ve organizatör işlemleri bekleyen rezervasyonu aşamaz', async () => {
    enablePaidCheckout();
    const { fulfillFreeOrder } = await import('./orders');
    const tt = await ticketType(1);
    await checkout(tt.id);
    await expect(
      fulfillFreeOrder({
        userId: ids.adminUser, eventId: ids.event, organizerId: ids.organizer,
        lines: [{ ticketTypeId: tt.id, name: tt.name, unitPrice: 0, quantity: 1 }],
        attendeeName: 'X', attendeeEmail: `${tag}-free@example.test`, attendeePhone: '5550000000'
      })
    ).rejects.toThrow(/yeterli bilet/);
    const c = await counters(tt.id);
    expect(c).toMatchObject({ sold: 0, held: 1 });
    expectInvariant(c);
  }, 30_000);

  // ── Kupon kullanım limiti (R10) ──────────────────────────────────

  async function coupon(maxUses: number | null, usedCount = 0, value = 10) {
    return admin.coupon.create({
      data: {
        code: `${tag}K${++seq}`.toUpperCase(), organizerId: ids.organizer, eventId: ids.event,
        type: 'percent', value, maxUses, usedCount,
        validFrom: new Date(Date.now() - 864e5), validUntil: new Date(Date.now() + 864e5)
      }
    });
  }

  async function used(couponId: string) {
    return (await admin.coupon.findUniqueOrThrow({ where: { id: couponId } })).usedCount;
  }

  it('kupon: 1 kullanım kala 10 paralel ödeme başlatma → tam olarak biri başarılı', async () => {
    enablePaidCheckout();
    const tt = await ticketType(50);
    const k = await coupon(5, 4);
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => checkout(tt.id, { couponCode: k.code })));
    const ok = results.filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof checkout>>> => r.status === 'fulfilled');
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(9);
    for (const f of failed) expect(String(f.reason?.message)).toMatch(/Kupon kullanım limitine ulaşıldı/);
    expect(await used(k.id)).toBe(5);
    expect(await admin.couponRedemption.count({ where: { couponId: k.id } })).toBe(1);
    // Kupon reddedilen denemeler sipariş ve stok rezervasyonu bırakmaz
    expect(await counters(tt.id)).toMatchObject({ held: 1, sold: 0 });
    const order = await admin.order.findUniqueOrThrow({ where: { id: ok[0]!.value.orderId } });
    expect(order.discount).toBeGreaterThan(0);
  }, 60_000);

  it('kupon: yinelenen callback sayacı değiştirmez; kullanım tam bir kez kesinleşir', async () => {
    enablePaidCheckout();
    const tt = await ticketType(10);
    const k = await coupon(3, 0);
    const res = await checkout(tt.id, { couponCode: k.code });
    expect(await used(k.id)).toBe(1);
    const rs = await Promise.all(Array.from({ length: 4 }, () => pay(res.orderId, `${tag}-kdup-${res.orderId}`)));
    expect(rs.every((r) => r.outcome === 'fulfilled')).toBe(true);
    expect(await used(k.id)).toBe(1);
    const red = await admin.couponRedemption.findUniqueOrThrow({ where: { orderId: res.orderId } });
    expect(red.status).toBe('confirmed');
    // Tekrar gelen tekil callback de değiştirmez
    expect((await pay(res.orderId, `${tag}-kdup-${res.orderId}`)).outcome).toBe('fulfilled');
    expect(await used(k.id)).toBe(1);
  }, 30_000);

  it('kupon: süresi dolan sipariş kullanımı tam bir kez bırakır', async () => {
    enablePaidCheckout();
    const { failPendingOrder, expireStalePendingOrders, releaseOrderReservations } = await import('./orders');
    const tt = await ticketType(10);
    const k = await coupon(1, 0);
    const res = await checkout(tt.id, { couponCode: k.code });
    expect(await used(k.id)).toBe(1);
    await expect(checkout(tt.id, { couponCode: k.code })).rejects.toThrow(/limit/);
    await expire(res.orderId);
    await Promise.all([
      failPendingOrder({ orderId: res.orderId, provider: 'iyzico' }),
      failPendingOrder({ orderId: res.orderId, provider: 'iyzico' }),
      expireStalePendingOrders({ shouldCancel: async () => true })
    ]);
    await releaseOrderReservations({ orderId: res.orderId, reason: 'test' });
    expect(await used(k.id)).toBe(0);
    expect((await admin.couponRedemption.findUniqueOrThrow({ where: { orderId: res.orderId } })).status).toBe('released');
    // Bırakılan kullanım yeniden alınabilir
    const again = await checkout(tt.id, { couponCode: k.code });
    expect(again.status).toBe('pending');
    expect(await used(k.id)).toBe(1);
  }, 30_000);

  it('kupon: bırakılmış kullanıma geç ödeme yeniden alır; limit dolmuşsa sayılır ve işaretlenir', async () => {
    enablePaidCheckout();
    const { failPendingOrder } = await import('./orders');
    const tt = await ticketType(10);
    const k = await coupon(1, 0);
    // (a) yer var: yeniden alınır
    const a = await checkout(tt.id, { couponCode: k.code });
    await failPendingOrder({ orderId: a.orderId, provider: 'iyzico' });
    expect(await used(k.id)).toBe(0);
    expect((await pay(a.orderId, `${tag}-klate-a`)).outcome).toBe('fulfilled');
    expect(await used(k.id)).toBe(1);
    expect(await admin.couponRedemption.findUniqueOrThrow({ where: { orderId: a.orderId } })).toMatchObject({
      status: 'confirmed', overLimit: false
    });
    // (b) limit dolmuş: indirimli fiyat zaten tahsil edildi → biletlenir, kullanım sayılır, işaretlenir
    const k2 = await coupon(1, 0);
    const b = await checkout(tt.id, { couponCode: k2.code });
    await failPendingOrder({ orderId: b.orderId, provider: 'iyzico' });
    await checkout(tt.id, { couponCode: k2.code });
    expect(await used(k2.id)).toBe(1);
    const late = await pay(b.orderId, `${tag}-klate-b`);
    expect(late.outcome).toBe('fulfilled');
    expect(await used(k2.id)).toBe(2);
    expect(await admin.couponRedemption.findUniqueOrThrow({ where: { orderId: b.orderId } })).toMatchObject({
      status: 'confirmed', overLimit: true
    });
    const cap = await admin.paymentCapture.findFirstOrThrow({ where: { providerPaymentId: `${tag}-klate-b` } });
    expect((cap.metadata as { flags?: string[] }).flags).toContain('coupon_over_limit');
  }, 30_000);

  it('kupon: %100 indirimli (ücretsiz) siparişte limit aynı işlemde uygulanır', async () => {
    enablePaidCheckout();
    const tt = await ticketType(10);
    const k = await coupon(1, 0, 100);
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => checkout(tt.id, { couponCode: k.code })));
    const ok = results.filter((r) => r.status === 'fulfilled');
    expect(ok).toHaveLength(1);
    expect((ok[0] as PromiseFulfilledResult<{ status: string }>).value.status).toBe('paid');
    expect(await used(k.id)).toBe(1);
    expect(await admin.couponRedemption.count({ where: { couponId: k.id, status: 'confirmed' } })).toBe(1);
    expect(await counters(tt.id)).toMatchObject({ sold: 1, held: 0 });
  }, 30_000);

  // ── R12: PSP oturumu olmayan bekleyen sipariş ────────────────────

  it('R12: oturumsuz bekleyen siparişe otomatik yeni PSP oturumu açılmaz; süre dolunca iptal, rezervasyon bırakılır', async () => {
    enablePaidCheckout();
    const { __setReconciliationProviderResolverForTests, runPaymentReconciliation } = await import('@/lib/payments/reconciliation');
    const { resolveIyzicoPaymentPageAccess } = await import('./payment-page');
    const { createPaymentAccessToken } = await import('@/lib/payments/payment-access-token');
    const tt = await ticketType(5);
    const k = await coupon(2, 0);
    const email = `${tag}-r12@example.test`;
    // iyzico initialize hata verir (otomatik yeniden denenmez) → sipariş oturumsuz kalır
    createCheckoutSession.mockImplementationOnce(async () => { throw new Error('ETIMEDOUT'); });
    await expect(checkout(tt.id, { email, couponCode: k.code })).rejects.toThrow('ETIMEDOUT');
    const orphan = await admin.order.findFirstOrThrow({
      where: { attendeeEmail: email, items: { some: { ticketTypeId: tt.id } } }
    });
    expect(orphan).toMatchObject({ status: 'pending', paymentSessionId: null });
    expect(await counters(tt.id)).toMatchObject({ held: 1 });
    expect(await used(k.id)).toBe(1);

    // Ödeme sayfası oturumsuz siparişi açmaz (yeni oturum üretmez)
    const callsBefore = createCheckoutSession.mock.calls.length;
    const page = await resolveIyzicoPaymentPageAccess({
      orderId: orphan.id,
      accessToken: createPaymentAccessToken(orphan.id)
    });
    expect(page.type).toBe('denied');

    // Aynı alıcının yeni denemesi oturumsuz siparişi yeniden KULLANMAZ: yeni sipariş + kendi oturumu
    const again = await checkout(tt.id, { email, couponCode: k.code });
    expect(again.orderId).not.toBe(orphan.id);
    expect(createCheckoutSession.mock.calls.length).toBe(callsBefore + 1);
    const initInput = createCheckoutSession.mock.calls.at(-1) as unknown as [{ orderId: string }];
    expect(initInput[0].orderId).toBe(again.orderId);
    expect((await admin.order.findUniqueOrThrow({ where: { id: orphan.id } })).paymentSessionId).toBeNull();

    // Mutabakat: sorgulanacak oturum yok → PSP sorgulanmaz, oturum açılmaz, sipariş iptal
    const retrieved: string[] = [];
    const provider: PaymentProvider = {
      name: 'iyzico',
      isConfigured: () => true,
      createCheckoutSession: async () => { throw new Error('mutabakat oturum açmamalı'); },
      verifyCallback: async () => { throw new Error('not used'); },
      retrieveCheckoutStatus: async (o) => {
        retrieved.push(o.id);
        return { valid: true, orderId: o.id, providerPaymentId: '', status: 'failed' };
      }
    };
    __setReconciliationProviderResolverForTests(() => provider);
    await expire(orphan.id);
    await runPaymentReconciliation();
    expect(retrieved).not.toContain(orphan.id);
    expect(createCheckoutSession.mock.calls.length).toBe(callsBefore + 1);
    const after = await admin.order.findUniqueOrThrow({ where: { id: orphan.id } });
    expect(after).toMatchObject({ status: 'cancelled', paymentSessionId: null });
    expect((await admin.ticketHold.findFirstOrThrow({ where: { orderId: orphan.id } })).status).toBe('released');
    expect((await admin.couponRedemption.findUniqueOrThrow({ where: { orderId: orphan.id } })).status).toBe('released');
    // Yalnızca yeni siparişin rezervasyonu kaldı
    expect(await counters(tt.id)).toMatchObject({ held: 1 });
    expect(await used(k.id)).toBe(1);
  }, 30_000);
});
