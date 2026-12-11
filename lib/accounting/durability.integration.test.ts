/**
 * RC muhasebe dayanıklılığı — gerçek PostgreSQL entegrasyon testleri.
 *
 * Varsayılan `npm test`'te ATLANIR. Yalnızca yerel/izole veritabanıyla:
 *   DB_INTEGRATION_URL=postgresql://... DATABASE_URL=$DB_INTEGRATION_URL npm run test:integration
 *
 * Gerçek Paraşüt/GİB/PSP/e-posta çağrısı YOKTUR: e-belge kanalı `mock` (yerel
 * simülasyon) veya sayan sahte bağımlılık; PSP sahte; RESEND_API_KEY boş.
 * Kısmi tekil indeksler `prisma db push` ile oluşmadığı için migration
 * 20261212000200'deki idempotent indeks bloğu test başında çalıştırılır.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { PaymentProvider } from '@/lib/payments/types';

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: () => {}
}));

const url = process.env.DB_INTEGRATION_URL;
const enabled = Boolean(url) && process.env.DATABASE_URL === url;
const suite = enabled ? describe : describe.skip;

const MIGRATION = path.resolve(
  __dirname,
  '../../prisma/migrations/20261212000200_accounting_durability/migration.sql'
);

function dedupeIndexBlock(): string {
  const sql = readFileSync(MIGRATION, 'utf8');
  const start = sql.indexOf('-- BEGIN accounting-dedupe-indexes');
  const end = sql.indexOf('-- END accounting-dedupe-indexes');
  if (start < 0 || end < 0) throw new Error('migration indeks bloğu bulunamadı');
  return sql.slice(start, end);
}

suite('RC muhasebe dayanıklılığı (gerçek PostgreSQL)', () => {
  let admin: PrismaClient;
  const tag = `acc${Date.now()}`;
  let base: { user: string; organizer: string; event: string };
  let seq = 0;

  beforeAll(async () => {
    if (/neon\.tech|biletfeed\.com/i.test(url!)) throw new Error('Yalnızca yerel veritabanı');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    admin = new PrismaClient({ datasourceUrl: url });
    await admin.$executeRawUnsafe(dedupeIndexBlock());
    const user = await admin.user.create({
      data: { firebaseUid: `${tag}-uid`, email: `${tag}@example.test`, displayName: 'ACC' }
    });
    const organizer = await admin.organizer.create({
      data: { slug: `${tag}-org`, name: 'ACC Org', description: 'x', ownerId: user.id }
    });
    const city = await admin.city.create({ data: { slug: `${tag}-city`, name: 'ACC City' } });
    const category = await admin.category.create({ data: { slug: `${tag}-cat`, name: 'ACC Cat' } });
    const start = new Date(Date.now() + 7 * 864e5);
    const event = await admin.event.create({
      data: {
        slug: `${tag}-event`, title: 'ACC Event', description: 'x',
        organizerId: organizer.id, cityId: city.id, categoryId: category.id,
        coverImage: 'https://example.test/c.jpg', startDate: start,
        endDate: new Date(start.getTime() + 3 * 36e5), status: 'published'
      }
    });
    base = { user: user.id, organizer: organizer.id, event: event.id };
  });

  afterEach(async () => {
    const { __setAccountingJobDepsForTests } = await import('./jobs');
    const { __setRefundProviderResolverForTests } = await import('@/lib/payments/refunds');
    __setAccountingJobDepsForTests(null);
    __setRefundProviderResolverForTests(null);
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await admin?.$disconnect();
  });

  function stubSafeEnv() {
    vi.stubEnv('EINVOICE_PROVIDER', 'mock');
    vi.stubEnv('EINVOICE_ENABLED', '');
    vi.stubEnv('RESEND_API_KEY', '');
  }

  /** Sayan sahte e-belge: gerçek sağlayıcı çağrılmaz */
  function countingSubmit(impl?: () => Promise<{ ok: boolean; status: string; error?: string }>) {
    const calls: string[] = [];
    return {
      calls,
      submitInvoice: async (p: { invoiceId: string }) => {
        calls.push(p.invoiceId);
        return impl ? impl() : { ok: true, status: 'accepted' };
      }
    };
  }

  const noEmail = async () => ({ status: 'sent' });

  async function ticketType(capacity = 100, price = 100) {
    return admin.ticketType.create({
      data: {
        eventId: base.event, name: `Genel ${++seq}`, price, quantity: capacity, capacity,
        saleStartDate: new Date(Date.now() - 864e5), saleEndDate: new Date(Date.now() + 6 * 864e5)
      }
    });
  }

  async function paidOrder(quantity = 1, price = 100) {
    const tt = await ticketType(100, price);
    const order = await admin.order.create({
      data: {
        userId: base.user, eventId: base.event, organizerId: base.organizer,
        subtotal: price * quantity, total: price * quantity, commission: 6 * quantity,
        paymentProvider: 'iyzico', status: 'pending', paymentSessionId: `tok-${++seq}`,
        expiresAt: new Date(Date.now() + 15 * 60e3),
        items: { create: { ticketTypeId: tt.id, quantity, unitPrice: price } }
      }
    });
    await admin.transaction.create({
      data: { orderId: order.id, organizerId: base.organizer, amount: order.total, status: 'pending', provider: 'iyzico' }
    });
    const { handleVerifiedPayment } = await import('@/lib/payments/captures');
    const res = await handleVerifiedPayment({
      provider: 'iyzico',
      verified: { orderId: order.id, providerPaymentId: `${tag}-p${++seq}`, amount: order.total, currency: 'TRY' }
    });
    expect(res.outcome).toBe('fulfilled');
    return order;
  }

  /** Ödeme akışını atlayan doğrudan paid sipariş (numaralandırma yük testi için) */
  async function bareOrder() {
    return admin.order.create({
      data: {
        userId: base.user, eventId: base.event, organizerId: base.organizer,
        subtotal: 50, total: 50, paymentProvider: 'iyzico', status: 'paid', paidAt: new Date(),
        paymentId: `${tag}-bare${++seq}`
      }
    });
  }

  function saleInput(orderId: string, total = 50) {
    return {
      orderId, userId: base.user, buyerName: 'ACC', totalGross: total,
      lines: [{ description: 'Bilet', quantity: 1, unitPriceGross: total }]
    };
  }

  async function saleJob(orderId: string) {
    return admin.accountingJob.findUniqueOrThrow({ where: { dedupeKey: `sale:${orderId}` } });
  }

  function fakePsp() {
    const calls: unknown[] = [];
    const provider: PaymentProvider = {
      name: 'iyzico',
      isConfigured: () => true,
      createCheckoutSession: async () => { throw new Error('not used'); },
      verifyCallback: async () => { throw new Error('not used'); },
      refundPayment: async (input) => {
        calls.push(input);
        return { ok: true, outcome: 'succeeded', providerRefundId: `r-${calls.length}` };
      }
    };
    return { provider, calls };
  }

  // ── 1) Hata kaydedilir, cron yeniden dener ────────────────────────────

  it('muhasebe hatası iş satırına kaydedilir (tahsilattan ayrı görünür) ve cron idempotent yeniden dener', async () => {
    stubSafeEnv();
    const { runAccountingJob, runAccountingSweep, __setAccountingJobDepsForTests } = await import('./jobs');
    const sub = countingSubmit();
    let failPayout = true;
    __setAccountingJobDepsForTests({
      submitInvoice: sub.submitInvoice,
      sendInvoiceEmail: noEmail,
      beforeStep: (step) => {
        if (step === 'payout' && failPayout) throw new Error('DB kesintisi (enjekte)');
      }
    });

    const order = await paidOrder();
    // İş, ödeme transaction'ı içinde açıldı
    const queued = await saleJob(order.id);
    expect(queued.status).toBe('pending');

    const first = await runAccountingJob(queued.id);
    expect(first.status).toBe('failed');
    const failed = await saleJob(order.id);
    expect(failed.lastError).toMatch(/DB kesintisi/);
    expect(failed.attempts).toBe(1);
    expect(failed.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    const steps = failed.steps as Record<string, { status: string }>;
    expect(steps.invoice.status).toBe('done');
    expect(steps.einvoice.status).toBe('done');
    expect(steps.payout).toBeUndefined();
    // Tahsilat başarılı, muhasebe başarısız — ayrı ayrı görünür
    const capture = await admin.paymentCapture.findFirstOrThrow({ where: { orderId: order.id } });
    expect(capture.status).toBe('fulfilled');
    const { getFinanceOverview } = await import('@/lib/services/admin-finance');
    const overview = await getFinanceOverview();
    expect(overview.accountingJobs.find((j) => j.orderId === order.id)?.status).toBe('failed');
    expect(overview.summary.accountingJobs.failed ?? 0).toBeGreaterThanOrEqual(1);

    // Vadesi gelmeden cron çalıştırmaz
    const early = await runAccountingSweep({ now: new Date(), orderIds: [order.id] });
    expect((await saleJob(order.id)).attempts).toBe(1);
    expect(early.ran).toBe(0);

    failPayout = false;
    const later = new Date(failed.nextAttemptAt.getTime() + 1000);
    await runAccountingSweep({ now: later, orderIds: [order.id] });
    const done = await saleJob(order.id);
    expect(done.status).toBe('succeeded');
    expect(done.attempts).toBe(2);
    expect(await admin.invoice.count({ where: { orderId: order.id } })).toBe(1);
    expect(await admin.organizerPayout.count({ where: { orderId: order.id } })).toBe(1);
    expect(await admin.revenueRecognition.count({ where: { orderId: order.id } })).toBe(1);
    expect(await admin.paymentReconciliation.count({ where: { orderId: order.id } })).toBe(1);
    // e-belge tekrar gönderilmedi
    expect(sub.calls).toHaveLength(1);
  }, 60_000);

  it('cron, işi hiç açılmamış (eski akış) ödenmiş siparişi bulur ve muhasebeleştirir', async () => {
    stubSafeEnv();
    const { runAccountingSweep, __setAccountingJobDepsForTests } = await import('./jobs');
    __setAccountingJobDepsForTests({ submitInvoice: countingSubmit().submitInvoice, sendInvoiceEmail: noEmail });
    const order = await paidOrder();
    await admin.accountingJob.deleteMany({ where: { orderId: order.id } });
    const r = await runAccountingSweep({ now: new Date(), orderIds: [order.id] });
    expect(r.enqueuedSale).toBe(1);
    expect((await saleJob(order.id)).status).toBe('succeeded');
    expect(await admin.invoice.count({ where: { orderId: order.id } })).toBe(1);
  }, 60_000);

  // ── 2) Eşzamanlı fatura → tek fatura ─────────────────────────────────

  it('eşzamanlı fatura oluşturma tek satış faturası üretir; DB ikinci aktif faturayı reddeder', async () => {
    stubSafeEnv();
    const { createSaleInvoice } = await import('./invoice');
    const order = await bareOrder();
    const results = await Promise.all(Array.from({ length: 6 }, () => createSaleInvoice(saleInput(order.id))));
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(await admin.invoice.count({ where: { orderId: order.id } })).toBe(1);

    // Uygulama kontrolünü atlayan doğrudan INSERT de reddedilir (kısmi tekil indeks)
    await expect(
      admin.invoice.create({
        data: {
          orderId: order.id, userId: base.user, invoiceNumber: `${tag}-DUP`, type: 'e_arsiv', status: 'issued',
          buyerName: 'X', subtotalNet: 1, vatRate: 20, vatAmount: 0.2, totalGross: 1.2
        }
      })
    ).rejects.toMatchObject({ code: 'P2002' });
  }, 60_000);

  it('eşzamanlı muhasebe işi çalıştırma: tek fatura, tek hakediş, tek e-belge gönderimi', async () => {
    stubSafeEnv();
    const { runSaleAccountingNow, __setAccountingJobDepsForTests } = await import('./jobs');
    const sub = countingSubmit();
    __setAccountingJobDepsForTests({ submitInvoice: sub.submitInvoice, sendInvoiceEmail: noEmail });
    const order = await paidOrder();
    const runs = await Promise.all(Array.from({ length: 4 }, () => runSaleAccountingNow(order.id)));
    expect(runs.filter((r) => r?.status === 'succeeded')).toHaveLength(1);
    expect(await admin.invoice.count({ where: { orderId: order.id } })).toBe(1);
    expect(await admin.organizerPayout.count({ where: { orderId: order.id } })).toBe(1);
    expect(sub.calls).toHaveLength(1);
  }, 60_000);

  // ── 3) Yarışsız numaralandırma ────────────────────────────────────────

  it('eşzamanlı numaralandırma çift numara üretmez ve mevcut en büyük numaradan devam eder', async () => {
    const { allocateInvoiceNumber, createSaleInvoice } = await import('./invoice');
    const { prisma } = await import('@/lib/db/prisma');
    const prefix = `T${String(Date.now()).slice(-7)}`;
    // Mevcut (eski) fatura: sayaç bundan devam etmeli, numarası değişmemeli
    const seed = await bareOrder();
    const legacy = await admin.invoice.create({
      data: {
        orderId: seed.id, userId: base.user, invoiceNumber: `${prefix}000041`, type: 'e_arsiv', status: 'issued',
        buyerName: 'Eski', subtotalNet: 1, vatRate: 20, vatAmount: 0.2, totalGross: 1.2
      }
    });
    const numbers = await Promise.all(
      Array.from({ length: 25 }, () => prisma.$transaction((tx) => allocateInvoiceNumber(tx, prefix)))
    );
    expect(new Set(numbers).size).toBe(25);
    const seqs = numbers.map((n) => Number(n.slice(prefix.length))).sort((a, b) => a - b);
    expect(seqs[0]).toBe(42);
    expect(seqs[24]).toBe(66);
    expect((await admin.invoice.findUniqueOrThrow({ where: { id: legacy.id } })).invoiceNumber).toBe(`${prefix}000041`);

    // Geri alınan transaction sayacı da geri alır (boşluk yok)
    await expect(
      prisma.$transaction(async (tx) => {
        await allocateInvoiceNumber(tx, prefix);
        throw new Error('geri al');
      })
    ).rejects.toThrow('geri al');
    const next = await prisma.$transaction((tx) => allocateInvoiceNumber(tx, prefix));
    expect(next).toBe(`${prefix}000067`);

    // Gerçek önekle 15 farklı siparişe eşzamanlı fatura: hepsi farklı numara
    const orders = await Promise.all(Array.from({ length: 15 }, () => bareOrder()));
    const invoices = await Promise.all(orders.map((o) => createSaleInvoice(saleInput(o.id))));
    expect(new Set(invoices.map((i) => i.invoiceNumber)).size).toBe(15);
  }, 60_000);

  // ── 4) Sağlayıcı sonucu bilinmiyorsa yeniden denenmez ─────────────────

  it('e-belge sonucu bilinmiyorsa (istisna/zaman aşımı) sağlayıcı yeniden çağrılmaz; iş manual_review', async () => {
    stubSafeEnv();
    const { runSaleAccountingNow, runAccountingSweep, __setAccountingJobDepsForTests } = await import('./jobs');
    const sub = countingSubmit(async () => {
      throw new Error('ETIMEDOUT (enjekte)');
    });
    __setAccountingJobDepsForTests({ submitInvoice: sub.submitInvoice, sendInvoiceEmail: noEmail });
    const order = await paidOrder();
    const r = await runSaleAccountingNow(order.id);
    expect(r?.status).toBe('manual_review');
    const job = await saleJob(order.id);
    expect(job.manualReviewReason).toMatch(/einvoice_unknown/);
    const steps = job.steps as Record<string, { status: string }>;
    expect(steps.einvoice.status).toBe('unknown');
    // İç adımlar yine tamamlandı (hakediş/gelir/mutabakat)
    expect(steps.payout.status).toBe('done');
    expect(await admin.organizerPayout.count({ where: { orderId: order.id } })).toBe(1);
    // e-posta "fatura" olarak gitmedi
    expect(steps.email.status).toBe('skipped');

    await runAccountingSweep({ now: new Date(Date.now() + 7 * 864e5), orderIds: [order.id] });
    await runSaleAccountingNow(order.id);
    expect(sub.calls).toHaveLength(1);
    expect((await saleJob(order.id)).status).toBe('manual_review');
  }, 60_000);

  it('süreç e-belge çağrısı sırasında düştüyse (started kaldı) bayat iş geri alınır ama sağlayıcı çağrılmaz', async () => {
    stubSafeEnv();
    const { runAccountingSweep, __setAccountingJobDepsForTests } = await import('./jobs');
    const sub = countingSubmit();
    __setAccountingJobDepsForTests({ submitInvoice: sub.submitInvoice, sendInvoiceEmail: noEmail });
    const order = await paidOrder();
    const { createSaleInvoice } = await import('./invoice');
    const inv = await createSaleInvoice(saleInput(order.id, 100));
    const crashedAt = new Date(Date.now() - 60 * 60e3);
    await admin.accountingJob.update({
      where: { dedupeKey: `sale:${order.id}` },
      data: {
        status: 'processing', lockedAt: crashedAt, attempts: 1, invoiceId: inv.id,
        steps: {
          invoice: { status: 'done', at: crashedAt.toISOString(), invoiceId: inv.id },
          einvoice: { status: 'started', at: crashedAt.toISOString() }
        }
      }
    });
    await runAccountingSweep({ now: new Date(), orderIds: [order.id] });
    const job = await saleJob(order.id);
    expect(job.status).toBe('manual_review');
    expect(job.manualReviewReason).toMatch(/einvoice_result_unknown/);
    expect((job.steps as Record<string, { status: string }>).einvoice.status).toBe('unknown');
    expect(sub.calls).toHaveLength(0);
    expect(await admin.organizerPayout.count({ where: { orderId: order.id } })).toBe(1);
  }, 60_000);

  // ── 5) İade faturası çoğaltılmaz ──────────────────────────────────────

  it('iade faturası iade başına tektir (eşzamanlı çalıştırma + cron); tam iadede orijinal iptal, hakediş iptal', async () => {
    stubSafeEnv();
    const { runSaleAccountingNow, runRefundAccountingNow, runAccountingSweep, __setAccountingJobDepsForTests } =
      await import('./jobs');
    const sub = countingSubmit();
    const cancels: string[] = [];
    __setAccountingJobDepsForTests({
      submitInvoice: sub.submitInvoice,
      sendInvoiceEmail: noEmail,
      cancelInvoice: async (p) => {
        cancels.push(p.invoiceId);
        await admin.invoice.update({ where: { id: p.invoiceId }, data: { status: 'cancelled', cancelledAt: new Date() } });
        return { ok: true };
      }
    });
    const { __setRefundProviderResolverForTests } = await import('@/lib/payments/refunds');
    const psp = fakePsp();
    __setRefundProviderResolverForTests(() => psp.provider);

    const order = await paidOrder(2);
    expect((await runSaleAccountingNow(order.id))?.status).toBe('succeeded');
    const original = await admin.invoice.findFirstOrThrow({ where: { orderId: order.id, type: { not: 'credit_note' } } });

    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const r = await processOrderRefund({ orderId: order.id, reason: 'test' });
    expect(r).toMatchObject({ ok: true, outcome: 'succeeded' });
    // İade muhasebesi işi iade transaction'ında açıldı
    const refundJob = await admin.accountingJob.findUniqueOrThrow({ where: { dedupeKey: `refund:${r.refundId}` } });
    expect(refundJob.status).toBe('pending');

    const refundRef = { id: r.refundId!, orderId: order.id };
    await Promise.all([runRefundAccountingNow(refundRef), runRefundAccountingNow(refundRef), runRefundAccountingNow(refundRef)]);
    await runAccountingSweep({ now: new Date(Date.now() + 864e5), orderIds: [order.id] });

    const credits = await admin.invoice.findMany({ where: { orderId: order.id, type: 'credit_note' } });
    expect(credits).toHaveLength(1);
    expect(credits[0]!.refundId).toBe(r.refundId);
    expect(credits[0]!.totalGross).toBeCloseTo(-200, 2);
    expect((await admin.accountingJob.findUniqueOrThrow({ where: { id: refundJob.id } })).status).toBe('succeeded');
    expect(cancels).toEqual([original.id]);
    expect((await admin.organizerPayout.findFirstOrThrow({ where: { orderId: order.id } })).status).toBe('cancelled');
    expect((await admin.revenueRecognition.findFirstOrThrow({ where: { orderId: order.id } })).status).toBe('reversed');
    // satış + iade faturası e-belgesi: toplam 2 gönderim
    expect(sub.calls).toHaveLength(2);

    // Doğrudan eşzamanlı çağrı ve DB düzeyi: aynı iade için ikinci belge yok
    const { createCreditNoteForRefund } = await import('./invoice');
    const again = await Promise.all(Array.from({ length: 4 }, () => createCreditNoteForRefund(order.id, { refundId: r.refundId! })));
    expect(new Set(again.map((c) => c?.id ?? null))).toEqual(new Set([credits[0]!.id]));
    await expect(
      admin.invoice.create({
        data: {
          orderId: order.id, userId: base.user, invoiceNumber: `${tag}-CN-DUP`, type: 'credit_note', status: 'issued',
          refundId: r.refundId!, buyerName: 'X', subtotalNet: -1, vatRate: 20, vatAmount: -0.2, totalGross: -1.2
        }
      })
    ).rejects.toMatchObject({ code: 'P2002' });
  }, 60_000);

  it('kısmi iade: iade faturası yalnızca iade tutarı kadar; ikinci kısmi iade ayrı tek belge', async () => {
    stubSafeEnv();
    const { runSaleAccountingNow, runRefundAccountingNow, __setAccountingJobDepsForTests } = await import('./jobs');
    __setAccountingJobDepsForTests({ submitInvoice: countingSubmit().submitInvoice, sendInvoiceEmail: noEmail, cancelInvoice: async () => ({ ok: true }) });
    const { __setRefundProviderResolverForTests } = await import('@/lib/payments/refunds');
    __setRefundProviderResolverForTests(() => fakePsp().provider);

    const order = await paidOrder(2);
    await runSaleAccountingNow(order.id);
    const tickets = await admin.purchasedTicket.findMany({ where: { orderId: order.id }, orderBy: { createdAt: 'asc' } });
    const { processOrderRefund } = await import('@/lib/services/order-refund');
    const r1 = await processOrderRefund({ orderId: order.id, ticketIds: [tickets[0]!.id] });
    expect(r1.ok).toBe(true);
    await runRefundAccountingNow({ id: r1.refundId!, orderId: order.id });
    await runRefundAccountingNow({ id: r1.refundId!, orderId: order.id });
    const c1 = await admin.invoice.findMany({ where: { orderId: order.id, type: 'credit_note' } });
    expect(c1).toHaveLength(1);
    expect(c1[0]!.totalGross).toBeCloseTo(-100, 2);
    // Kısmi iadede hakediş iptal edilmez (mevcut davranış)
    expect((await admin.organizerPayout.findFirstOrThrow({ where: { orderId: order.id } })).status).toBe('scheduled');
  }, 60_000);

  // ── 6) Mock fatura etiketlenir ────────────────────────────────────────

  it('mock e-belge: kayıt einvoice_provider=mock, "Mali belge değil (test)"; müşteri e-postası fatura olarak sunmaz', async () => {
    stubSafeEnv();
    const { runSaleAccountingNow } = await import('./jobs');
    const { describeInvoiceLegalStatus } = await import('./einvoice/legal-status');
    const order = await paidOrder();
    // Varsayılan bağımlılıklar: gerçek submitInvoiceToGib + yerel mock kanal
    const r = await runSaleAccountingNow(order.id);
    expect(r?.status).toBe('succeeded');
    const inv = await admin.invoice.findFirstOrThrow({ where: { orderId: order.id } });
    expect(inv.einvoiceProvider).toBe('mock');
    expect(describeInvoiceLegalStatus(inv)).toMatchObject({
      legalStatus: 'not_fiscal_test',
      legalLabel: 'Mali belge değil (test)',
      isFiscalDocument: false
    });
    const mail = await admin.emailDelivery.findFirstOrThrow({ where: { invoiceId: inv.id } });
    expect(mail.subject).toContain('(mali belge değil)');
    expect(mail.template).toBe('invoice_not_fiscal');

    // Eski kayıt (kolon NULL, mock işareti yok) → doğrulanmadı
    const legacyOrder = await bareOrder();
    const legacy = await admin.invoice.create({
      data: {
        orderId: legacyOrder.id, userId: base.user, invoiceNumber: `${tag}-LEG`, type: 'e_arsiv', status: 'issued',
        buyerName: 'Eski', subtotalNet: 1, vatRate: 20, vatAmount: 0.2, totalGross: 1.2,
        metadata: { einvoice: { provider: 'parasut', status: 'accepted', uuid: 'legacy-uuid' } }
      }
    });
    expect(describeInvoiceLegalStatus(legacy).legalLabel).toBe('Doğrulanmadı');
  }, 60_000);
});
