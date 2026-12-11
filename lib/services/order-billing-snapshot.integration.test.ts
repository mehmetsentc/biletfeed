/**
 * Sipariş fatura snapshot'ı (gerçek PostgreSQL).
 *
 * Varsayılan `npm test`'te ATLANIR. Yalnızca yerel/izole veritabanıyla:
 *   DB_INTEGRATION_URL=... DATABASE_URL=$DB_INTEGRATION_URL npm run test:integration
 *
 * Checkout, doğrulanmış fatura bilgisini siparişin `billing_snapshot` kolonuna
 * yazar; fatura önce buradan kesilir. Aynı e-postayla iki misafir siparişi
 * birbirinin faturasını etkilemez (önceki sipariş sonra ödense bile). Misafir
 * gölge kullanıcının profili yazılmaz; oturumlu kullanıcının profili yalnız
 * öneri olarak güncellenir. Snapshot'ı olmayan legacy sipariş profile düşer.
 * Ödeme sağlayıcısı, e-belge gönderimi ve fatura e-postası sahte.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: () => {}
}));
vi.mock('@/lib/accounting/email', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/accounting/email')>()),
  sendInvoiceEmail: vi.fn(async () => undefined)
}));
vi.mock('@/lib/accounting/einvoice/submit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/accounting/einvoice/submit')>()),
  submitInvoiceToGib: vi.fn(async () => undefined)
}));
const createCheckoutSession = vi.fn(async () => ({
  provider: 'iyzico' as const,
  sessionId: `test-session-${Math.random().toString(36).slice(2)}`,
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

const BILLING_A = {
  isCorporate: true,
  companyName: 'Alıcı A Ltd',
  taxNumber: '1234567890',
  taxOffice: 'Kadıköy VD',
  billingAddress: 'A Sokak No 1, Kadıköy / İstanbul'
};
const BILLING_B = {
  isCorporate: false,
  companyName: undefined,
  taxNumber: undefined,
  taxOffice: undefined,
  billingAddress: 'B Caddesi No 2, Çankaya / Ankara'
};

suite('sipariş fatura snapshot (gerçek PostgreSQL)', () => {
  let admin: PrismaClient;
  const tag = `obs${Date.now()}`;
  let ids: {
    member: string;
    memberUid: string;
    memberEmail: string;
    paidSlug: string;
    paidType: string;
    paid2Slug: string;
    paid2Type: string;
  };

  async function pay(orderId: string) {
    await admin.order.update({
      where: { id: orderId },
      data: { status: 'paid', paidAt: new Date(), paymentId: `pay-${orderId}` }
    });
    const { processOrderAccounting } = await import('@/lib/accounting/fulfillment');
    await processOrderAccounting(orderId);
    return admin.invoice.findFirstOrThrow({ where: { orderId, status: 'issued' } });
  }

  beforeAll(async () => {
    if (/neon\.tech|biletfeed\.com/i.test(url!)) throw new Error('Yalnızca yerel veritabanı');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    admin = new PrismaClient({ datasourceUrl: url });

    const memberUid = `${tag}-uid`;
    const memberEmail = `${tag}-uye@example.test`;
    const member = await admin.user.create({
      data: { firebaseUid: memberUid, email: memberEmail, displayName: 'Üye' }
    });
    const owner = await admin.user.create({
      data: { firebaseUid: `${tag}-owner`, email: `${tag}-owner@example.test`, displayName: 'Org' }
    });
    const organizer = await admin.organizer.create({
      data: {
        slug: `${tag}-org`,
        name: 'Snapshot Org',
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
    const city = await admin.city.create({ data: { slug: `${tag}-city`, name: 'Snapshot City' } });
    const category = await admin.category.create({ data: { slug: `${tag}-cat`, name: 'Snapshot Cat' } });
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
    const paid = await admin.event.create({ data: { ...base, slug: `${tag}-paid`, title: 'Ücretli 1' } });
    const paid2 = await admin.event.create({ data: { ...base, slug: `${tag}-paid2`, title: 'Ücretli 2' } });
    const paidType = await tt(paid.id, 250);
    const paid2Type = await tt(paid2.id, 100);
    ids = {
      member: member.id,
      memberUid,
      memberEmail,
      paidSlug: paid.slug,
      paidType: paidType.id,
      paid2Slug: paid2.slug,
      paid2Type: paid2Type.id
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

  it('aynı e-postayla iki misafir siparişi: her fatura kendi verisini kullanır (önceki sipariş sonra ödense de)', async () => {
    lockOpen();
    const { createCheckout } = await import('./orders');
    const email = `${tag}-ortak@example.test`;

    const first = await createCheckout({
      eventSlug: ids.paidSlug,
      quantity: 1,
      ticketTypeId: ids.paidType,
      attendeeName: 'Alıcı A',
      attendeeEmail: email,
      attendeePhone: '5550000001',
      billing: BILLING_A
    });
    // Aynı sepet + farklı fatura bilgisi: A'nın bekleyen siparişi yeniden kullanılmaz.
    const second = await createCheckout({
      eventSlug: ids.paidSlug,
      quantity: 1,
      ticketTypeId: ids.paidType,
      attendeeName: 'Alıcı B',
      attendeeEmail: email,
      attendeePhone: '5550000002',
      billing: BILLING_B
    });
    expect(first.status).toBe('pending');
    expect(second.status).toBe('pending');
    expect(second.orderId).not.toBe(first.orderId);

    const orders = await admin.order.findMany({
      where: { id: { in: [first.orderId, second.orderId] } },
      select: { userId: true, billingSnapshot: true, id: true }
    });
    expect(new Set(orders.map((o) => o.userId)).size).toBe(1);
    const guestId = orders[0]!.userId;
    // Misafir gölge kullanıcının profili yazılmaz.
    expect(await admin.userBillingProfile.count({ where: { userId: guestId } })).toBe(0);

    // Sonraki sipariş önce, önceki sipariş sonra ödenir.
    const invoiceB = await pay(second.orderId);
    const invoiceA = await pay(first.orderId);

    expect(invoiceA.buyerName).toBe('Alıcı A Ltd');
    expect(invoiceA.buyerTaxNumber).toBe('1234567890');
    expect(invoiceA.buyerTaxOffice).toBe('Kadıköy VD');
    expect(invoiceA.buyerAddress).toBe(BILLING_A.billingAddress);

    expect(invoiceB.buyerName).toBe('Alıcı B');
    expect(invoiceB.buyerTaxNumber).toBeNull();
    expect(invoiceB.buyerTaxOffice).toBeNull();
    expect(invoiceB.buyerAddress).toBe(BILLING_B.billingAddress);
  }, 30_000);

  it('aynı sepet ve aynı fatura bilgisi: bekleyen sipariş yeniden kullanılır', async () => {
    lockOpen();
    const { createCheckout } = await import('./orders');
    const email = `${tag}-tekrar@example.test`;
    const input = {
      eventSlug: ids.paid2Slug,
      quantity: 1,
      ticketTypeId: ids.paid2Type,
      attendeeName: 'Tekrar',
      attendeeEmail: email,
      attendeePhone: '5550000003',
      billing: BILLING_B
    };
    const first = await createCheckout(input);
    const again = await createCheckout(input);
    expect(again.orderId).toBe(first.orderId);
  }, 30_000);

  it('snapshot’ı olmayan legacy sipariş kullanıcı fatura profiline düşer', async () => {
    lockOpen();
    const legacyUser = await admin.user.create({
      data: { firebaseUid: `${tag}-legacy`, email: `${tag}-legacy@example.test`, displayName: 'Legacy' }
    });
    await admin.userBillingProfile.create({
      data: {
        userId: legacyUser.id,
        isCorporate: true,
        companyName: 'Legacy AŞ',
        taxNumber: '1111111111',
        taxOffice: 'Legacy VD',
        billingAddress: 'Legacy Adresi, Beşiktaş / İstanbul'
      }
    });
    const event = await admin.event.findUniqueOrThrow({ where: { slug: ids.paidSlug } });
    const legacy = await admin.order.create({
      data: {
        userId: legacyUser.id,
        eventId: event.id,
        organizerId: event.organizerId,
        subtotal: 250,
        total: 250,
        status: 'pending',
        paymentProvider: 'iyzico',
        attendeeName: 'Legacy Kişi',
        attendeeEmail: `${tag}-legacy@example.test`,
        items: { create: [{ ticketTypeId: ids.paidType, quantity: 1, unitPrice: 250 }] }
      }
    });
    expect(legacy.billingSnapshot).toBeNull();

    const invoice = await pay(legacy.id);
    expect(invoice.buyerName).toBe('Legacy AŞ');
    expect(invoice.buyerTaxNumber).toBe('1111111111');
    expect(invoice.buyerTaxOffice).toBe('Legacy VD');
    expect(invoice.buyerAddress).toBe('Legacy Adresi, Beşiktaş / İstanbul');
  }, 30_000);

  it('oturumlu kullanıcı: profil öneri olarak güncellenir, fatura sipariş snapshot’ından kesilir', async () => {
    lockOpen();
    const { createCheckout } = await import('./orders');
    const order = await createCheckout({
      firebaseUid: ids.memberUid,
      eventSlug: ids.paidSlug,
      quantity: 2,
      ticketTypeId: ids.paidType,
      attendeeName: 'Üye',
      attendeeEmail: ids.memberEmail,
      attendeePhone: '5550000004',
      billing: BILLING_A
    });
    const profileAfterA = await admin.userBillingProfile.findUniqueOrThrow({
      where: { userId: ids.member }
    });
    expect(profileAfterA.companyName).toBe('Alıcı A Ltd');

    // Ödeme öncesi kullanıcı başka bir siparişte profili B ile günceller.
    await createCheckout({
      firebaseUid: ids.memberUid,
      eventSlug: ids.paid2Slug,
      quantity: 1,
      ticketTypeId: ids.paid2Type,
      attendeeName: 'Üye',
      attendeeEmail: ids.memberEmail,
      attendeePhone: '5550000004',
      billing: BILLING_B
    });
    const profileAfterB = await admin.userBillingProfile.findUniqueOrThrow({
      where: { userId: ids.member }
    });
    expect(profileAfterB.isCorporate).toBe(false);
    expect(profileAfterB.billingAddress).toBe(BILLING_B.billingAddress);

    const invoice = await pay(order.orderId);
    expect(invoice.buyerName).toBe('Alıcı A Ltd');
    expect(invoice.buyerTaxNumber).toBe('1234567890');
    expect(invoice.buyerAddress).toBe(BILLING_A.billingAddress);
  }, 30_000);

  it('sepet: her siparişe snapshot yazılır, misafir profili yazılmaz, fatura snapshot’tan kesilir', async () => {
    lockOpen();
    const { createCartCheckout } = await import('./cart-checkout');
    const email = `${tag}-sepet@example.test`;
    const result = await createCartCheckout({
      items: [
        { eventSlug: ids.paidSlug, quantity: 1, ticketTypeId: ids.paidType },
        { eventSlug: ids.paid2Slug, quantity: 1, ticketTypeId: ids.paid2Type }
      ],
      attendeeName: 'Sepet Alıcı',
      attendeeEmail: email,
      attendeePhone: '5550000005',
      billing: BILLING_A
    });
    expect(result.orderIds).toHaveLength(2);
    const orders = await admin.order.findMany({ where: { id: { in: result.orderIds } } });
    for (const o of orders) {
      expect(o.billingSnapshot).toMatchObject({
        v: 1,
        isCorporate: true,
        companyName: 'Alıcı A Ltd',
        taxNumber: '1234567890',
        taxOffice: 'Kadıköy VD',
        billingAddress: BILLING_A.billingAddress
      });
    }
    expect(await admin.userBillingProfile.count({ where: { userId: orders[0]!.userId } })).toBe(0);

    // Aynı e-postayla başka bir misafir sepeti farklı bilgiyle açılır; ilk sepetin faturası etkilenmez.
    await createCartCheckout({
      items: [{ eventSlug: ids.paid2Slug, quantity: 2, ticketTypeId: ids.paid2Type }],
      attendeeName: 'Diğer Alıcı',
      attendeeEmail: email,
      attendeePhone: '5550000006',
      billing: BILLING_B
    });

    for (const id of result.orderIds) {
      const invoice = await pay(id);
      expect(invoice.buyerName).toBe('Alıcı A Ltd');
      expect(invoice.buyerTaxNumber).toBe('1234567890');
      expect(invoice.buyerAddress).toBe(BILLING_A.billingAddress);
    }
  }, 30_000);

  it('ücretsiz sipariş fatura bilgisi olmadan boş bireysel snapshot alır (legacy sayılmaz)', async () => {
    lockOpen();
    const event = await admin.event.findUniqueOrThrow({ where: { slug: ids.paidSlug } });
    const freeType = await admin.ticketType.create({
      data: {
        eventId: event.id,
        name: 'Davetli',
        price: 0,
        quantity: 10,
        capacity: 10,
        saleStartDate: new Date(Date.now() - 864e5),
        saleEndDate: event.startDate
      }
    });
    const { fulfillFreeOrder } = await import('./orders');
    const orderId = await fulfillFreeOrder({
      userId: ids.member,
      eventId: event.id,
      organizerId: event.organizerId,
      lines: [{ ticketTypeId: freeType.id, name: 'Davetli', unitPrice: 0, quantity: 1 }],
      attendeeName: 'Üye',
      attendeeEmail: ids.memberEmail,
      attendeePhone: '5550000004'
    });
    const order = await admin.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(order.billingSnapshot).toEqual({
      v: 1,
      isCorporate: false,
      companyName: null,
      taxOffice: null,
      taxNumber: null,
      billingAddress: null
    });
  }, 30_000);
});
