/**
 * GÖREV 03 — Sağlayıcı mutabakatı entegrasyon testleri (gerçek PostgreSQL,
 * SAHTE raporlama kaynağı). Bu testler iyzico sandbox doğrulaması DEĞİLDİR:
 * sağlayıcı yanıtları resmi doküman örneklerine göre üretilmiş sahte verilerdir.
 *
 * Varsayılan `npm test`'te ATLANIR. Yalnızca yerel/izole veritabanıyla:
 *   DB_INTEGRATION_URL=postgresql://... DATABASE_URL=$DB_INTEGRATION_URL npm run test:integration
 *
 * Testler geçmiş, sabit iş günleri kullanır (her test ayrı gün) → birbirini ve
 * diğer test dosyalarının verisini etkilemez.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { ProviderPaymentDetail, ProviderTx, ProviderTxPage, ReconSource } from './source';
import { ProviderReportingError } from './source';

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
  headers: async () => new Headers()
}));

const url = process.env.DB_INTEGRATION_URL;
const enabled = Boolean(url) && process.env.DATABASE_URL === url;
const suite = enabled ? describe : describe.skip;

// ── Sahte raporlama kaynağı ─────────────────────────────────────────

type FakeOpts = {
  /** gün → sayfalar (her sayfa bir işlem listesi) */
  days?: Record<string, ProviderTx[][]>;
  /** sipariş id → detay */
  details?: Record<string, ProviderPaymentDetail[]>;
  /** "gün:sayfa" → bu çağrıda hata */
  failOnce?: Set<string>;
  /** çağrı başına gecikme (ms) */
  delayMs?: number;
  /** sayfa sayısını çalışma sırasında artır (geç gelen işlem) */
  growAfterFirstPage?: Record<string, ProviderTx[]>;
};

function fakeSource(opts: FakeOpts) {
  const calls: string[] = [];
  const grown = new Set<string>();
  const source: ReconSource = {
    provider: 'iyzico',
    async listTransactions(date, page) {
      calls.push(`list:${date}:${page}`);
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      const key = `${date}:${page}`;
      if (opts.failOnce?.has(key)) {
        opts.failOnce.delete(key);
        throw new ProviderReportingError('TIMEOUT', 'zaman aşımı', true);
      }
      const pages = [...(opts.days?.[date] ?? [])];
      if (opts.growAfterFirstPage?.[date] && (page > 1 || grown.has(date))) {
        pages.push(opts.growAfterFirstPage[date]);
      }
      if (page === 1 && opts.growAfterFirstPage?.[date]) grown.add(date);
      const res: ProviderTxPage = {
        transactions: pages[page - 1] ?? [],
        currentPage: page,
        totalPageCount: pages.length
      };
      return res;
    },
    async paymentDetails(orderId) {
      calls.push(`detail:${orderId}`);
      return opts.details?.[orderId] ?? [];
    }
  };
  return { source, calls };
}

function payTx(p: {
  id: string; paymentId: string; orderId: string; amount: number; date: string; currency?: string;
}): ProviderTx {
  return {
    transactionType: 'PAYMENT',
    transactionId: p.id,
    paymentId: p.paymentId,
    paymentTxId: p.id,
    conversationId: p.orderId,
    basketId: p.orderId,
    amountMinor: p.amount,
    currency: p.currency ?? 'TRY',
    providerStatus: '2',
    afterSettlement: false,
    transactionDate: `${p.date} 14:44:46`
  };
}

function refundTx(p: {
  id: string; paymentId: string; paymentTxId?: string; conversationId: string; amount: number; date: string; type?: string;
}): ProviderTx {
  return {
    transactionType: p.type ?? 'REFUND',
    transactionId: p.id,
    paymentId: p.paymentId,
    paymentTxId: p.paymentTxId ?? null,
    conversationId: p.conversationId,
    basketId: null,
    amountMinor: p.amount,
    currency: 'TRY',
    providerStatus: null,
    afterSettlement: false,
    transactionDate: `${p.date} 15:00:00`
  };
}

/** Test günü: İstanbul öğlen = UTC 09:00 */
const at = (date: string, hhUtc = 9) => new Date(`${date}T${String(hhUtc).padStart(2, '0')}:00:00Z`);

