/**
 * Kapı girişi — iade/okutma yarışı, kombine (gün bazlı) giriş yazımı ve
 * iptal edilmiş etkinlik / seans kapısı (gerçek yerel PostgreSQL).
 *
 * Varsayılan `npm test`'te ATLANIR. Yalnızca yerel/izole veritabanıyla:
 *   DB_INTEGRATION_URL=… DATABASE_URL=… npm run test:integration
 *
 * Gerçek kapı doğrulaması (`validateTicketInput`) çağrılır. İade sahiplenmesi
 * `processOrderRefund` içindeki koşullu yazımın aynısıdır (PSP çağrılmaz).
 * Ödeme sağlayıcısına, e-postaya veya bildirime istek gitmez.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: () => {}
}));
vi.mock('@/lib/accounting/email', () => ({ queueEmail: vi.fn(async () => undefined) }));
vi.mock('@/lib/services/notifications', () => ({ createNotification: vi.fn(async () => undefined) }));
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

suite('kapı girişi: iade yarışı, kombine giriş ve iptal edilmiş etkinlik (gerçek PostgreSQL)', () => {
  let db: PrismaClient;
  /** Kilit beklemesini gözlemek için ayrı bağlantı havuzu */
  let probe: PrismaClient;
  const tag = `eg${Date.now()}`;
  let buyerId: string;
  let orgId: string;
  let cityId: string;
  let categoryId: string;
  const scannerUid = `${tag}-scanner`;

  beforeAll(async () => {
    if (/neon\.tech|biletfeed\.com/i.test(url!)) throw new Error('Yalnızca yerel veritabanı');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    db = new PrismaClient({ datasourceUrl: url });
    probe = new PrismaClient({ datasourceUrl: url });
    const buyer = await db.user.create({
      data: { firebaseUid: `${tag}-buyer`, email: `${tag}-buyer@example.test`, displayName: 'Alıcı' }
    });
    buyerId = buyer.id;
    const owner = await db.user.create({
      data: { firebaseUid: `${tag}-owner`, email: `${tag}-owner@example.test`, displayName: 'Org' }
    });
    const org = await db.organizer.create({
      data: { slug: `${tag}-org`, name: 'Kapı Org', description: 'x', ownerId: owner.id, status: 'approved' }
    });
    orgId = org.id;
    cityId = (await db.city.create({ data: { slug: `${tag}-city`, name: 'Kapı Şehir' } })).id;
    categoryId = (await db.category.create({ data: { slug: `${tag}-cat`, name: 'Kapı Kategori' } })).id;
  });

  afterAll(async () => {
    await db?.$disconnect();
    await probe?.$disconnect();
  });

  let seq = 0;
  async function mkEvent(opts: { seo?: object; startOffsetMs?: number } = {}) {
    const start = new Date(Date.now() + (opts.startOffsetMs ?? 5 * 864e5));
    seq += 1;
    return db.event.create({
      data: {
        slug: `${tag}-ev-${seq}`,
        title: `Kapı Etkinliği ${seq}`,
        description: 'x',
        organizerId: orgId,
        cityId,
        categoryId,
        coverImage: 'https://example.test/c.jpg',
        startDate: start,
        endDate: new Date(start.getTime() + 3 * 36e5),
        status: 'published',
        ...(opts.seo ? { seo: opts.seo } : {})
      }
    });
  }

  async function mkTicketType(eventId: string, name: string) {
    return db.ticketType.create({
      data: {
        eventId,
        name,
        price: 100,
        quantity: 100,
        capacity: 100,
        sold: 10,
        saleStartDate: new Date(Date.now() - 864e5),
        saleEndDate: new Date(Date.now() + 30 * 864e5)
      }
    });
  }

  /** İki seanslı seri + seri boyunca geçerli kombine bilet türü */
  async function mkComboSeries() {
    const seriesId = `${tag}-series-${seq + 1}`;
    const s1 = await mkEvent({ seo: { seriesId, sessionIndex: 0, sessionCount: 2 }, startOffsetMs: 5 * 864e5 });
    const s2 = await mkEvent({ seo: { seriesId, sessionIndex: 1, sessionCount: 2 }, startOffsetMs: 6 * 864e5 });
    const combo = await mkTicketType(s1.id, 'Kombine Bilet');
    return { s1, s2, comboTypeId: combo.id };
  }

  async function mkTicket(eventId: string, ticketTypeId: string, status: 'VALID' | 'REFUNDED' = 'VALID') {
    const { generateTicketCode, generateValidationToken } = await import('@/lib/tickets/sign');
    const order = await db.order.create({
      data: {
        userId: buyerId,
        eventId,
        organizerId: orgId,
        subtotal: 100,
        total: 100,
        paymentProvider: 'mock',
        status: 'paid'
      }
    });
    const created = await db.purchasedTicket.create({
      data: {
        orderId: order.id,
        ticketTypeId,
        ticketCode: generateTicketCode(),
        userId: buyerId,
        eventId,
        validationToken: 'pending',
        status
      }
    });
    return db.purchasedTicket.update({
      where: { id: created.id },
      data: { validationToken: generateValidationToken(created.id, eventId) }
    });
  }

  type T = { id: string; ticketCode: string; validationToken: string };

  async function scanQr(t: T, extra: Record<string, unknown> = {}) {
    const { validateTicketInput } = await import('./ticket-validation');
    const { buildTicketQrPayload } = await import('@/lib/tickets/sign');
    return validateTicketInput({
      qrRaw: buildTicketQrPayload({ ticketId: t.id, ticketCode: t.ticketCode, validationToken: t.validationToken }),
      scannerUid,
      scannerOrganizerId: orgId,
      markUsed: true,
      ...extra
    });
  }

  /** `processOrderRefund` PSP öncesi sahiplenmesinin aynısı (sipariş kilidi + VALID → REFUNDED) */
  async function claimRefund(t: { id: string; orderId: string }): Promise<number> {
    return db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${t.orderId}::uuid FOR UPDATE`;
      const r = await tx.purchasedTicket.updateMany({
        where: { id: t.id, status: 'VALID', deletedAt: null },
        data: { status: 'REFUNDED' }
      });
      return r.count;
    });
  }

  /** Başka bir oturumun satır kilidi beklediği görülene kadar bekler */
  async function waitForLockWaiter(timeoutMs = 10_000) {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      const rows = await probe.$queryRaw<Array<{ n: bigint }>>`
        SELECT count(*)::bigint AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      if (Number(rows[0]?.n ?? 0) > 0) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error('Kilit bekleyen oturum görülmedi');
  }

  /**
   * `mutate` işlemi commit EDİLMEDEN önce okutma başlar; okutma kilitte
   * beklerken işlem commit edilir. Okutmanın sonucu döner.
   */
  async function scanDuringUncommitted(
    mutate: (tx: Parameters<Parameters<PrismaClient['$transaction']>[0]>[0]) => Promise<unknown>,
    scan: () => Promise<{ status: string; message: string }>
  ) {
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    let mutated!: () => void;
    const mutatedP = new Promise<void>((r) => (mutated = r));
    const txDone = db.$transaction(
      async (tx) => {
        await mutate(tx);
        mutated();
        await hold;
      },
      { timeout: 20_000 }
    );
    await mutatedP;
    const scanP = scan();
    let settledEarly = false;
    void scanP.then(() => (settledEarly = true), () => (settledEarly = true));
    try {
      await waitForLockWaiter();
      expect(settledEarly).toBe(false);
    } finally {
      release();
      await txDone;
    }
    return scanP;
  }

  const validCheckIns = (ticketId: string) =>
    db.ticketCheckIn.count({ where: { ticketId, result: 'VALID' } });

  it('REFUNDED kombine bilet kapıda reddedilir ve REFUNDED kalır', async () => {
    const { s1, s2, comboTypeId } = await mkComboSeries();
    const t = await mkTicket(s1.id, comboTypeId, 'REFUNDED');
    for (const gate of [s1.id, s2.id]) {
      const r = await scanQr(t, { gateEventId: gate });
      expect(r.status).toBe('REFUNDED');
    }
    const fresh = await db.purchasedTicket.findUniqueOrThrow({ where: { id: t.id } });
    expect(fresh.status).toBe('REFUNDED');
    expect(fresh.entryCount).toBe(0);
    expect(await validCheckIns(t.id)).toBe(0);
  }, 30_000);

  it('kombine bilet okutma sırasında iade sahiplenilirse: giriş yok, REFUNDED → USED üzerine yazılmaz', async () => {
    const { s1, s2, comboTypeId } = await mkComboSeries();
    const t = await mkTicket(s1.id, comboTypeId);
    // 1. gün girişi yapılmış; 2. gün okutması tamamlanırsa bilet USED olurdu
    expect((await scanQr(t, { gateEventId: s1.id })).status).toBe('VALID');

    const r = await scanDuringUncommitted(
      (tx) =>
        tx.purchasedTicket.updateMany({
          where: { id: t.id, status: 'VALID', deletedAt: null },
          data: { status: 'REFUNDED' }
        }),
      () => scanQr(t, { gateEventId: s2.id })
    );
    expect(r.status).toBe('REFUNDED');
    const fresh = await db.purchasedTicket.findUniqueOrThrow({ where: { id: t.id } });
    expect(fresh.status).toBe('REFUNDED');
    expect(fresh.entryCount).toBe(1);
    expect(await db.ticketCheckIn.count({ where: { ticketId: t.id, eventId: s2.id, result: 'VALID' } })).toBe(0);
  }, 30_000);

  it('eşzamanlı iade sahiplenmesi + okutma (tekli bilet) → tam olarak bir sonuç', async () => {
    const ev = await mkEvent();
    const tt = await mkTicketType(ev.id, 'Genel');
    for (let i = 0; i < 6; i++) {
      const t = await mkTicket(ev.id, tt.id);
      const [refunded, scan] = await Promise.all([claimRefund(t), scanQr(t)]);
      const fresh = await db.purchasedTicket.findUniqueOrThrow({ where: { id: t.id } });
      const entries = await validCheckIns(t.id);
      if (refunded === 1) {
        expect(scan.status).toBe('REFUNDED');
        expect(fresh.status).toBe('REFUNDED');
        expect(fresh.entryCount).toBe(0);
        expect(entries).toBe(0);
      } else {
        expect(refunded).toBe(0);
        expect(scan.status).toBe('VALID');
        expect(fresh.status).toBe('USED');
        expect(fresh.entryCount).toBe(1);
        expect(entries).toBe(1);
      }
    }
  }, 60_000);

  it('eşzamanlı iade sahiplenmesi + kombine son gün okutması → tam olarak bir sonuç', async () => {
    for (let i = 0; i < 4; i++) {
      const { s1, s2, comboTypeId } = await mkComboSeries();
      const t = await mkTicket(s1.id, comboTypeId);
      expect((await scanQr(t, { gateEventId: s1.id })).status).toBe('VALID');
      const [refunded, scan] = await Promise.all([claimRefund(t), scanQr(t, { gateEventId: s2.id })]);
      const fresh = await db.purchasedTicket.findUniqueOrThrow({ where: { id: t.id } });
      const day2 = await db.ticketCheckIn.count({ where: { ticketId: t.id, eventId: s2.id, result: 'VALID' } });
      if (refunded === 1) {
        expect(scan.status).toBe('REFUNDED');
        expect(fresh.status).toBe('REFUNDED');
        expect(fresh.entryCount).toBe(1);
        expect(day2).toBe(0);
      } else {
        expect(refunded).toBe(0);
        expect(scan.status).toBe('VALID');
        expect(fresh.status).toBe('USED');
        expect(fresh.entryCount).toBe(2);
        expect(day2).toBe(1);
      }
    }
  }, 60_000);

  // ── İptal edilmiş etkinlik ───────────────────────────────────────────────

  async function scanCode(code: string, extra: Record<string, unknown> = {}) {
    const { validateTicketInput } = await import('./ticket-validation');
    return validateTicketInput({ ticketCode: code, scannerUid, scannerOrganizerId: orgId, markUsed: true, ...extra });
  }

  async function expectUntouched(ticketId: string) {
    const fresh = await db.purchasedTicket.findUniqueOrThrow({ where: { id: ticketId } });
    expect(fresh.status).toBe('VALID');
    expect(fresh.entryCount).toBe(0);
    expect(fresh.scannedAt).toBeNull();
    expect(fresh.deletedAt).toBeNull();
    expect(await validCheckIns(ticketId)).toBe(0);
  }

  it('iptal edilmiş etkinlik: QR ve manuel bilet kodu reddedilir (kontrol ve giriş), bilet satırı değişmez', async () => {
    const { EVENT_CANCELLED_MESSAGE } = await import('@/lib/tickets/entry-gate');
    const { updateOrganizerEventStatus } = await import('./organizer-events');
    const ev = await mkEvent();
    const tt = await mkTicketType(ev.id, 'Genel');
    const a = await mkTicket(ev.id, tt.id);
    const b = await mkTicket(ev.id, tt.id);
    // Gerçek organizatör iptal akışı
    await updateOrganizerEventStatus(orgId, ev.id, 'cancelled', null);

    for (const r of [
      await scanQr(a),
      await scanQr(a, { markUsed: false }),
      await scanCode(b.ticketCode),
      await scanCode(b.ticketCode, { markUsed: false })
    ]) {
      expect(r.status).toBe('CANCELLED');
      expect(r.message).toBe(EVENT_CANCELLED_MESSAGE);
    }
    await expectUntouched(a.id);
    await expectUntouched(b.id);
    expect(await db.ticketCheckIn.count({ where: { ticketId: a.id, result: 'CANCELLED' } })).toBe(2);
  }, 30_000);

  it('ertelenen etkinlik iptal değildir: QR ve manuel kod ile giriş verilir', async () => {
    const { recordEventScheduleChange } = await import('./organizer-events');
    const ev = await mkEvent();
    const tt = await mkTicketType(ev.id, 'Genel');
    const a = await mkTicket(ev.id, tt.id);
    const b = await mkTicket(ev.id, tt.id);
    const later = { startDate: new Date(ev.startDate.getTime() + 14 * 864e5), endDate: new Date(ev.endDate.getTime() + 14 * 864e5) };
    const after = await db.event.update({ where: { id: ev.id }, data: later });
    await recordEventScheduleChange({ eventId: ev.id, actorUserId: null, before: ev, after, dateChanged: true });
    expect(after.status).toBe('published');

    expect((await scanQr(a)).status).toBe('VALID');
    expect((await scanCode(b.ticketCode)).status).toBe('VALID');
    expect((await db.purchasedTicket.findUniqueOrThrow({ where: { id: a.id } })).status).toBe('USED');
  }, 30_000);

  it('kombine bilet: iptal edilen seans yalnız o seansta reddedilir, diğer seans geçerli', async () => {
    const { s1, s2, comboTypeId } = await mkComboSeries();
    const t = await mkTicket(s1.id, comboTypeId);
    await db.event.update({ where: { id: s2.id }, data: { status: 'cancelled' } });

    expect((await scanQr(t, { gateEventId: s2.id })).status).toBe('CANCELLED');
    expect((await scanCode(t.ticketCode, { gateEventId: s2.id })).status).toBe('CANCELLED');
    expect((await scanQr(t, { gateEventId: s1.id })).status).toBe('VALID');
    const fresh = await db.purchasedTicket.findUniqueOrThrow({ where: { id: t.id } });
    expect(fresh.status).toBe('VALID');
    expect(fresh.entryCount).toBe(1);
    expect(await db.ticketCheckIn.count({ where: { ticketId: t.id, eventId: s2.id, result: 'VALID' } })).toBe(0);

    // Biletin bağlı olduğu ilk seans iptal, ikinci seans açık
    const other = await mkComboSeries();
    const u = await mkTicket(other.s1.id, other.comboTypeId);
    await db.event.update({ where: { id: other.s1.id }, data: { status: 'cancelled' } });
    expect((await scanQr(u, { gateEventId: other.s1.id })).status).toBe('CANCELLED');
    expect((await scanQr(u)).status).toBe('CANCELLED');
    expect((await scanQr(u, { gateEventId: other.s2.id })).status).toBe('VALID');
  }, 30_000);

  it('kombine bilet: seri organizatör tarafından iptal edilince tüm seanslarda reddedilir', async () => {
    const { updateOrganizerEventStatus } = await import('./organizer-events');
    const { s1, s2, comboTypeId } = await mkComboSeries();
    const t = await mkTicket(s1.id, comboTypeId);
    await updateOrganizerEventStatus(orgId, s1.id, 'cancelled', null);
    expect((await scanQr(t, { gateEventId: s1.id })).status).toBe('CANCELLED');
    expect((await scanQr(t, { gateEventId: s2.id })).status).toBe('CANCELLED');
    await expectUntouched(t.id);
  }, 30_000);

  it('iptal ile okutma eşzamanlı: okutma iptal commit\'ini bekler ve commit sonrası reddedilir (tekli)', async () => {
    const { EVENT_CANCELLED_MESSAGE } = await import('@/lib/tickets/entry-gate');
    const ev = await mkEvent();
    const tt = await mkTicketType(ev.id, 'Genel');
    const t = await mkTicket(ev.id, tt.id);
    const r = await scanDuringUncommitted(
      (tx) => tx.event.update({ where: { id: ev.id }, data: { status: 'cancelled' } }),
      () => scanQr(t)
    );
    expect(r.status).toBe('CANCELLED');
    expect(r.message).toBe(EVENT_CANCELLED_MESSAGE);
    await expectUntouched(t.id);
  }, 30_000);

  it('iptal ile okutma eşzamanlı: kombine seans iptali commit sonrası okutmayı reddeder', async () => {
    const { s1, s2, comboTypeId } = await mkComboSeries();
    const t = await mkTicket(s1.id, comboTypeId);
    const r = await scanDuringUncommitted(
      (tx) => tx.event.update({ where: { id: s2.id }, data: { status: 'cancelled' } }),
      () => scanQr(t, { gateEventId: s2.id })
    );
    expect(r.status).toBe('CANCELLED');
    const fresh = await db.purchasedTicket.findUniqueOrThrow({ where: { id: t.id } });
    expect(fresh.status).toBe('VALID');
    expect(fresh.entryCount).toBe(0);
    expect(await validCheckIns(t.id)).toBe(0);
  }, 30_000);

  it('iptal edilmiş etkinliğe yeni satın alma: createCheckout ve createCartCheckout reddeder, kayıt yazılmaz', async () => {
    vi.stubEnv('PAYMENT_PROVIDER', 'iyzico');
    vi.stubEnv('PAID_CHECKOUT_ENABLED', '');
    try {
      const { createCheckout } = await import('./orders');
      const { createCartCheckout } = await import('./cart-checkout');
      const { PaidCheckoutDisabledError } = await import('@/lib/payments/sales-lock');
      const ev = await mkEvent();
      const tt = await mkTicketType(ev.id, 'Genel');
      const buyerUid = `${tag}-buyer`;
      const base = {
        firebaseUid: buyerUid,
        attendeeName: 'Alıcı',
        attendeeEmail: `${tag}-buyer@example.test`,
        attendeePhone: '5550000000',
        billing: {
          isCorporate: false,
          companyName: undefined,
          taxNumber: undefined,
          taxOffice: undefined,
          billingAddress: 'Test Mah. 1, Kadıköy / İstanbul'
        }
      };
      const single = () => createCheckout({ ...base, eventSlug: ev.slug, quantity: 1, ticketTypeId: tt.id });
      const cart = () =>
        createCartCheckout({ ...base, items: [{ eventSlug: ev.slug, quantity: 1, ticketTypeId: tt.id }] });

      // Kontrol: yayında etkinlik etkinlik yüklemesini geçer ve yalnız satış kilidinde durur
      await expect(single()).rejects.toBeInstanceOf(PaidCheckoutDisabledError);
      await expect(cart()).rejects.toBeInstanceOf(PaidCheckoutDisabledError);

      await db.event.update({ where: { id: ev.id }, data: { status: 'cancelled' } });
      const ordersBefore = await db.order.count({ where: { eventId: ev.id } });
      await expect(single()).rejects.toThrow('Etkinlik bulunamadı');
      await expect(cart()).rejects.toThrow('Etkinlik bulunamadı');
      expect(await db.order.count({ where: { eventId: ev.id } })).toBe(ordersBefore);
      expect(createCheckoutSession).not.toHaveBeenCalled();
      expect((await db.ticketType.findUniqueOrThrow({ where: { id: tt.id } })).sold).toBe(10);
    } finally {
      vi.unstubAllEnvs();
    }
  }, 30_000);
});
