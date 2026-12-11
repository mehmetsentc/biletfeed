/**
 * Ücretli ödeme başlangıç korumaları (gerçek PostgreSQL).
 *
 * Varsayılan `npm test`'te ATLANIR. Yalnızca yerel/izole veritabanıyla:
 *   DB_INTEGRATION_URL=... DATABASE_URL=$DB_INTEGRATION_URL npm run test:integration
 *
 * Kapsam:
 * - A. Organizatör/etkinlik hazırlığı (askıya alınmış organizatör, eksik fatura
 *   profili) ücretli ödemeyi hiçbir kayıt yazmadan reddeder; ücretsiz etkinlik
 *   etkilenmez; tekli ve sepet ödemesi aynı kuralı uygular; başlamış ödemenin
 *   callback'i (fulfillPaidOrder) etkilenmez.
 * - B. Sağlayıcı yapılandırması sipariş yazımından önce doğrulanır.
 * - D. Pilot politikası: liste dışı etkinlik, misafir, sepet, koltuklu/kombine/
 *   masa bileti, BOGO, adet üst sınırı reddedilir; listede genel giriş izinli;
 *   PAID_CHECKOUT_ENABLED tanımsızken kilit geçerli.
 *
 * Sağlayıcı modülü taklit edilir: hiçbir koşulda gerçek PSP'ye istek gitmez.
 * Tüm organizatör/etkinlik kayıtları bu test için sentetik oluşturulur.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: () => {}
}));

const providerState = { configured: true };
const createCheckoutSession = vi.fn(async (input: { orderId: string }) => ({
  provider: 'mock' as const,
  sessionId: `test-session-${input.orderId}`,
  checkoutUrl: 'https://example.test/pay'
}));
vi.mock('@/lib/payments/provider', () => ({
  getPaymentProvider: (name?: string) => ({
    name: name ?? process.env.PAYMENT_PROVIDER ?? 'mock',
    isConfigured: () => providerState.configured,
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

const READY_BILLING = {
  iban: 'TR330006100519786457841326',
  companyLegalName: 'Sentetik Organizasyon Ltd.',
  taxOffice: 'Kadıköy',
  taxNumber: '1234567890',
  invoiceAddress: 'Test Mah. 1, Kadıköy / İstanbul'
};

type EventRef = { id: string; slug: string; ticketTypeId: string };

suite('ücretli ödeme başlangıç korumaları (gerçek PostgreSQL)', () => {
  let admin: PrismaClient;
  const tag = `guard${Date.now()}`;
  let buyer: { id: string; uid: string; email: string };
  let readyOrg: string;
  let suspendedOrg: string;
  let unreadyOrg: string;
  const ev: Record<string, EventRef> = {};

  async function counts() {
    return {
      orders: await admin.order.count({ where: { userId: buyer.id } }),
      transactions: await admin.transaction.count({ where: { order: { userId: buyer.id } } }),
      seatHolds: await admin.seatHold.count({ where: { order: { userId: buyer.id } } }),
      billing: await admin.userBillingProfile.count({ where: { userId: buyer.id } })
    };
  }

  function single(ref: EventRef, over: Record<string, unknown> = {}) {
    return {
      firebaseUid: buyer.uid,
      eventSlug: ref.slug,
      quantity: 1,
      ticketTypeId: ref.ticketTypeId,
      attendeeName: 'Koruma Test',
      attendeeEmail: buyer.email,
      attendeePhone: '5550000000',
      billing: BILLING,
      ...over
    };
  }

  function cart(refs: EventRef[], over: Record<string, unknown> = {}) {
    return {
      firebaseUid: buyer.uid,
      items: refs.map((r) => ({ eventSlug: r.slug, quantity: 1, ticketTypeId: r.ticketTypeId })),
      attendeeName: 'Koruma Test',
      attendeeEmail: buyer.email,
      attendeePhone: '5550000000',
      billing: BILLING,
      ...over
    };
  }

  /** Mock sağlayıcı, kilit değişkeni tanımsız: kilit mock'u etkilemez. */
  function mockProvider() {
    vi.stubEnv('PAYMENT_PROVIDER', 'mock');
    vi.stubEnv('PAID_CHECKOUT_ENABLED', '');
  }

  /** Kilit açık iyzico; yerelde sandbox adresi + sandbox- önekli sahte anahtar. */
  function iyzicoOpen() {
    vi.stubEnv('PAYMENT_PROVIDER', 'iyzico');
    vi.stubEnv('PAID_CHECKOUT_ENABLED', 'true');
    vi.stubEnv('IYZICO_BASE_URL', 'https://sandbox-api.iyzipay.com');
    vi.stubEnv('IYZICO_API_KEY', 'sandbox-test-key');
    vi.stubEnv('IYZICO_SECRET_KEY', 'sandbox-test-secret');
  }

  /** Pilot senaryosu: mock sağlayıcı + kilit değişkeni açık → pilot uygulanır. */
  function pilotOn(eventKeys: string[], extra: Record<string, string> = {}) {
    vi.stubEnv('PAYMENT_PROVIDER', 'mock');
    vi.stubEnv('PAID_CHECKOUT_ENABLED', 'true');
    vi.stubEnv('PAID_PILOT_MODE', '');
    vi.stubEnv('PAID_PILOT_EVENT_IDS', eventKeys.map((k) => ev[k]!.id).join(','));
    for (const [k, v] of Object.entries(extra)) vi.stubEnv(k, v);
  }

  async function expectPilotRejected(promise: Promise<unknown>, code: string) {
    const { PaidPilotRejectedError } = await import('@/lib/payments/paid-pilot-policy');
    const err = await promise.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PaidPilotRejectedError);
    expect((err as InstanceType<typeof PaidPilotRejectedError>).codes).toContain(code);
    return err as InstanceType<typeof PaidPilotRejectedError>;
  }

  beforeAll(async () => {
    if (/neon\.tech|biletfeed\.com/i.test(url!)) throw new Error('Yalnızca yerel veritabanı');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    admin = new PrismaClient({ datasourceUrl: url });

    const uid = `${tag}-buyer`;
    const email = `${tag}-buyer@example.test`;
    const u = await admin.user.create({ data: { firebaseUid: uid, email, displayName: 'Alıcı' } });
    buyer = { id: u.id, uid, email };

    async function org(key: string, data: Record<string, unknown>, billing: typeof READY_BILLING | null) {
      const owner = await admin.user.create({
        data: { firebaseUid: `${tag}-${key}-owner`, email: `${tag}-${key}@example.test`, displayName: key }
      });
      const o = await admin.organizer.create({
        data: {
          slug: `${tag}-${key}`,
          name: `Org ${key}`,
          description: 'x',
          ownerId: owner.id,
          ...data,
          ...(billing ? { billingProfiles: { create: billing } } : {})
        }
      });
      return o.id;
    }
    readyOrg = await org('ready', { status: 'approved', verified: true }, READY_BILLING);
    suspendedOrg = await org('susp', { status: 'suspended', verified: true }, READY_BILLING);
    unreadyOrg = await org('unready', { status: 'approved', verified: true }, { ...READY_BILLING, iban: 'TR12', taxNumber: 'x' });

    const city = await admin.city.create({ data: { slug: `${tag}-city`, name: 'Koruma City' } });
    const category = await admin.category.create({ data: { slug: `${tag}-cat`, name: 'Koruma Cat' } });
    const start = new Date(Date.now() + 7 * 864e5);

    async function makeEvent(
      key: string,
      organizerId: string,
      opts: { price?: number; isFree?: boolean; event?: Record<string, unknown>; ticket?: Record<string, unknown> } = {}
    ): Promise<EventRef> {
      const e = await admin.event.create({
        data: {
          slug: `${tag}-${key}`,
          title: `Etkinlik ${key}`,
          description: 'x',
          organizerId,
          cityId: city.id,
          categoryId: category.id,
          coverImage: 'https://example.test/c.jpg',
          startDate: start,
          endDate: new Date(start.getTime() + 3 * 36e5),
          status: 'published',
          isFree: opts.isFree ?? false,
          ...(opts.event ?? {})
        }
      });
      const t = await admin.ticketType.create({
        data: {
          eventId: e.id,
          name: 'Genel Giriş',
          price: opts.price ?? 250,
          quantity: 50,
          capacity: 50,
          saleStartDate: new Date(Date.now() - 864e5),
          saleEndDate: start,
          ...(opts.ticket ?? {})
        }
      });
      return { id: e.id, slug: e.slug, ticketTypeId: t.id };
    }

    Object.assign(ev, {
      ready: await makeEvent('ready', readyOrg),
      ready2: await makeEvent('ready2', readyOrg),
      suspPaid: await makeEvent('susp-paid', suspendedOrg),
      suspFree: await makeEvent('susp-free', suspendedOrg, { price: 0, isFree: true }),
      unreadyPaid: await makeEvent('unready-paid', unreadyOrg)
    });

    // D. Pilot fikstürleri (hepsi hazır organizatör; pilot listesine testte eklenir).
    const seatedVenue = await admin.venue.create({
      data: {
        slug: `${tag}-venue`,
        name: 'Koltuklu Salon',
        address: 'Test',
        cityId: city.id,
        seatPlan: { layout: 'sections', zones: [{ id: 'z1', code: 'A', label: 'A', units: [{ id: 'A1', label: 'A1' }] }] }
      }
    });
    Object.assign(ev, {
      pilotGa: await makeEvent('pilot-ga', readyOrg),
      pilotGa2: await makeEvent('pilot-ga2', readyOrg),
      pilotCombo: await makeEvent('pilot-combo', readyOrg, { ticket: { name: 'Kombine 3 Gün' } }),
      pilotTable: await makeEvent('pilot-table', readyOrg, { ticket: { name: 'VIP Masa', type: 'vip', seatsPerUnit: 4 } }),
      pilotSeated: await makeEvent('pilot-seated', readyOrg, { event: { venueId: seatedVenue.id } }),
      pilotBogo: await makeEvent('pilot-bogo', readyOrg, {
        event: { saleDiscountActive: true, saleCampaignType: 'bogo' }
      })
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    createCheckoutSession.mockClear();
    providerState.configured = true;
  });

  afterAll(async () => {
    await admin?.$disconnect();
  });

  // --- A. Organizatör / etkinlik hazırlığı -------------------------------

  it('A: askıya alınmış organizatör → ücretli tekli ödeme kayıt yazılmadan reddedilir', async () => {
    mockProvider();
    const { createCheckout } = await import('./orders');
    const { PaidCheckoutNotReadyError, PAID_CHECKOUT_NOT_READY_MESSAGE } = await import('./paid-checkout-guard');
    const before = await counts();
    const err = await createCheckout(single(ev.suspPaid)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PaidCheckoutNotReadyError);
    expect((err as Error).message).toBe(PAID_CHECKOUT_NOT_READY_MESSAGE);
    expect(await counts()).toEqual(before);
    expect(createCheckoutSession).not.toHaveBeenCalled();
  }, 30_000);

  it('A: askıya alınmış organizatörün ücretsiz etkinliği bilet vermeye devam eder', async () => {
    mockProvider();
    const { createCheckout } = await import('./orders');
    const result = await createCheckout(single(ev.suspFree, { billing: undefined }));
    expect(result.status).toBe('paid');
    expect(result.provider).toBe('free');
    expect(await admin.purchasedTicket.count({ where: { orderId: result.orderId } })).toBe(1);
    expect(createCheckoutSession).not.toHaveBeenCalled();
  }, 30_000);

  it('A: eksik fatura/IBAN profili → ücretli ödeme reddedilir', async () => {
    mockProvider();
    const { createCheckout } = await import('./orders');
    const { PaidCheckoutNotReadyError } = await import('./paid-checkout-guard');
    const before = await counts();
    await expect(createCheckout(single(ev.unreadyPaid))).rejects.toBeInstanceOf(PaidCheckoutNotReadyError);
    expect(await counts()).toEqual(before);
    expect(createCheckoutSession).not.toHaveBeenCalled();
  }, 30_000);

  it('A: sepet ve tekli ödeme aynı kuralı uygular (aynı hata, aynı gerekçeler)', async () => {
    mockProvider();
    const { createCheckout } = await import('./orders');
    const { createCartCheckout } = await import('./cart-checkout');
    const { PaidCheckoutNotReadyError } = await import('./paid-checkout-guard');
    const before = await counts();

    const singleErr = await createCheckout(single(ev.unreadyPaid)).catch((e: unknown) => e);
    const cartErr = await createCartCheckout(cart([ev.unreadyPaid])).catch((e: unknown) => e);
    expect(singleErr).toBeInstanceOf(PaidCheckoutNotReadyError);
    expect(cartErr).toBeInstanceOf(PaidCheckoutNotReadyError);
    expect((cartErr as InstanceType<typeof PaidCheckoutNotReadyError>).reasons).toEqual(
      (singleErr as InstanceType<typeof PaidCheckoutNotReadyError>).reasons
    );

    // Hazır etkinlik + askıdaki organizatörün ücretli etkinliği: sepet bütünüyle reddedilir.
    await expect(createCartCheckout(cart([ev.ready, ev.suspPaid]))).rejects.toBeInstanceOf(PaidCheckoutNotReadyError);
    // Ücretli hazır etkinlik + askıdaki organizatörün ÜCRETSİZ etkinliği: ücretsiz satır kontrol edilmez.
    await expect(createCartCheckout(cart([ev.ready, ev.suspFree]))).resolves.toMatchObject({ status: 'pending' });
    expect(createCheckoutSession).toHaveBeenCalledTimes(1);
    const after = await counts();
    expect(after.orders).toBe(before.orders + 2);
  }, 30_000);

  it('A: başlamış ödemenin callback\'i organizatör sonradan askıya alınsa da biletlenir', async () => {
    mockProvider();
    const { createCheckout, fulfillPaidOrder } = await import('./orders');
    const pending = await createCheckout(single(ev.ready2));
    expect(pending.status).toBe('pending');

    await admin.organizer.update({ where: { id: readyOrg }, data: { status: 'suspended' } });
    try {
      const done = await fulfillPaidOrder({
        orderId: pending.orderId,
        provider: 'mock',
        providerPaymentId: `cb-${tag}`
      });
      expect(done.ticketCount).toBe(1);
      const order = await admin.order.findUnique({ where: { id: pending.orderId } });
      expect(order?.status).toBe('paid');
    } finally {
      await admin.organizer.update({ where: { id: readyOrg }, data: { status: 'approved' } });
    }
  }, 30_000);
  // --- B. Sağlayıcı yapılandırması yazımdan önce (R13) -------------------

  it('B: sağlayıcı yapılandırılmamış → tekli ve sepet ödemesinde sipariş satırı oluşmaz', async () => {
    iyzicoOpen();
    providerState.configured = false;
    const { createCheckout } = await import('./orders');
    const { createCartCheckout } = await import('./cart-checkout');
    const { PaymentProviderUnavailableError } = await import('@/lib/payments/checkout-provider-guard');
    const before = await counts();
    await expect(createCheckout(single(ev.ready))).rejects.toBeInstanceOf(PaymentProviderUnavailableError);
    await expect(createCartCheckout(cart([ev.ready]))).rejects.toBeInstanceOf(PaymentProviderUnavailableError);
    expect(await counts()).toEqual(before);
    expect(createCheckoutSession).not.toHaveBeenCalled();
  }, 30_000);

  it('B: canlı (sandbox olmayan) iyzico adresi yerelde yazımdan önce reddedilir', async () => {
    iyzicoOpen();
    vi.stubEnv('IYZICO_BASE_URL', 'https://api.iyzipay.com');
    const { createCheckout } = await import('./orders');
    const { PaymentProviderUnavailableError } = await import('@/lib/payments/checkout-provider-guard');
    const before = await counts();
    await expect(createCheckout(single(ev.ready))).rejects.toBeInstanceOf(PaymentProviderUnavailableError);
    expect(await counts()).toEqual(before);
  }, 30_000);

  it('B: Tosla ile yeni ücretli ödeme (kilit açık olsa da) kayıt yazılmadan reddedilir', async () => {
    vi.stubEnv('PAYMENT_PROVIDER', 'tosla');
    vi.stubEnv('PAID_CHECKOUT_ENABLED', 'true');
    const { createCheckout } = await import('./orders');
    const { PaymentProviderUnavailableError } = await import('@/lib/payments/checkout-provider-guard');
    const before = await counts();
    await expect(createCheckout(single(ev.ready))).rejects.toBeInstanceOf(PaymentProviderUnavailableError);
    expect(await counts()).toEqual(before);
    expect(createCheckoutSession).not.toHaveBeenCalled();
  }, 30_000);
  // --- D. Sunucu tarafı pilot politikası ----------------------------------

  it('D: pilot listesinde olmayan etkinlik → reddedilir, kayıt yazılmaz', async () => {
    pilotOn(['pilotGa']);
    const { createCheckout } = await import('./orders');
    const before = await counts();
    const err = await expectPilotRejected(createCheckout(single(ev.pilotGa2)), 'not_allowlisted');
    expect(err.message).not.toContain(ev.pilotGa2.id);
    expect(await counts()).toEqual(before);
    expect(createCheckoutSession).not.toHaveBeenCalled();
  }, 30_000);

  it('D: boş PAID_PILOT_EVENT_IDS → hiçbir ücretli satış yok', async () => {
    pilotOn([]);
    const { createCheckout } = await import('./orders');
    const before = await counts();
    await expectPilotRejected(createCheckout(single(ev.pilotGa)), 'not_allowlisted');
    expect(await counts()).toEqual(before);
  }, 30_000);

  it('D: misafir (oturumsuz) → reddedilir; sipariş oluşmaz', async () => {
    pilotOn(['pilotGa']);
    const { createCheckout } = await import('./orders');
    const guestEmail = `${tag}-guest@example.test`;
    await expectPilotRejected(
      createCheckout(single(ev.pilotGa, { firebaseUid: undefined, attendeeEmail: guestEmail })),
      'guest'
    );
    expect(await admin.order.count({ where: { attendeeEmail: guestEmail } })).toBe(0);
    expect(createCheckoutSession).not.toHaveBeenCalled();
  }, 30_000);

  it('D: ücretli sepet (çoklu ve tek etkinlik) → reddedilir', async () => {
    pilotOn(['pilotGa', 'pilotGa2']);
    const { createCartCheckout } = await import('./cart-checkout');
    const before = await counts();
    await expectPilotRejected(createCartCheckout(cart([ev.pilotGa, ev.pilotGa2])), 'cart');
    await expectPilotRejected(createCartCheckout(cart([ev.pilotGa])), 'cart');
    expect(await counts()).toEqual(before);
    expect(createCheckoutSession).not.toHaveBeenCalled();
  }, 30_000);

  it('D: koltuk haritalı, kombine ve masa/loca biletleri → reddedilir', async () => {
    pilotOn(['pilotSeated', 'pilotCombo', 'pilotTable']);
    const { createCheckout } = await import('./orders');
    const before = await counts();
    await expectPilotRejected(createCheckout(single(ev.pilotSeated)), 'seated');
    await expectPilotRejected(createCheckout(single(ev.pilotCombo)), 'ticket_kind');
    await expectPilotRejected(createCheckout(single(ev.pilotTable)), 'ticket_kind');
    expect(await counts()).toEqual(before);
  }, 30_000);

  it('D: BOGO kampanyası → reddedilir', async () => {
    pilotOn(['pilotBogo']);
    const { createCheckout } = await import('./orders');
    const before = await counts();
    await expectPilotRejected(createCheckout(single(ev.pilotBogo, { quantity: 2 })), 'campaign');
    expect(await counts()).toEqual(before);
  }, 30_000);

  it('D: adet üst sınırı aşılırsa (varsayılan 4) → reddedilir', async () => {
    pilotOn(['pilotGa']);
    const { createCheckout } = await import('./orders');
    const before = await counts();
    const err = await expectPilotRejected(createCheckout(single(ev.pilotGa, { quantity: 5 })), 'quantity');
    expect(err.message).toMatch(/en fazla 4/);
    expect(await counts()).toEqual(before);
  }, 30_000);

  it('D: organizatör listesi doluysa listede olmayan organizatör → reddedilir', async () => {
    pilotOn(['pilotGa'], { PAID_PILOT_ORGANIZER_IDS: suspendedOrg });
    const { createCheckout } = await import('./orders');
    await expectPilotRejected(createCheckout(single(ev.pilotGa)), 'organizer_not_allowlisted');
  }, 30_000);

  it('D: listede genel giriş etkinliği + giriş yapmış kullanıcı (mock) → izinli', async () => {
    pilotOn(['pilotGa'], { PAID_PILOT_ORGANIZER_IDS: readyOrg });
    const { createCheckout } = await import('./orders');
    const before = await counts();
    const result = await createCheckout(single(ev.pilotGa, { quantity: 4 }));
    expect(result.status).toBe('pending');
    expect(createCheckoutSession).toHaveBeenCalledTimes(1);
    expect((await counts()).orders).toBe(before.orders + 1);
    const order = await admin.order.findUnique({ where: { id: result.orderId }, include: { items: true } });
    expect(order?.items[0]?.quantity).toBe(4);
  }, 30_000);

  it('D: PAID_CHECKOUT_ENABLED tanımsızken kilit pilottan önce uygulanır (iyzico, listede)', async () => {
    iyzicoOpen();
    vi.stubEnv('PAID_CHECKOUT_ENABLED', '');
    vi.stubEnv('PAID_PILOT_EVENT_IDS', ev.pilotGa.id);
    const { createCheckout } = await import('./orders');
    const { PaidCheckoutDisabledError } = await import('@/lib/payments/sales-lock');
    const before = await counts();
    await expect(createCheckout(single(ev.pilotGa))).rejects.toBeInstanceOf(PaidCheckoutDisabledError);
    vi.stubEnv('PAID_PILOT_MODE', 'off');
    await expect(createCheckout(single(ev.pilotGa))).rejects.toBeInstanceOf(PaidCheckoutDisabledError);
    expect(await counts()).toEqual(before);
    expect(createCheckoutSession).not.toHaveBeenCalled();
  }, 30_000);

  it('D: iyzico + kilit açık + pilot listesi → pilot de geçilirse sağlayıcıya ulaşır', async () => {
    iyzicoOpen();
    vi.stubEnv('PAID_PILOT_EVENT_IDS', ev.pilotGa2.id);
    const { createCheckout } = await import('./orders');
    await expectPilotRejected(createCheckout(single(ev.pilotGa2, { quantity: 5 })), 'quantity');
    const result = await createCheckout(single(ev.pilotGa2, { quantity: 1 }));
    expect(result.status).toBe('pending');
    expect(createCheckoutSession).toHaveBeenCalledTimes(1);
  }, 30_000);

  it('D: PAID_PILOT_MODE=off → pilot kuralları yok, tam kurallar (sepet izinli)', async () => {
    pilotOn([], { PAID_PILOT_MODE: 'off' });
    const { createCartCheckout } = await import('./cart-checkout');
    const result = await createCartCheckout(cart([ev.pilotCombo, ev.pilotTable]));
    expect(result.status).toBe('pending');
    expect(result.orderIds).toHaveLength(2);
  }, 30_000);

  it('D: pilot ücretsiz etkinliği etkilemez (misafir, liste boş)', async () => {
    pilotOn([]);
    const { createCheckout } = await import('./orders');
    const result = await createCheckout(
      single(ev.suspFree, { firebaseUid: undefined, billing: undefined, attendeeEmail: `${tag}-free@example.test` })
    );
    expect(result.status).toBe('paid');
    expect(result.provider).toBe('free');
  }, 30_000);
});
