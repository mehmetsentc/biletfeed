/**
 * Misafir checkout hesap izolasyonu (R11, gerçek PostgreSQL).
 *
 * Varsayılan `npm test`'te ATLANIR. Yalnızca yerel/izole veritabanıyla:
 *   DB_INTEGRATION_URL=... DATABASE_URL=$DB_INTEGRATION_URL npm run test:integration
 *
 * Oturumsuz checkout, kayıtlı (misafir olmayan) bir hesaba ait e-posta ile
 * yapılırsa hiçbir kayıt yazılmadan reddedilir: o hesabın fatura profili,
 * siparişleri ve biletleri değişmez. Gerçek misafir ve oturumlu kullanıcı
 * akışları çalışmaya devam eder. Ödeme sağlayıcısı mock'tur; dışarı istek gitmez.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: () => {}
}));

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

const ATTACKER_BILLING = {
  isCorporate: true,
  companyName: 'Saldırgan Ltd',
  taxNumber: '9999999999',
  taxOffice: 'Sahte VD',
  billingAddress: 'Saldırgan Adresi'
};

const OWN_BILLING = {
  isCorporate: false,
  companyName: undefined,
  taxNumber: undefined,
  taxOffice: undefined,
  billingAddress: 'Kendi Adresim, Kadıköy / İstanbul'
};

suite('misafir checkout hesap izolasyonu (gerçek PostgreSQL)', () => {
  let admin: PrismaClient;
  const tag = `gci${Date.now()}`;
  const registeredEmail = `${tag}-kayitli@example.test`;
  let ids: {
    registered: string;
    registeredUid: string;
    paidSlug: string;
    paidType: string;
    freeSlug: string;
    freeType: string;
  };

  async function snapshot(userId: string) {
    const user = await admin.user.findUnique({ where: { id: userId } });
    const profile = await admin.userBillingProfile.findUnique({ where: { userId } });
    return {
      user: user && {
        email: user.email,
        displayName: user.displayName,
        firebaseUid: user.firebaseUid
      },
      profile: profile && {
        isCorporate: profile.isCorporate,
        companyName: profile.companyName,
        taxNumber: profile.taxNumber,
        taxOffice: profile.taxOffice,
        billingAddress: profile.billingAddress,
        updatedAt: profile.updatedAt.toISOString()
      },
      orders: await admin.order.count({ where: { userId } }),
      tickets: await admin.purchasedTicket.count({ where: { userId } }),
      transactions: await admin.transaction.count({ where: { order: { userId } } })
    };
  }

  beforeAll(async () => {
    if (/neon\.tech|biletfeed\.com/i.test(url!)) throw new Error('Yalnızca yerel veritabanı');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    admin = new PrismaClient({ datasourceUrl: url });

    const registeredUid = `${tag}-firebase-uid`;
    const registered = await admin.user.create({
      data: { firebaseUid: registeredUid, email: registeredEmail, displayName: 'Kayıtlı Müşteri' }
    });
    await admin.userBillingProfile.create({
      data: {
        userId: registered.id,
        isCorporate: false,
        billingAddress: 'Gerçek Müşteri Adresi'
      }
    });

    const owner = await admin.user.create({
      data: { firebaseUid: `${tag}-owner`, email: `${tag}-owner@example.test`, displayName: 'Org' }
    });
    const organizer = await admin.organizer.create({
      data: {
        slug: `${tag}-org`,
        name: 'İzolasyon Org',
        description: 'x',
        ownerId: owner.id,
        status: 'approved',
        verified: true,
        billingProfiles: {
          create: {
            iban: 'TR330006100519786457841326',
            companyLegalName: 'Test Ltd.',
            taxOffice: 'Kadıköy',
            taxNumber: '1234567890',
            invoiceAddress: 'Test Mah. 1, Kadıköy / İstanbul'
          }
        }
      }
    });
    const city = await admin.city.create({ data: { slug: `${tag}-city`, name: 'İzolasyon City' } });
    const category = await admin.category.create({ data: { slug: `${tag}-cat`, name: 'İzolasyon Cat' } });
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
    ids = {
      registered: registered.id,
      registeredUid,
      paidSlug: paid.slug,
      paidType: paidType.id,
      freeSlug: free.slug,
      freeType: freeType.id
    };
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    createCheckoutSession.mockClear();
  });

  afterAll(async () => {
    await admin?.$disconnect();
  });

  function lockOpen() {
    vi.stubEnv('PAYMENT_PROVIDER', 'iyzico');
    vi.stubEnv('PAID_CHECKOUT_ENABLED', 'true');
    // Sağlayıcı koruması (R13): production dışında yalnız sandbox (sahte değerler).
    vi.stubEnv('IYZICO_BASE_URL', 'https://sandbox-api.iyzipay.com');
    vi.stubEnv('IYZICO_API_KEY', 'sandbox-test-key');
    vi.stubEnv('IYZICO_SECRET_KEY', 'sandbox-test-secret');
    // Bu dosya pilotu değil fatura/hesap izolasyonunu ölçer: misafir ve sepet
    // davranışı pilot kapalıyken (PAID_PILOT_MODE=off) de güvenli olmalı.
    vi.stubEnv('PAID_PILOT_MODE', 'off');
  }

  it('oturumsuz ücretli checkout kayıtlı e-posta ile reddedilir; hesabın fatura profili değişmez', async () => {
    lockOpen();
    const { createCheckout } = await import('./orders');
    const { RegisteredAccountLoginRequiredError, REGISTERED_ACCOUNT_LOGIN_REQUIRED_MESSAGE } =
      await import('./guest-user');
    const before = await snapshot(ids.registered);
    const usersBefore = await admin.user.count();

    const attempt = createCheckout({
      eventSlug: ids.paidSlug,
      quantity: 1,
      ticketTypeId: ids.paidType,
      attendeeName: 'Saldırgan',
      // Büyük/küçük harf ve boşluk farkı da aynı hesaba çözülür.
      attendeeEmail: `  ${registeredEmail.toUpperCase()} `,
      attendeePhone: '5550000000',
      billing: ATTACKER_BILLING
    });
    await expect(attempt).rejects.toBeInstanceOf(RegisteredAccountLoginRequiredError);
    await expect(attempt).rejects.toThrow(REGISTERED_ACCOUNT_LOGIN_REQUIRED_MESSAGE);

    expect(await snapshot(ids.registered)).toEqual(before);
    expect(before.profile?.billingAddress).toBe('Gerçek Müşteri Adresi');
    expect(await admin.user.count()).toBe(usersBefore);
    expect(createCheckoutSession).not.toHaveBeenCalled();
  }, 30_000);

  it('oturumsuz ücretsiz checkout kayıtlı e-posta ile reddedilir; hesaba bilet bağlanmaz', async () => {
    lockOpen();
    const { createCheckout } = await import('./orders');
    const { RegisteredAccountLoginRequiredError } = await import('./guest-user');
    const before = await snapshot(ids.registered);
    await expect(
      createCheckout({
        eventSlug: ids.freeSlug,
        quantity: 1,
        ticketTypeId: ids.freeType,
        attendeeName: 'Saldırgan',
        attendeeEmail: registeredEmail,
        attendeePhone: '5550000000',
        billing: ATTACKER_BILLING
      })
    ).rejects.toBeInstanceOf(RegisteredAccountLoginRequiredError);
    expect(await snapshot(ids.registered)).toEqual(before);
  }, 30_000);

  it('bilinmeyen oturum uid’i de (DB kullanıcısı yok) kayıtlı e-postayı ele geçiremez', async () => {
    lockOpen();
    const { createCheckout } = await import('./orders');
    const { RegisteredAccountLoginRequiredError } = await import('./guest-user');
    const before = await snapshot(ids.registered);
    await expect(
      createCheckout({
        firebaseUid: `${tag}-olmayan-uid`,
        eventSlug: ids.paidSlug,
        quantity: 1,
        ticketTypeId: ids.paidType,
        attendeeName: 'Saldırgan',
        attendeeEmail: registeredEmail,
        attendeePhone: '5550000000',
        billing: ATTACKER_BILLING
      })
    ).rejects.toBeInstanceOf(RegisteredAccountLoginRequiredError);
    expect(await snapshot(ids.registered)).toEqual(before);
  }, 30_000);

  it('oturumsuz sepet checkout kayıtlı e-posta ile reddedilir; hiçbir kayıt yazılmaz', async () => {
    lockOpen();
    const { createCartCheckout } = await import('./cart-checkout');
    const { RegisteredAccountLoginRequiredError } = await import('./guest-user');
    const before = await snapshot(ids.registered);
    await expect(
      createCartCheckout({
        items: [
          { eventSlug: ids.paidSlug, quantity: 1, ticketTypeId: ids.paidType },
          { eventSlug: ids.freeSlug, quantity: 1, ticketTypeId: ids.freeType }
        ],
        attendeeName: 'Saldırgan',
        attendeeEmail: registeredEmail,
        attendeePhone: '5550000000',
        billing: ATTACKER_BILLING
      })
    ).rejects.toBeInstanceOf(RegisteredAccountLoginRequiredError);
    expect(await snapshot(ids.registered)).toEqual(before);
    expect(createCheckoutSession).not.toHaveBeenCalled();
  }, 30_000);

  it('gerçek yeni misafir: ücretli checkout başarılı, misafir gölge kullanıcı oluşur, fatura bilgisi siparişte (profil yazılmaz)', async () => {
    lockOpen();
    const { createCheckout } = await import('./orders');
    const guestEmail = `${tag}-misafir@example.test`;
    const registeredBefore = await snapshot(ids.registered);

    const result = await createCheckout({
      eventSlug: ids.paidSlug,
      quantity: 1,
      ticketTypeId: ids.paidType,
      attendeeName: 'Yeni Misafir',
      attendeeEmail: guestEmail,
      attendeePhone: '5550000000',
      billing: OWN_BILLING
    });
    expect(result.status).toBe('pending');
    expect(createCheckoutSession).toHaveBeenCalledTimes(1);

    const order = await admin.order.findUniqueOrThrow({
      where: { id: result.orderId },
      include: { user: { include: { billingProfile: true } } }
    });
    expect(order.user.email).toBe(guestEmail);
    expect(order.user.firebaseUid.startsWith('guest-')).toBe(true);
    expect(order.userId).not.toBe(ids.registered);
    // Sipariş bazlı snapshot (rc/order-billing-snapshot): fatura bilgisi siparişte;
    // misafir gölge kullanıcının profili yazılmaz.
    const fresh = await admin.order.findUniqueOrThrow({ where: { id: result.orderId }, select: { billingSnapshot: true } });
    expect((fresh.billingSnapshot as { billingAddress?: string } | null)?.billingAddress).toBe(OWN_BILLING.billingAddress);
    expect(order.user.billingProfile).toBeNull();
    expect(await snapshot(ids.registered)).toEqual(registeredBefore);
  }, 30_000);

  it('mevcut misafir gölge kullanıcı: tekrar misafir checkout aynı gölge kullanıcıyla sürer', async () => {
    lockOpen();
    const { createCheckout } = await import('./orders');
    const guestEmail = `${tag}-tekrar@example.test`;
    const first = await createCheckout({
      eventSlug: ids.freeSlug,
      quantity: 1,
      ticketTypeId: ids.freeType,
      attendeeName: 'Tekrar Misafir',
      attendeeEmail: guestEmail,
      attendeePhone: '5550000000'
    });
    const second = await createCheckout({
      eventSlug: ids.freeSlug,
      quantity: 1,
      ticketTypeId: ids.freeType,
      attendeeName: 'Tekrar Misafir',
      attendeeEmail: guestEmail,
      attendeePhone: '5550000000'
    });
    expect(first.status).toBe('paid');
    expect(second.status).toBe('paid');
    const orders = await admin.order.findMany({
      where: { id: { in: [first.orderId, second.orderId] } },
      select: { userId: true }
    });
    expect(new Set(orders.map((o) => o.userId)).size).toBe(1);
  }, 30_000);

  it('oturumlu kullanıcı: kendi e-postasıyla checkout başarılı ve yalnız kendi profilini günceller', async () => {
    lockOpen();
    const { createCheckout } = await import('./orders');
    const result = await createCheckout({
      firebaseUid: ids.registeredUid,
      eventSlug: ids.paidSlug,
      quantity: 1,
      ticketTypeId: ids.paidType,
      attendeeName: 'Kayıtlı Müşteri',
      attendeeEmail: registeredEmail,
      attendeePhone: '5550000000',
      billing: OWN_BILLING
    });
    expect(result.status).toBe('pending');
    const order = await admin.order.findUniqueOrThrow({ where: { id: result.orderId } });
    expect(order.userId).toBe(ids.registered);
    const profile = await admin.userBillingProfile.findUniqueOrThrow({
      where: { userId: ids.registered }
    });
    expect(profile.billingAddress).toBe(OWN_BILLING.billingAddress);
    expect(profile.isCorporate).toBe(false);
  }, 30_000);

  it('oturumlu kullanıcı: sepet checkout başarılı ve kendi hesabına yazılır', async () => {
    lockOpen();
    const { createCartCheckout } = await import('./cart-checkout');
    const result = await createCartCheckout({
      firebaseUid: ids.registeredUid,
      items: [{ eventSlug: ids.paidSlug, quantity: 1, ticketTypeId: ids.paidType }],
      attendeeName: 'Kayıtlı Müşteri',
      attendeeEmail: registeredEmail,
      attendeePhone: '5550000000',
      billing: OWN_BILLING
    });
    expect(result.orderIds.length).toBeGreaterThan(0);
    const orders = await admin.order.findMany({ where: { id: { in: result.orderIds } } });
    expect(orders.every((o) => o.userId === ids.registered)).toBe(true);
  }, 30_000);

  it('gerçek yeni misafir: sepet checkout başarılı', async () => {
    lockOpen();
    const { createCartCheckout } = await import('./cart-checkout');
    const guestEmail = `${tag}-sepet-misafir@example.test`;
    const result = await createCartCheckout({
      items: [{ eventSlug: ids.freeSlug, quantity: 1, ticketTypeId: ids.freeType }],
      attendeeName: 'Sepet Misafir',
      attendeeEmail: guestEmail,
      attendeePhone: '5550000000'
    });
    expect(result.orderIds.length).toBe(1);
    const order = await admin.order.findUniqueOrThrow({
      where: { id: result.orderIds[0] },
      include: { user: true }
    });
    expect(order.user.email).toBe(guestEmail);
    expect(order.user.firebaseUid.startsWith('guest-')).toBe(true);
  }, 30_000);
});
