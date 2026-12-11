/**
 * Ücretli satış kilidi (gerçek PostgreSQL).
 *
 * Varsayılan `npm test`'te ATLANIR. Yalnızca yerel/izole veritabanıyla:
 *   DB_INTEGRATION_URL=... DATABASE_URL=$DB_INTEGRATION_URL npm run test:integration
 *
 * Kilit kapalıyken (PAID_CHECKOUT_ENABLED tanımsız, sağlayıcı iyzico) ücretli
 * tekli ve sepet ödemesi; sipariş, işlem, koltuk tutma veya fatura profili
 * YAZILMADAN reddedilir ve sağlayıcıya istek gitmez. Ücretsiz etkinlik
 * etkilenmez. Kilit açıkken akış kilit noktasından geçer.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: () => {}
}));

// Sağlayıcıya hiçbir koşulda gerçek istek gitmesin; çağrılırsa test bunu görür.
const createCheckoutSession = vi.fn(async () => ({
  provider: 'iyzico' as const,
  sessionId: 'test-session',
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

suite('ücretli satış kilidi (gerçek PostgreSQL)', () => {
  let admin: PrismaClient;
  const tag = `lock${Date.now()}`;
  let ids: { user: string; uid: string; paidId: string; paidSlug: string; freeSlug: string; paidType: string; freeType: string };

  async function counts() {
    return {
      orders: await admin.order.count({ where: { userId: ids.user } }),
      transactions: await admin.transaction.count({ where: { order: { userId: ids.user } } }),
      billing: await admin.userBillingProfile.count({ where: { userId: ids.user } })
    };
  }

  beforeAll(async () => {
    if (/neon\.tech|biletfeed\.com/i.test(url!)) throw new Error('Yalnızca yerel veritabanı');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    admin = new PrismaClient({ datasourceUrl: url });
    const uid = `${tag}-uid`;
    const user = await admin.user.create({
      data: { firebaseUid: uid, email: `${tag}@example.test`, displayName: 'Kilit' }
    });
    // Kilit açık senaryosunda ödeme hazırlık kontrolünden geçebilmek için
    // onaylı, doğrulanmış ve fatura profili tam (sentetik) organizatör.
    const organizer = await admin.organizer.create({
      data: {
        slug: `${tag}-org`,
        name: 'Kilit Org',
        description: 'x',
        ownerId: user.id,
        status: 'approved',
        verified: true,
        billingProfiles: {
          create: {
            iban: 'TR330006100519786457841326',
            companyLegalName: 'Kilit Test Ltd.',
            taxOffice: 'Kadıköy',
            taxNumber: '1234567890',
            invoiceAddress: 'Test Mah. 1, Kadıköy / İstanbul'
          }
        }
      }
    });
    const city = await admin.city.create({ data: { slug: `${tag}-city`, name: 'Kilit City' } });
    const category = await admin.category.create({ data: { slug: `${tag}-cat`, name: 'Kilit Cat' } });
    const start = new Date(Date.now() + 7 * 864e5);
    const base = {
      description: 'x',
      organizerId: organizer.id,
      cityId: city.id,
      categoryId: category.id,
      coverImage: 'https://example.test/c.jpg',
      startDate: start,
      endDate: new Date(start.getTime() + 3 * 36e5),
      status: 'published' as const
    };
    const paid = await admin.event.create({ data: { ...base, slug: `${tag}-paid`, title: 'Ücretli' } });
    const free = await admin.event.create({
      data: { ...base, slug: `${tag}-free`, title: 'Ücretsiz', isFree: true }
    });
    const tt = (eventId: string, price: number) =>
      admin.ticketType.create({
        data: {
          eventId,
          name: 'Genel',
          price,
          quantity: 50,
          capacity: 50,
          saleStartDate: new Date(Date.now() - 864e5),
          saleEndDate: start
        }
      });
    const paidType = await tt(paid.id, 250);
    const freeType = await tt(free.id, 0);
    ids = { user: user.id, uid, paidId: paid.id, paidSlug: paid.slug, freeSlug: free.slug, paidType: paidType.id, freeType: freeType.id };
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    createCheckoutSession.mockClear();
  });

  afterAll(async () => {
    await admin?.$disconnect();
  });

  /**
   * Kilit açık: iyzico yerelde yalnız sandbox adresi + `sandbox-` önekli
   * anahtarla kabul edilir (sağlayıcı modülü taklit; gerçek istek gitmez).
   */
  function lockOpen() {
    vi.stubEnv('PAYMENT_PROVIDER', 'iyzico');
    vi.stubEnv('PAID_CHECKOUT_ENABLED', 'true');
    vi.stubEnv('IYZICO_BASE_URL', 'https://sandbox-api.iyzipay.com');
    vi.stubEnv('IYZICO_API_KEY', 'sandbox-test-key');
    vi.stubEnv('IYZICO_SECRET_KEY', 'sandbox-test-secret');
    // Pilot politikası: yalnız bu sentetik ücretli etkinlik listede.
    vi.stubEnv('PAID_PILOT_EVENT_IDS', ids.paidId);
  }

  function lockClosed() {
    vi.stubEnv('PAYMENT_PROVIDER', 'iyzico');
    vi.stubEnv('PAID_CHECKOUT_ENABLED', '');
  }

  it('kilit kapalı: ücretli tekli ödeme hiçbir kayıt yazmadan reddedilir', async () => {
    lockClosed();
    const { createCheckout } = await import('./orders');
    const { PaidCheckoutDisabledError } = await import('@/lib/payments/sales-lock');
    const before = await counts();
    await expect(
      createCheckout({
        firebaseUid: ids.uid,
        eventSlug: ids.paidSlug,
        quantity: 2,
        ticketTypeId: ids.paidType,
        attendeeName: 'Kilit',
        attendeeEmail: `${tag}@example.test`,
        attendeePhone: '5550000000',
        billing: BILLING
      })
    ).rejects.toBeInstanceOf(PaidCheckoutDisabledError);
    expect(await counts()).toEqual(before);
    expect(createCheckoutSession).not.toHaveBeenCalled();
    const sold = await admin.ticketType.findUnique({ where: { id: ids.paidType } });
    expect(sold?.sold).toBe(0);
  }, 30_000);

  it('kilit kapalı: ücretli sepet ödemesi hiçbir kayıt yazmadan reddedilir', async () => {
    lockClosed();
    const { createCartCheckout } = await import('./cart-checkout');
    const { PaidCheckoutDisabledError } = await import('@/lib/payments/sales-lock');
    const before = await counts();
    await expect(
      createCartCheckout({
        firebaseUid: ids.uid,
        items: [
          { eventSlug: ids.paidSlug, quantity: 1, ticketTypeId: ids.paidType },
          { eventSlug: ids.freeSlug, quantity: 1, ticketTypeId: ids.freeType }
        ],
        attendeeName: 'Kilit',
        attendeeEmail: `${tag}@example.test`,
        attendeePhone: '5550000000',
        billing: BILLING
      })
    ).rejects.toBeInstanceOf(PaidCheckoutDisabledError);
    expect(await counts()).toEqual(before);
    expect(createCheckoutSession).not.toHaveBeenCalled();
  }, 30_000);

  it('kilit kapalı: ücretsiz etkinlik bileti verilmeye devam eder', async () => {
    lockClosed();
    const { createCheckout } = await import('./orders');
    const result = await createCheckout({
      firebaseUid: ids.uid,
      eventSlug: ids.freeSlug,
      quantity: 1,
      ticketTypeId: ids.freeType,
      attendeeName: 'Kilit',
      attendeeEmail: `${tag}@example.test`,
      attendeePhone: '5550000000'
    });
    expect(result.status).toBe('paid');
    expect(result.provider).toBe('free');
    expect(await admin.purchasedTicket.count({ where: { orderId: result.orderId } })).toBe(1);
    expect(createCheckoutSession).not.toHaveBeenCalled();
  }, 30_000);

  it('kilit açık (PAID_CHECKOUT_ENABLED=true): ücretli ödeme sağlayıcıya ulaşır', async () => {
    lockOpen();
    const { createCheckout } = await import('./orders');
    const result = await createCheckout({
      firebaseUid: ids.uid,
      eventSlug: ids.paidSlug,
      quantity: 1,
      ticketTypeId: ids.paidType,
      attendeeName: 'Kilit',
      attendeeEmail: `${tag}@example.test`,
      attendeePhone: '5550000000',
      billing: BILLING
    });
    expect(result.status).toBe('pending');
    expect(createCheckoutSession).toHaveBeenCalledTimes(1);
  }, 30_000);

  it('kilit kapalı: Tosla sağlayıcısıyla da ücretli ödeme reddedilir', async () => {
    vi.stubEnv('PAYMENT_PROVIDER', 'tosla');
    vi.stubEnv('PAID_CHECKOUT_ENABLED', '');
    const { createCheckout } = await import('./orders');
    const { PaidCheckoutDisabledError } = await import('@/lib/payments/sales-lock');
    const before = await counts();
    await expect(
      createCheckout({
        firebaseUid: ids.uid,
        eventSlug: ids.paidSlug,
        quantity: 1,
        ticketTypeId: ids.paidType,
        attendeeName: 'Kilit',
        attendeeEmail: `${tag}@example.test`,
        attendeePhone: '5550000000',
        billing: BILLING
      })
    ).rejects.toBeInstanceOf(PaidCheckoutDisabledError);
    expect(await counts()).toEqual(before);
    expect(createCheckoutSession).not.toHaveBeenCalled();
  }, 30_000);

  it('kilit kapalı: kilit öncesi açılmış bekleyen sipariş tekrar denemede yeniden kullanılmaz', async () => {
    // Kilit açıkken bekleyen sipariş oluşur (önceki testte de bir tane var).
    lockOpen();
    const { createCheckout } = await import('./orders');
    const input = {
      firebaseUid: ids.uid,
      eventSlug: ids.paidSlug,
      quantity: 1,
      ticketTypeId: ids.paidType,
      attendeeName: 'Kilit',
      attendeeEmail: `${tag}@example.test`,
      attendeePhone: '5550000000',
      billing: BILLING
    };
    const pending = await createCheckout(input);
    expect(pending.status).toBe('pending');
    createCheckoutSession.mockClear();

    // Kilit kapanır; aynı sepetle tekrar deneme bekleyen siparişe yönlendirilmez.
    vi.stubEnv('PAID_CHECKOUT_ENABLED', '');
    const { PaidCheckoutDisabledError } = await import('@/lib/payments/sales-lock');
    const before = await counts();
    await expect(createCheckout(input)).rejects.toBeInstanceOf(PaidCheckoutDisabledError);
    expect(await counts()).toEqual(before);
    expect(createCheckoutSession).not.toHaveBeenCalled();
  }, 30_000);

  it('kilit kapalı: doğrudan startPaymentCheckout çağrısı da reddedilir (ikinci savunma)', async () => {
    lockClosed();
    const { startPaymentCheckout } = await import('@/lib/payments/process');
    const { PaidCheckoutDisabledError } = await import('@/lib/payments/sales-lock');
    await expect(
      startPaymentCheckout({
        orderId: 'x',
        amount: 100,
        currency: 'TRY',
        buyer: { id: ids.user, email: `${tag}@example.test` },
        items: [{ id: ids.paidType, name: 'Genel', price: 100, quantity: 1 }],
        eventTitle: 'Ücretli',
        successUrl: 'https://example.test/ok',
        failureUrl: 'https://example.test/fail',
        callbackUrl: 'https://example.test/cb'
      })
    ).rejects.toBeInstanceOf(PaidCheckoutDisabledError);
    expect(createCheckoutSession).not.toHaveBeenCalled();
  }, 30_000);
});