suite('GÖREV 03 sağlayıcı mutabakatı (gerçek PostgreSQL, sahte raporlama)', () => {
  let admin: PrismaClient;
  const tag = `rec${Date.now()}`;
  let base: { user: string; organizer: string; event: string; tt: string };
  let seq = 0;
  let refundCalls = 0;

  beforeAll(async () => {
    if (/neon\.tech|biletfeed\.com/i.test(url!)) throw new Error('Yalnızca yerel veritabanı');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    admin = new PrismaClient({ datasourceUrl: url });
    // Mutabakat tabloları yalnızca bu dosyaya ait; yerel test DB'sinde sıfırlanır
    await admin.$executeRawUnsafe(
      'TRUNCATE provider_recon_findings, provider_recon_checkpoints, provider_recon_runs, provider_transactions, provider_recon_locks'
    );
    // Önceki çalıştırmaların bu dosyaya ait sentetik siparişleri (sabit test günleri çakışmasın)
    await admin.$transaction([
      admin.$executeRawUnsafe(`DELETE FROM purchased_tickets WHERE order_id IN (SELECT o.id FROM orders o JOIN users u ON u.id = o.user_id WHERE u.email LIKE 'rec%@example.test')`),
      admin.$executeRawUnsafe(`DELETE FROM payment_refund_items WHERE refund_id IN (SELECT r.id FROM payment_refunds r JOIN orders o ON o.id = r.order_id JOIN users u ON u.id = o.user_id WHERE u.email LIKE 'rec%@example.test')`),
      admin.$executeRawUnsafe(`DELETE FROM payment_refunds WHERE order_id IN (SELECT o.id FROM orders o JOIN users u ON u.id = o.user_id WHERE u.email LIKE 'rec%@example.test')`),
      admin.$executeRawUnsafe(`DELETE FROM payment_captures WHERE order_id IN (SELECT o.id FROM orders o JOIN users u ON u.id = o.user_id WHERE u.email LIKE 'rec%@example.test')`),
      admin.$executeRawUnsafe(`DELETE FROM orders WHERE user_id IN (SELECT id FROM users WHERE email LIKE 'rec%@example.test')`)
    ]);
    const user = await admin.user.create({ data: { firebaseUid: `${tag}-uid`, email: `${tag}@example.test`, displayName: 'REC' } });
    const organizer = await admin.organizer.create({ data: { slug: `${tag}-org`, name: 'REC Org', description: 'x', ownerId: user.id } });
    const city = await admin.city.create({ data: { slug: `${tag}-city`, name: 'REC City' } });
    const category = await admin.category.create({ data: { slug: `${tag}-cat`, name: 'REC Cat' } });
    const start = new Date(Date.now() + 7 * 864e5);
    const event = await admin.event.create({
      data: {
        slug: `${tag}-event`, title: 'REC Event', description: 'x', organizerId: organizer.id, cityId: city.id,
        categoryId: category.id, coverImage: 'https://example.test/c.jpg', startDate: start,
        endDate: new Date(start.getTime() + 3 * 36e5), status: 'published'
      }
    });
    const tt = await admin.ticketType.create({
      data: {
        eventId: event.id, name: 'Genel', price: 100, quantity: 1000, capacity: 1000,
        saleStartDate: new Date(Date.now() - 864e5), saleEndDate: new Date(Date.now() + 6 * 864e5)
      }
    });
    base = { user: user.id, organizer: organizer.id, event: event.id, tt: tt.id };

    // Mutabakat hiçbir koşulda iade isteği göndermemeli
    const { __setRefundProviderResolverForTests } = await import('@/lib/payments/refunds');
    __setRefundProviderResolverForTests(() => ({
      name: 'iyzico',
      isConfigured: () => true,
      createCheckoutSession: async () => { throw new Error('x'); },
      verifyCallback: async () => { throw new Error('x'); },
      refundPayment: async () => {
        refundCalls += 1;
        return { ok: true, outcome: 'succeeded', providerRefundId: 'should-not-happen' };
      }
    }));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    expect(refundCalls).toBe(0);
    const { __setRefundProviderResolverForTests } = await import('@/lib/payments/refunds');
    __setRefundProviderResolverForTests(null);
    await admin?.$disconnect();
  });

  // ── Tohum verisi ──────────────────────────────────────────────────

  async function order(p: {
    status?: 'pending' | 'paid' | 'cancelled' | 'refunded';
    total?: number;
    paymentId?: string | null;
    date: string;
    expiresAt?: Date;
    tickets?: number;
  }) {
    const total = p.total ?? 100;
    const o = await admin.order.create({
      data: {
        userId: base.user, eventId: base.event, organizerId: base.organizer, subtotal: total, total,
        paymentProvider: 'iyzico', status: p.status ?? 'paid', paymentId: p.paymentId ?? null,
        paymentSessionId: `tok-${tag}-${++seq}`,
        paidAt: (p.status ?? 'paid') === 'paid' || p.status === 'refunded' ? at(p.date) : null,
        expiresAt: p.expiresAt ?? at(p.date),
        createdAt: at(p.date)
      }
    });
    for (let i = 0; i < (p.tickets ?? 0); i++) {
      await admin.purchasedTicket.create({
        data: {
          orderId: o.id, ticketTypeId: base.tt, userId: base.user, eventId: base.event,
          ticketCode: `${tag}-t${++seq}`, validationToken: `${tag}-v${seq}`
        }
      });
    }
    return o;
  }

  async function capture(orderId: string, pid: string, amountMinor: number, date: string, status: 'fulfilled' | 'captured' | 'refund_required' = 'fulfilled') {
    return admin.paymentCapture.create({
      data: { orderId, provider: 'iyzico', providerPaymentId: pid, amountMinor, currency: 'TRY', status, createdAt: at(date) }
    });
  }

  async function refund(orderId: string, amountMinor: number, status: 'succeeded' | 'unknown' | 'failed', date: string, pid?: string) {
    return admin.paymentRefund.create({
      data: {
        orderId, provider: 'iyzico', providerPaymentId: pid ?? null, amountMinor, status,
        providerRefundId: status === 'succeeded' ? `iyzico-refund:${++seq}` : null,
        resolvedAt: status === 'succeeded' ? at(date) : null,
        createdAt: at(date), updatedAt: at(date)
      }
    });
  }

  /** Tamamlanmış, eşleşen ödeme (biletli + tahsilatlı) */
  async function goodPayment(date: string, amount = 10000) {
    const pid = `${++seq}${Date.now() % 100000}`;
    const o = await order({ paymentId: pid, date, total: amount / 100, tickets: 1 });
    await capture(o.id, pid, amount, date);
    return { o, pid, tx: payTx({ id: `${pid}1`, paymentId: pid, orderId: o.id, amount, date }) };
  }

  async function run(opts: {
    mode?: 'dry_run' | 'reconciliation';
    from: string;
    to?: string;
    src: ReturnType<typeof fakeSource>;
    budgetMs?: number;
    now?: Date;
  }) {
    const { runProviderReconciliation } = await import('./engine');
    return runProviderReconciliation({
      mode: opts.mode ?? 'reconciliation',
      scope: { type: 'range', from: opts.from, to: opts.to ?? opts.from },
      source: opts.src.source,
      now: opts.now ?? new Date('2025-12-31T12:00:00Z'),
      budgetMs: opts.budgetMs,
      maxDetailLookups: 100
    });
  }

  const findings = (types?: string[]) =>
    admin.providerReconFinding.findMany({ where: types ? { type: { in: types } } : {} });

  // ── Senaryolar ────────────────────────────────────────────────────

  it('başarılı günlük mutabakat: eşleşen ödeme → bulgu yok, succeeded, checkpoint done', async () => {
    const d = '2025-01-02';
    const a = await goodPayment(d);
    const b = await goodPayment(d, 25050);
    const src = fakeSource({ days: { [d]: [[a.tx, b.tx]] } });
    const r = await run({ from: d, src });
    expect(r.status).toBe('succeeded');
    expect(r.findingsCount).toBe(0);
    expect(r.pagesFetched).toBe(1);
    const cp = await admin.providerReconCheckpoint.findFirstOrThrow({ where: { runId: r.runId!, businessDate: d } });
    expect(cp.status).toBe('done');
    expect(await admin.providerTransaction.count({ where: { businessDate: d } })).toBe(2);
  });

  it('daily kapsam: Europe/Istanbul dünü ve son 3 günü işler (bugün hariç)', async () => {
    const { runProviderReconciliation } = await import('./engine');
    const src = fakeSource({});
    // 2025-01-10 00:30 İstanbul = 2025-01-09 21:30 UTC → İstanbul'da "bugün" 01-10
    const r = await runProviderReconciliation({
      mode: 'dry_run', scope: { type: 'daily' }, source: src.source, now: new Date('2025-01-09T21:30:00Z')
    });
    expect(r.scopeKey).toBe('daily:2025-01-07..2025-01-09');
    expect(src.calls.filter((c) => c.startsWith('list:'))).toEqual([
      'list:2025-01-07:1', 'list:2025-01-08:1', 'list:2025-01-09:1'
    ]);
  });

  it('eksik tahsilat (defter öncesi) ve kaybolmuş callback', async () => {
    const d = '2025-01-03';
    const legacy = await order({ paymentId: '7001', date: d, tickets: 1 });
    const lost = await order({ status: 'pending', date: d, expiresAt: at(d, 8) });
    const src = fakeSource({
      days: { [d]: [[
        payTx({ id: '70011', paymentId: '7001', orderId: legacy.id, amount: 10000, date: d }),
        payTx({ id: '70021', paymentId: '7002', orderId: lost.id, amount: 10000, date: d })
      ]] }
    });
    const r = await run({ from: d, src });
    expect(r.findingsByType.capture_missing).toBe(1);
    expect(r.findingsByType.lost_callback).toBe(1);
    const f = await admin.providerReconFinding.findFirstOrThrow({ where: { type: 'capture_missing', orderId: legacy.id } });
    expect(f.severity).toBe('info'); // eski sipariş gerilemez: yalnızca bilgi
    // Mutabakat sipariş/bilet DEĞİŞTİRMEZ
    expect((await admin.order.findUniqueOrThrow({ where: { id: lost.id } })).status).toBe('pending');
  });

  it('sağlayıcıda ödeme var, sipariş yok', async () => {
    const d = '2025-01-04';
    const ghost = '00000000-0000-4000-8000-000000000004';
    const src = fakeSource({ days: { [d]: [[payTx({ id: '80011', paymentId: '8001', orderId: ghost, amount: 5000, date: d })]] } });
    const r = await run({ from: d, src });
    expect(r.findingsByType.provider_payment_without_order).toBe(1);
    const f = await admin.providerReconFinding.findFirstOrThrow({ where: { type: 'provider_payment_without_order', providerPaymentId: '8001' } });
    expect(f.severity).toBe('critical');
    expect(f.actualMinor).toBe(5000);
  });

  it('ödendi ama bilet yok', async () => {
    const d = '2025-01-05';
    const o = await order({ paymentId: '9001', date: d, tickets: 0 });
    await capture(o.id, '9001', 10000, d);
    const src = fakeSource({ days: { [d]: [[payTx({ id: '90011', paymentId: '9001', orderId: o.id, amount: 10000, date: d })]] } });
    const r = await run({ from: d, src });
    expect(r.findingsByType.paid_without_tickets).toBe(1);
  });

  it('aynı siparişte iki ayrı ödeme → duplicate_capture', async () => {
    const d = '2025-01-06';
    const o = await order({ paymentId: '9101', date: d, tickets: 1 });
    await capture(o.id, '9101', 10000, d);
    const src = fakeSource({
      days: { [d]: [[
        payTx({ id: '91011', paymentId: '9101', orderId: o.id, amount: 10000, date: d }),
        payTx({ id: '91021', paymentId: '9102', orderId: o.id, amount: 10000, date: d })
      ]] }
    });
    const r = await run({ from: d, src });
    expect(r.findingsByType.duplicate_capture).toBe(1);
  });

  it('tutar ve para birimi farkı', async () => {
    const d = '2025-01-07';
    const a = await order({ paymentId: '9201', date: d, tickets: 1 });
    await capture(a.id, '9201', 10000, d);
    const b = await order({ paymentId: '9202', date: d, tickets: 1 });
    await capture(b.id, '9202', 10000, d);
    const src = fakeSource({
      days: { [d]: [[
        payTx({ id: '92011', paymentId: '9201', orderId: a.id, amount: 9000, date: d }),
        payTx({ id: '92021', paymentId: '9202', orderId: b.id, amount: 10000, date: d, currency: 'USD' })
      ]] }
    });
    const r = await run({ from: d, src });
    const am = await admin.providerReconFinding.findFirstOrThrow({ where: { type: 'amount_mismatch', providerPaymentId: '9201' } });
    expect([am.expectedMinor, am.actualMinor]).toEqual([10000, 9000]);
    expect(r.findingsByType.currency_mismatch).toBe(1);
  });

  it('çok kırılımlı ödeme: kırılım tutarları toplanır (fark yok)', async () => {
    const d = '2025-01-08';
    const o = await order({ paymentId: '9301', date: d, total: 300, tickets: 3 });
    await capture(o.id, '9301', 30000, d);
    const src = fakeSource({
      days: { [d]: [[1, 2, 3].map((i) => payTx({ id: `9301${i}`, paymentId: '9301', orderId: o.id, amount: 10000, date: d }))] }
    });
    const r = await run({ from: d, src });
    expect(r.findingsCount).toBe(0);
  });

  it('kısmi ve kırılım bazlı iade eşleşir; eksik kırılım → refund_amount_mismatch', async () => {
    const d = '2025-01-09';
    const o = await order({ paymentId: '9401', date: d, total: 200, tickets: 2 });
    await capture(o.id, '9401', 20000, d);
    const partial = await refund(o.id, 5000, 'succeeded', d, '9401');
    const multi = await refund(o.id, 15000, 'succeeded', d, '9401');
    const src = fakeSource({
      days: { [d]: [[
        payTx({ id: '94011', paymentId: '9401', orderId: o.id, amount: 10000, date: d }),
        payTx({ id: '94012', paymentId: '9401', orderId: o.id, amount: 10000, date: d }),
        refundTx({ id: 'r9401a', paymentId: '9401', paymentTxId: '94011', conversationId: partial.id, amount: 5000, date: d }),
        // çok kırılımlı iadenin yalnızca bir kırılımı sağlayıcıda
        refundTx({ id: 'r9401b', paymentId: '9401', paymentTxId: '94012', conversationId: multi.id, amount: 10000, date: d })
      ]] }
    });
    const r = await run({ from: d, src });
    expect(r.findingsByType.refund_amount_mismatch).toBe(1);
    const f = await admin.providerReconFinding.findFirstOrThrow({ where: { type: 'refund_amount_mismatch', refundId: multi.id } });
    expect([f.expectedMinor, f.actualMinor]).toEqual([15000, 10000]);
    expect(await admin.providerReconFinding.count({ where: { refundId: partial.id } })).toBe(0);
  });

  it('aynı iade işlemi iki sayfada görünse de bir kez sayılır (çift iade şişmez)', async () => {
    const d = '2025-01-10';
    const o = await order({ paymentId: '9501', date: d, tickets: 1 });
    await capture(o.id, '9501', 10000, d);
    const rf = await refund(o.id, 10000, 'succeeded', d, '9501');
    const rt = refundTx({ id: 'r9501', paymentId: '9501', conversationId: rf.id, amount: 10000, date: d });
    const src = fakeSource({
      days: { [d]: [[payTx({ id: '95011', paymentId: '9501', orderId: o.id, amount: 10000, date: d }), rt], [rt]] }
    });
    const r = await run({ from: d, src });
    expect(r.pagesFetched).toBe(2);
    expect(r.findingsCount).toBe(0);
    expect(await admin.providerTransaction.count({ where: { transactionId: 'r9501' } })).toBe(1);
  });

  it('iyzico panelinden yapılmış (yerelde olmayan) iade/iptal → refund_at_provider_not_local', async () => {
    const d = '2025-01-11';
    const g = await goodPayment(d);
    const src = fakeSource({
      days: { [d]: [[
        g.tx,
        refundTx({ id: 'panel-1', paymentId: g.pid, conversationId: 'panel-conv', amount: 4000, date: d }),
        refundTx({ id: 'panel-2', paymentId: g.pid, conversationId: 'x', amount: 6000, date: d, type: 'CANCEL' })
      ]] }
    });
    const r = await run({ from: d, src });
    expect(r.findingsByType.refund_at_provider_not_local).toBe(2);
    const f = await admin.providerReconFinding.findFirstOrThrow({ where: { providerTxId: 'panel-1' } });
    expect(f.orderId).toBe(g.o.id);
  });

  it('yerelde başarılı iade sağlayıcıda yok (detay sorgusu da doğrulamıyor)', async () => {
    const d = '2025-01-12';
    const g = await goodPayment(d);
    const rf = await refund(g.o.id, 10000, 'succeeded', d, g.pid);
    const src = fakeSource({ days: { [d]: [[g.tx]] }, details: {} });
    const r = await run({ from: d, src });
    expect(r.findingsByType.refund_local_not_at_provider).toBe(1);
    expect(src.calls).toContain(`detail:${g.o.id}`);
    expect((await findings(['refund_local_not_at_provider'])).some((f) => f.refundId === rf.id)).toBe(true);
  });

  it('yerelde ödendi, sağlayıcı listesinde yok → detay sorgusu teyit ederse bulgu YOK (gün sınırı)', async () => {
    const d = '2025-01-13';
    const o = await order({ paymentId: '9601', date: d, tickets: 1 });
    await capture(o.id, '9601', 10000, d);
    const missing = await order({ paymentId: '9602', date: d, tickets: 2 });
    await capture(missing.id, '9602', 10000, d);
    const src = fakeSource({
      days: { [d]: [[]] },
      details: {
        [o.id]: [{
          paymentId: '9601', conversationId: o.id, basketId: o.id, status: '1', refundStatus: null, paidMinor: 10000,
          currency: 'TRY', cancelCount: 0, items: [{ paymentTransactionId: '96011', paidMinor: 10000, refunds: [] }]
        }]
      }
    });
    const r = await run({ from: d, src });
    expect(await admin.providerReconFinding.count({ where: { orderId: o.id } })).toBe(0);
    // biletli ama sağlayıcıda hiç yok → kritik
    const f = await admin.providerReconFinding.findFirstOrThrow({ where: { orderId: missing.id } });
    expect(f.type).toBe('tickets_unverified_payment');
    expect(r.status).toBe('succeeded');
  });

  it('belirsiz iade: sağlayıcıda var → onarılabilir bulgu; REPAIR kapalıyken reddedilir, açıkken kanıtla kapatır', async () => {
    const d = '2025-01-14';
    const g = await goodPayment(d);
    const rf = await refund(g.o.id, 10000, 'unknown', d, g.pid);
    const notThere = await refund((await goodPayment(d)).o.id, 10000, 'unknown', d);
    const detail: ProviderPaymentDetail = {
      paymentId: g.pid, conversationId: g.o.id, basketId: g.o.id, status: '1', refundStatus: 'TOTALLY_REFUNDED',
      paidMinor: 10000, currency: 'TRY', cancelCount: 0,
      items: [{
        paymentTransactionId: `${g.pid}1`, paidMinor: 10000,
        refunds: [{ refundTxId: 'rtx-1', conversationId: rf.id, amountMinor: 10000, status: '1', createdDate: `${d}T10:00:00Z`, currency: 'TRY' }]
      }]
    };
    const src = fakeSource({ days: { [d]: [[g.tx]] }, details: { [g.o.id]: [detail] } });
    const r = await run({ from: d, src });
    expect(r.findingsByType.refund_unknown_confirmed_at_provider).toBe(1);
    expect(r.findingsByType.refund_unknown_not_at_provider).toBeGreaterThanOrEqual(1);
    expect(await admin.providerReconFinding.count({ where: { refundId: notThere.id, type: 'refund_unknown_not_at_provider' } })).toBe(1);
    // Mutabakat iadeyi kendiliğinden DEĞİŞTİRMEZ
    expect((await admin.paymentRefund.findUniqueOrThrow({ where: { id: rf.id } })).status).toBe('unknown');

    const f = await admin.providerReconFinding.findFirstOrThrow({ where: { refundId: rf.id, type: 'refund_unknown_confirmed_at_provider' } });
    const { repairFinding, __setRepairDepsForTests } = await import('./findings');
    __setRepairDepsForTests({ source: () => src.source });
    try {
      await expect(repairFinding({ findingId: f.id, actorId: base.user, note: 'panelde görüldü' })).rejects.toThrow(/kapalı/);
      vi.stubEnv('RECONCILIATION_REPAIR_ENABLED', 'true');
      const out = await repairFinding({ findingId: f.id, actorId: base.user, note: 'sağlayıcı raporu ile doğrulandı' });
      expect(out).toMatchObject({ ok: true, outcome: 'refund_confirmed' });
    } finally {
      __setRepairDepsForTests({ source: null });
    }
    const after = await admin.paymentRefund.findUniqueOrThrow({ where: { id: rf.id } });
    expect(after.status).toBe('succeeded');
    expect(after.resolutionNote).toContain('provider_api');
    const fAfter = await admin.providerReconFinding.findUniqueOrThrow({ where: { id: f.id } });
    expect(fAfter.status).toBe('resolved');
    expect(fAfter.evidenceRef).toContain('rtx-1');
    expect(await admin.accountingAuditLog.count({ where: { entityId: f.id, action: 'recon.repair.confirm_refund_from_provider' } })).toBe(1);
    expect(await admin.providerReconRun.count({ where: { mode: 'repair', scopeKey: `finding:${f.id}` } })).toBe(1);
  });

  it('REPAIR tutar eşleşmezse kapatmaz', async () => {
    const d = '2025-01-15';
    const g = await goodPayment(d);
    const rf = await refund(g.o.id, 10000, 'unknown', d, g.pid);
    const f = await admin.providerReconFinding.create({
      data: { provider: 'iyzico', type: 'refund_unknown_confirmed_at_provider', severity: 'critical', fingerprint: `t-${tag}-${rf.id}`, orderId: g.o.id, refundId: rf.id }
    });
    const src = fakeSource({
      details: { [g.o.id]: [{
        paymentId: g.pid, conversationId: g.o.id, basketId: g.o.id, status: '1', refundStatus: null, paidMinor: 10000,
        currency: 'TRY', cancelCount: 0,
        items: [{ paymentTransactionId: 'x', paidMinor: 10000, refunds: [{ refundTxId: 'rtx-9', conversationId: rf.id, amountMinor: 4000, status: '1', createdDate: null, currency: 'TRY' }] }]
      }] }
    });
    vi.stubEnv('RECONCILIATION_REPAIR_ENABLED', 'true');
    const { repairFinding, __setRepairDepsForTests } = await import('./findings');
    __setRepairDepsForTests({ source: () => src.source });
    try {
      await expect(repairFinding({ findingId: f.id, actorId: base.user, note: 'deneme açıklama' })).rejects.toThrow(/amount_mismatch/);
    } finally {
      __setRepairDepsForTests({ source: null });
    }
    expect((await admin.paymentRefund.findUniqueOrThrow({ where: { id: rf.id } })).status).toBe('unknown');
    expect((await admin.providerReconFinding.findUniqueOrThrow({ where: { id: f.id } })).status).toBe('open');
  });

  it('birden fazla rapor sayfası + çalışma sırasında artan sayfa sayısı (geç gelen işlem)', async () => {
    const d = '2025-01-16';
    const a = await goodPayment(d);
    const b = await goodPayment(d);
    const late = await goodPayment(d);
    const src = fakeSource({ days: { [d]: [[a.tx], [b.tx]] }, growAfterFirstPage: { [d]: [late.tx] } });
    const r = await run({ from: d, src });
    expect(src.calls.filter((c) => c.startsWith('list:'))).toEqual([`list:${d}:1`, `list:${d}:2`, `list:${d}:3`]);
    expect(r.status).toBe('succeeded');
    expect(await admin.providerTransaction.count({ where: { businessDate: d } })).toBe(3);
  });

  it('raporlama zaman aşımı: run partial, sayfa checkpoint’i; tekrar çalıştırmada kaldığı sayfadan devam', async () => {
    const d = '2025-01-17';
    const a = await goodPayment(d);
    const b = await goodPayment(d);
    const src = fakeSource({ days: { [d]: [[a.tx], [b.tx]] }, failOnce: new Set([`${d}:2`]) });
    const r1 = await run({ from: d, src });
    expect(r1.status).toBe('partial');
    expect(r1.errorCode).toBe('PAGE_FETCH_FAILED');
    expect(r1.datesPending).toEqual([d]);
    const cp1 = await admin.providerReconCheckpoint.findFirstOrThrow({ where: { runId: r1.runId!, businessDate: d } });
    expect([cp1.status, cp1.lastPage, cp1.lastError]).toEqual(['failed', 1, 'TIMEOUT']);

    const r2 = await run({ from: d, src });
    expect(r2.runId).toBe(r1.runId); // aynı çalıştırma devam eder
    expect(r2.status).toBe('succeeded');
    // 1. sayfa yeniden çekilmez
    expect(src.calls.filter((c) => c === `list:${d}:1`)).toHaveLength(1);
    expect(src.calls.filter((c) => c === `list:${d}:2`)).toHaveLength(2);
  });

  it('kesinti (süre bütçesi bitti): çalıştırma başarılı sayılmaz, sonraki çalıştırma tamamlar', async () => {
    const d1 = '2025-01-18';
    const d2 = '2025-01-19';
    const a = await goodPayment(d1);
    const b = await goodPayment(d2);
    const src = fakeSource({ days: { [d1]: [[a.tx]], [d2]: [[b.tx]] }, delayMs: 30 });
    const r1 = await run({ from: d1, to: d2, src, budgetMs: 10 });
    expect(r1.status).not.toBe('succeeded');
    expect(r1.datesPending.length).toBeGreaterThan(0);
    const r2 = await run({ from: d1, to: d2, src });
    expect(r2.runId).toBe(r1.runId);
    expect(r2.status).toBe('succeeded');
    expect((await admin.providerReconRun.findUniqueOrThrow({ where: { id: r2.runId! } })).status).toBe('succeeded');
  });

  it('aynı gün yeniden işlenir: idempotent (bulgu ve gözlem çoğalmaz, occurrences artar)', async () => {
    const d = '2025-01-20';
    const ghost = '00000000-0000-4000-8000-000000000020';
    const tx = payTx({ id: '97011', paymentId: '9701', orderId: ghost, amount: 1000, date: d });
    const now1 = new Date('2025-12-01T12:00:00Z');
    const src = fakeSource({ days: { [d]: [[tx]] } });
    const r1 = await run({ from: d, src, now: now1 });
    // kapsam anahtarı aynı ama ilk çalıştırma başarılı → yeni çalıştırma
    const r2 = await run({ from: d, src, now: new Date('2025-12-02T12:00:00Z') });
    expect(r2.runId).not.toBe(r1.runId);
    expect(await admin.providerTransaction.count({ where: { transactionId: '97011' } })).toBe(1);
    const fs = await admin.providerReconFinding.findMany({ where: { providerPaymentId: '9701' } });
    expect(fs).toHaveLength(1);
    expect(fs[0].occurrences).toBe(2);
    expect(fs[0].firstRunId).toBe(r1.runId);
    expect(fs[0].lastRunId).toBe(r2.runId);
  });

  it('geç gelen işlem: gün sonradan yeniden işlendiğinde yeni bulgu üretir', async () => {
    const d = '2025-01-21';
    const g = await goodPayment(d);
    const src = fakeSource({ days: { [d]: [[g.tx]] } });
    expect((await run({ from: d, src })).findingsCount).toBe(0);
    const lateRefund = refundTx({ id: 'late-r', paymentId: g.pid, conversationId: 'panel', amount: 1000, date: d });
    const src2 = fakeSource({ days: { [d]: [[g.tx, lateRefund]] } });
    const r2 = await run({ from: d, src: src2, now: new Date('2026-01-05T12:00:00Z') });
    expect(r2.findingsByType.refund_at_provider_not_local).toBe(1);
  });

  it('eşzamanlı mutabakat: ikincisi kilit nedeniyle RECON_LOCKED ile durur', async () => {
    const d = '2025-01-22';
    const g = await goodPayment(d);
    const slow = fakeSource({ days: { [d]: [[g.tx]] }, delayMs: 800 });
    const fast = fakeSource({ days: { [d]: [[g.tx]] } });
    const p1 = run({ from: d, src: slow });
    await new Promise((r) => setTimeout(r, 300));
    const r2 = await run({ from: '2025-01-23', src: fast });
    const r1 = await p1;
    expect(r1.status).toBe('succeeded');
    expect(r2.status).toBe('aborted');
    expect(r2.errorCode).toBe('RECON_LOCKED');
    expect(fast.calls).toHaveLength(0);
    expect(await admin.providerReconLock.count()).toBe(0); // kilit bırakıldı
  });

  it('çökmüş çalıştırmanın eskimiş kilidi devralınır', async () => {
    const { LOCK_STALE_MS } = await import('./engine');
    const deadRun = await admin.providerReconRun.create({
      data: { provider: 'iyzico', mode: 'reconciliation', scopeType: 'range', scopeKey: 'range:dead', status: 'running' }
    });
    await admin.providerReconLock.create({
      data: { provider: 'iyzico', runId: deadRun.id, heartbeatAt: new Date(Date.now() - LOCK_STALE_MS - 60_000) }
    });
    const r = await run({ from: '2025-01-24', src: fakeSource({}) });
    expect(r.status).toBe('succeeded');
    expect((await admin.providerReconRun.findUniqueOrThrow({ where: { id: deadRun.id } })).status).toBe('aborted');
  });

  it('dry_run: bulgu/gözlem yazılmaz, sipariş/iade değişmez, bulgular yalnızca yanıtta', async () => {
    const d = '2025-01-25';
    const ghost = '00000000-0000-4000-8000-000000000025';
    const g = await goodPayment(d);
    const unknown = await refund(g.o.id, 10000, 'unknown', d, g.pid);
    const src = fakeSource({
      days: { [d]: [[
        g.tx,
        payTx({ id: '98011', paymentId: '9801', orderId: ghost, amount: 1000, date: d }),
        refundTx({ id: 'dry-r', paymentId: g.pid, conversationId: unknown.id, amount: 10000, date: d })
      ]] }
    });
    const before = await admin.providerReconFinding.count();
    const r = await run({ mode: 'dry_run', from: d, src });
    expect(r.mode).toBe('dry_run');
    expect(r.findings?.map((f) => f.type).sort()).toEqual(['provider_payment_without_order', 'refund_unknown_confirmed_at_provider']);
    expect(await admin.providerReconFinding.count()).toBe(before);
    expect(await admin.providerTransaction.count({ where: { businessDate: d } })).toBe(0);
    expect((await admin.paymentRefund.findUniqueOrThrow({ where: { id: unknown.id } })).status).toBe('unknown');
    // production benzeri ortamda yalnızca çalıştırma geçmişi
    expect((await admin.providerReconRun.findUniqueOrThrow({ where: { id: r.runId! } })).mode).toBe('dry_run');
  });

  it('Preview (salt okunur): reconciliation reddedilir; dry_run hiçbir şey yazmaz', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('PREVIEW_DB_ISOLATED', '');
    const { ReconBlockedError } = await import('./engine');
    const d = '2025-01-26';
    const src = fakeSource({ days: { [d]: [[payTx({ id: '99011', paymentId: '9901', orderId: '00000000-0000-4000-8000-000000000026', amount: 1, date: d })]] } });
    await expect(run({ from: d, src })).rejects.toBeInstanceOf(ReconBlockedError);
    const runsBefore = await admin.providerReconRun.count();
    const r = await run({ mode: 'dry_run', from: d, src });
    expect(r.persisted).toBe(false);
    expect(r.runId).toBeNull();
    expect(r.findingsCount).toBe(1);
    expect(await admin.providerReconRun.count()).toBe(runsBefore);
  });

  it('bulgu durumu: "çözüldü" kanıt referansı ister; denetim kaydı önce/sonra yazar', async () => {
    const f = await admin.providerReconFinding.create({
      data: { provider: 'iyzico', type: 'amount_mismatch', severity: 'critical', fingerprint: `st-${tag}` }
    });
    const { updateFindingStatus } = await import('./findings');
    await expect(updateFindingStatus({ findingId: f.id, status: 'resolved', note: 'düzeltildi tamam', actorId: base.user })).rejects.toThrow(/kanıt/);
    await updateFindingStatus({ findingId: f.id, status: 'resolved', note: 'düzeltildi tamam', evidenceRef: 'FTR-2025-0001', actorId: base.user });
    const after = await admin.providerReconFinding.findUniqueOrThrow({ where: { id: f.id } });
    expect([after.status, after.evidenceRef, after.resolvedBy]).toEqual(['resolved', 'FTR-2025-0001', base.user]);
    const log = await admin.accountingAuditLog.findFirstOrThrow({ where: { entityId: f.id, action: 'recon.finding.resolved' } });
    expect(log.actorId).toBe(base.user);
    expect((log.before as { status: string }).status).toBe('open');
    expect((log.after as { status: string }).status).toBe('resolved');
  });

  it('yetkisiz admin isteği: mutabakat API’leri 401/403, cron gizli anahtarsız 401', async () => {
    const { GET, POST } = await import('@/app/api/admin/finance/reconciliation/route');
    const { NextRequest } = await import('next/server');
    const req = (m: string, body?: unknown) =>
      new NextRequest('http://localhost/api/admin/finance/reconciliation', {
        method: m,
        headers: { 'content-type': 'application/json', origin: 'http://localhost' },
        body: body ? JSON.stringify(body) : undefined
      });
    expect([401, 403]).toContain((await GET(req("GET")))!.status);
    expect([401, 403]).toContain((await POST(req("POST", { mode: "reconciliation", scope: { type: "daily" } })))!.status);
    const { POST: findingPost } = await import('@/app/api/admin/finance/reconciliation/findings/[id]/route');
    const fr = await findingPost(
      new NextRequest('http://localhost/x', { method: 'POST', headers: { origin: 'http://localhost' }, body: JSON.stringify({ action: 'repair', note: 'xxxxxx' }) }),
      { params: Promise.resolve({ id: '00000000-0000-4000-8000-000000000001' }) }
    );
    expect([401, 403]).toContain(fr!.status);
    const cron = await import('@/app/api/cron/provider-reconciliation/route');
    expect((await cron.GET(new NextRequest('http://localhost/api/cron/provider-reconciliation'))).status).toBe(401);
  });

  it('tekil kapsamlar: sipariş / ödeme no / iade', async () => {
    const d = '2025-01-27';
    const g = await goodPayment(d);
    const rf = await refund(g.o.id, 10000, 'succeeded', d, g.pid);
    const { runProviderReconciliation } = await import('./engine');
    const src = fakeSource({
      details: { [g.o.id]: [{
        paymentId: g.pid, conversationId: g.o.id, basketId: g.o.id, status: '1', refundStatus: 'TOTALLY_REFUNDED',
        paidMinor: 10000, currency: 'TRY', cancelCount: 0,
        items: [{ paymentTransactionId: `${g.pid}1`, paidMinor: 10000, refunds: [{ refundTxId: 'rt-27', conversationId: rf.id, amountMinor: 10000, status: '1', createdDate: null, currency: 'TRY' }] }]
      }] }
    });
    const common = { mode: 'reconciliation' as const, source: src.source, now: new Date('2025-12-31T12:00:00Z') };
    const byOrder = await runProviderReconciliation({ ...common, scope: { type: 'order', orderId: g.o.id } });
    expect([byOrder.status, byOrder.findingsCount]).toEqual(['succeeded', 0]);
    const byPayment = await runProviderReconciliation({ ...common, scope: { type: 'payment', paymentId: g.pid } });
    expect(byPayment.status).toBe('succeeded');
    const byRefund = await runProviderReconciliation({ ...common, scope: { type: 'refund', refundId: rf.id } });
    expect(byRefund.status).toBe('succeeded');
    const unlinked = await runProviderReconciliation({ ...common, scope: { type: 'payment', paymentId: '123456789012' } });
    expect([unlinked.status, unlinked.errorCode]).toEqual(['failed', 'PAYMENT_NOT_LINKED']);
  });

  it('kontrol merkezi: gerçek verilerden metrikler, net tahsilat ve filtreler', async () => {
    const d = '2025-02-03';
    const { getFinanceOverview, parseFinanceFilters } = await import('@/lib/services/admin-finance');
    const a = await goodPayment(d, 20000);
    const b = await goodPayment(d, 5050);
    await refund(a.o.id, 7000, 'succeeded', d, a.pid);
    await refund(b.o.id, 1000, 'unknown', d, b.pid);
    await admin.providerReconFinding.create({
      data: { provider: 'iyzico', type: 'amount_mismatch', severity: 'critical', fingerprint: `cc-${tag}`, orderId: a.o.id, lastSeenAt: at(d) }
    });
    const filters = parseFinanceFilters(new URLSearchParams({ from: d, to: d, eventId: base.event, bogus: 'x' }));
    expect(filters).toEqual({ from: d, to: d, eventId: base.event });
    const data = await getFinanceOverview(new Date('2025-12-31T12:00:00Z'), filters);
    const c = data.control;
    expect(c.verifiedCaptures).toEqual({ count: 2, amountMinor: 25050 });
    expect(c.succeededRefunds.amountMinor).toBe(7000);
    expect(c.netCustomerCollectionMinor).toBe(18050);
    expect(c.uncertainRefunds).toEqual({ count: 1, amountMinor: 1000 });
    expect(c.reconciliationDifferences.critical).toBeGreaterThanOrEqual(1);
    expect(c.successfulReconciliations).toBeGreaterThanOrEqual(0);
    // işlem numarasıyla daraltma
    const byTx = await getFinanceOverview(new Date('2025-12-31T12:00:00Z'), { from: d, to: d, txId: a.pid });
    expect(byTx.control.verifiedCaptures).toEqual({ count: 1, amountMinor: 20000 });
    expect(byTx.reconciliation.findings.every((f) => f.providerPaymentId === a.pid || f.orderId === a.o.id)).toBe(true);
    // yanıt kişisel veri içermez
    expect(JSON.stringify(data)).not.toContain('@example.test');
  });
});
