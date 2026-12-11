/**
 * GÖREV 03 — Sağlayıcı mutabakat motoru (iyzico raporlama ↔ yerel defter).
 *
 * Modlar:
 *  - dry_run        : yalnızca rapor. Bulgu/gözlem yazılmaz; production'da
 *                     yalnızca çalıştırma geçmişi (run + checkpoint) yazılır,
 *                     Preview'da hiçbir şey yazılmaz.
 *  - reconciliation : bulgular `provider_recon_findings`'e (finansal inceleme
 *                     kuyruğu), gözlenen işlemler `provider_transactions`'a
 *                     yazılır. PARA HAREKETİ YOK, sipariş/bilet/iade satırı
 *                     DEĞİŞTİRİLMEZ.
 *  - repair         : bu motorda değil; yalnızca admin'in tek tek onayladığı,
 *                     sağlayıcıdan yeniden doğrulanan düzeltmeler (repair.ts).
 *  - otomatik iade  : bu motor hiçbir koşulda iade/iptal isteği göndermez.
 *
 * Özellikler: gün/sayfa checkpoint'i (kesintiden devam), sayfa sayısı
 * değişirse (geç gelen işlem) kalan sayfalar da çekilir, başarısız sayfa
 * sonraki çalıştırmada yeniden işlenir, sağlayıcı başına tek çalıştırma kilidi,
 * süre bütçesi, idempotent gözlem/bulgu yazımı (parmak izi).
 * Bütün sayfalar işlenmeden ve bekleyen teyit kalmadan çalıştırma `succeeded`
 * olmaz.
 *
 * Bekleyen (pending) siparişlerin PSP doğrulaması expire-orders cron'unun
 * işidir (lib/payments/reconciliation.ts); burada TEKRARLANMAZ, yalnızca süresi
 * çoktan geçmiş olanlar raporlanır.
 */
import { randomUUID } from 'crypto';
import { Prisma, type ProviderReconSeverity } from '@prisma/client';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { isDatabaseWriteBlocked, getDeploymentEnv } from '@/lib/runtime/deployment-env';
import { toMinor } from '@/lib/payments/money';
import {
  addDays,
  enumerateDates,
  isBusinessDate,
  istanbulDate,
  istanbulDayRange,
  providerBusinessDate
} from './time';
import {
  createIyzicoReconSource,
  ProviderReportingError,
  type ProviderPaymentDetail,
  type ProviderTx,
  type ReconSource
} from './source';

// ── Sabitler ───────────────────────────────────────────────────────

export const DEFAULT_BUDGET_MS = 240_000;
export const LOCK_STALE_MS = 10 * 60 * 1000;
export const DEFAULT_LOOKBACK_DAYS = 3;
export const MAX_RANGE_DAYS = 31;
export const DEFAULT_MAX_DETAIL_LOOKUPS = 25;
export const MAX_PAGES_PER_DAY = 500;
/** Bekleyen siparişler bu süre dolana kadar expire-orders'ın alanıdır */
export const PENDING_GRACE_MS = 2 * 60 * 60 * 1000;
/** Belirsiz iade, bu süreden eskiyse sağlayıcıda aranır */
export const UNKNOWN_REFUND_MIN_AGE_MS = 60 * 60 * 1000;
const DRY_RUN_SAMPLE = 200;

export type ReconMode = 'dry_run' | 'reconciliation';

export type ReconScope =
  | { type: 'daily'; lookbackDays?: number }
  | { type: 'range'; from: string; to: string }
  | { type: 'order'; orderId: string }
  | { type: 'payment'; paymentId: string }
  | { type: 'refund'; refundId: string };

export const FINDING_TYPES = {
  provider_payment_without_order: { severity: 'critical', label: 'Sağlayıcıda ödeme var, sipariş yok' },
  capture_missing: { severity: 'info', label: 'Sağlayıcıda ödeme var, tahsilat kaydı yok (defter öncesi)' },
  lost_callback: { severity: 'critical', label: 'Callback kaybolmuş: ödendi ama sipariş ödenmedi' },
  capture_on_cancelled_order: { severity: 'critical', label: 'İptal edilmiş siparişte tahsilat' },
  paid_without_tickets: { severity: 'critical', label: 'Ödenmiş ama biletsiz sipariş' },
  duplicate_capture: { severity: 'critical', label: 'Aynı siparişte birden fazla ödeme' },
  duplicate_payment_link: { severity: 'critical', label: 'Aynı ödeme kimliği farklı siparişte' },
  amount_mismatch: { severity: 'critical', label: 'Tahsilat tutarı farkı' },
  currency_mismatch: { severity: 'critical', label: 'Para birimi farkı' },
  local_payment_not_at_provider: { severity: 'critical', label: 'Yerelde ödendi, sağlayıcıda doğrulanamadı' },
  tickets_unverified_payment: { severity: 'critical', label: 'Biletli sipariş, ödemesi sağlayıcıda doğrulanamadı' },
  refund_at_provider_not_local: { severity: 'critical', label: 'Sağlayıcıda iade/iptal var, yerelde yok (panel işlemi?)' },
  refund_local_not_at_provider: { severity: 'critical', label: 'Yerelde başarılı iade, sağlayıcıda yok' },
  refund_amount_mismatch: { severity: 'warning', label: 'İade tutarı farkı' },
  refund_unknown_confirmed_at_provider: { severity: 'critical', label: 'Belirsiz iade sağlayıcıda görünüyor' },
  refund_unknown_not_at_provider: { severity: 'warning', label: 'Belirsiz iade sağlayıcıda görünmüyor' },
  refund_failed_locally_at_provider: { severity: 'critical', label: 'Yerelde başarısız iade sağlayıcıda gerçekleşmiş' },
  provider_status_unrecognized: { severity: 'warning', label: 'Sağlayıcı ödeme durumu tanınmadı' }
} as const satisfies Record<string, { severity: ProviderReconSeverity; label: string }>;

export type FindingType = keyof typeof FINDING_TYPES;

export type FindingDraft = {
  type: FindingType;
  severity: ProviderReconSeverity;
  fingerprint: string;
  orderId?: string | null;
  captureId?: string | null;
  refundId?: string | null;
  providerPaymentId?: string | null;
  providerTxId?: string | null;
  businessDate?: string | null;
  expectedMinor?: number | null;
  actualMinor?: number | null;
  currency?: string | null;
  details?: Record<string, string | number | boolean | null>;
};

export class ReconBlockedError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'ReconBlockedError';
  }
}

export type RunOptions = {
  mode: ReconMode;
  scope: ReconScope;
  trigger?: 'cron' | 'manual';
  actorId?: string | null;
  now?: Date;
  budgetMs?: number;
  maxDetailLookups?: number;
  source?: ReconSource;
};

export type RunResult = {
  runId: string | null;
  persisted: boolean;
  mode: ReconMode;
  scopeKey: string;
  status: 'succeeded' | 'partial' | 'failed' | 'aborted';
  errorCode?: string;
  datesProcessed: string[];
  datesPending: string[];
  pagesFetched: number;
  transactionsSeen: number;
  detailLookups: number;
  detailDeferred: number;
  findingsCount: number;
  findingsByType: Record<string, number>;
  /** yalnızca dry_run: ilk 200 bulgu (kişisel veri içermez) */
  findings?: FindingDraft[];
};

// ── Bağlam ─────────────────────────────────────────────────────────

type ObservedTx = ProviderTx & { businessDate: string };

type Ctx = {
  provider: string;
  mode: ReconMode;
  persist: boolean;
  runId: string | null;
  source: ReconSource;
  now: Date;
  deadline: number;
  maxDetailLookups: number;
  mem: Map<string, ObservedTx>;
  drafts: Map<string, FindingDraft>;
  flushed: Set<string>;
  stats: { pagesFetched: number; transactionsSeen: number; detailLookups: number; detailDeferred: number };
  detailCache: Map<string, ProviderPaymentDetail[] | null>;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: string | null | undefined): v is string => !!v && UUID_RE.test(v);
const txKey = (t: Pick<ProviderTx, 'transactionType' | 'transactionId'>) => `${t.transactionType}:${t.transactionId}`;
const isRefundType = (t: string) => t === 'REFUND' || t === 'CANCEL';
const differs = (a: number | null | undefined, b: number | null | undefined) =>
  a != null && b != null && Math.abs(a - b) > 1;

/**
 * Sağlayıcı ödeme/iade durum kodu "başarılı" mı? Raporlama dokümanındaki
 * örneklerde başarılı ödeme/iade `1`; anlam resmi olarak tanımlanmadığından
 * yalnızca 1 / SUCCESS kabul edilir, diğerleri "tanınmadı" bulgusu üretir
 * (sandbox'ta doğrulanmalı).
 */
export function isConfirmedStatus(status: string | null | undefined): boolean {
  const s = (status ?? '').trim().toUpperCase();
  return s === '1' || s === 'SUCCESS';
}

// ── Gözlem deposu ──────────────────────────────────────────────────

async function saveObserved(ctx: Ctx, txs: ObservedTx[]): Promise<void> {
  for (const t of txs) ctx.mem.set(txKey(t), t);
  if (!ctx.persist || ctx.mode !== 'reconciliation') return;
  for (const t of txs) {
    const data = {
      paymentId: t.paymentId,
      paymentTxId: t.paymentTxId,
      conversationId: t.conversationId,
      basketId: t.basketId,
      amountMinor: t.amountMinor,
      currency: t.currency,
      providerStatus: t.providerStatus,
      afterSettlement: t.afterSettlement,
      transactionDate: t.transactionDate,
      businessDate: t.businessDate,
      lastSeenRunId: ctx.runId
    };
    await prisma.providerTransaction.upsert({
      where: {
        provider_transactionType_transactionId: {
          provider: ctx.provider,
          transactionType: t.transactionType,
          transactionId: t.transactionId
        }
      },
      create: { provider: ctx.provider, transactionType: t.transactionType, transactionId: t.transactionId, firstSeenRunId: ctx.runId, ...data },
      // Detay sorgusundan gelen gözlemin zamanı yok → liste günü korunur
      update: t.transactionDate === null ? { ...data, businessDate: undefined, transactionDate: undefined } : data
    });
  }
}

function rowToObserved(r: {
  transactionType: string; transactionId: string; paymentId: string | null; paymentTxId: string | null;
  conversationId: string | null; basketId: string | null; amountMinor: number | null; currency: string | null;
  providerStatus: string | null; afterSettlement: boolean | null; transactionDate: string | null; businessDate: string;
}): ObservedTx {
  return { ...r };
}

/** Gözlenen işlemler: bellek + (reconciliation modunda) geçmiş çalıştırmalar */
async function observed(
  ctx: Ctx,
  where: { dates?: string[]; paymentIds?: string[]; conversationIds?: string[] }
): Promise<ObservedTx[]> {
  const out = new Map<string, ObservedTx>();
  for (const t of ctx.mem.values()) {
    if (
      (where.dates && where.dates.includes(t.businessDate)) ||
      (where.paymentIds && t.paymentId && where.paymentIds.includes(t.paymentId)) ||
      (where.conversationIds && t.conversationId && where.conversationIds.includes(t.conversationId))
    ) {
      out.set(txKey(t), t);
    }
  }
  if (ctx.persist && ctx.mode === 'reconciliation') {
    const or: Prisma.ProviderTransactionWhereInput[] = [];
    if (where.dates?.length) or.push({ businessDate: { in: where.dates } });
    if (where.paymentIds?.length) or.push({ paymentId: { in: where.paymentIds } });
    if (where.conversationIds?.length) or.push({ conversationId: { in: where.conversationIds } });
    if (or.length) {
      const rows = await prisma.providerTransaction.findMany({ where: { provider: ctx.provider, OR: or } });
      for (const r of rows) if (!out.has(txKey(r))) out.set(txKey(r), rowToObserved(r));
    }
  }
  return [...out.values()];
}

// ── Bulgular ───────────────────────────────────────────────────────

function addFinding(ctx: Ctx, type: FindingType, key: string, f: Omit<FindingDraft, 'type' | 'severity' | 'fingerprint'>) {
  const fingerprint = `${ctx.provider}:${type}:${key}`;
  ctx.drafts.set(fingerprint, { type, severity: FINDING_TYPES[type].severity, fingerprint, ...f });
}

async function flushFindings(ctx: Ctx): Promise<void> {
  if (!ctx.persist || ctx.mode !== 'reconciliation') return;
  for (const [fp, d] of ctx.drafts) {
    if (ctx.flushed.has(fp)) continue;
    const common = {
      severity: d.severity,
      orderId: d.orderId ?? null,
      captureId: d.captureId ?? null,
      refundId: d.refundId ?? null,
      providerPaymentId: d.providerPaymentId ?? null,
      providerTxId: d.providerTxId ?? null,
      businessDate: d.businessDate ?? null,
      expectedMinor: d.expectedMinor ?? null,
      actualMinor: d.actualMinor ?? null,
      currency: d.currency ?? null,
      details: (d.details ?? {}) as Prisma.InputJsonValue,
      lastRunId: ctx.runId,
      lastSeenAt: ctx.now
    };
    const existing = await prisma.providerReconFinding.findUnique({ where: { fingerprint: fp }, select: { id: true, status: true } });
    if (!existing) {
      await prisma.providerReconFinding.create({
        data: { provider: ctx.provider, type: d.type, fingerprint: fp, firstRunId: ctx.runId, firstSeenAt: ctx.now, ...common }
      });
    } else {
      await prisma.providerReconFinding.update({
        where: { id: existing.id },
        data: {
          ...common,
          occurrences: { increment: 1 },
          // Çözüldü denmiş ama sorun sürüyorsa yeniden açılır; "yok say" kalıcıdır
          ...(existing.status === 'resolved' ? { status: 'open', resolvedAt: null } : {})
        }
      });
    }
    ctx.flushed.add(fp);
  }
}

// ── Sağlayıcı detay sorgusu (sınırlı) ──────────────────────────────

/** null: sorgulanamadı (bütçe/hata) → karar ERTELENİR, bulgu yazılmaz */
async function detailsFor(ctx: Ctx, orderId: string): Promise<ProviderPaymentDetail[] | null> {
  if (ctx.detailCache.has(orderId)) return ctx.detailCache.get(orderId)!;
  if (ctx.stats.detailLookups >= ctx.maxDetailLookups || Date.now() > ctx.deadline) {
    ctx.stats.detailDeferred += 1;
    return null;
  }
  ctx.stats.detailLookups += 1;
  try {
    const d = await ctx.source.paymentDetails(orderId);
    ctx.detailCache.set(orderId, d);
    await saveObserved(ctx, detailsToTxs(d, istanbulDate(ctx.now)));
    return d;
  } catch (err) {
    ctx.stats.detailDeferred += 1;
    console.warn('[provider-recon] detail lookup failed', orderId.slice(0, 8),
      err instanceof ProviderReportingError ? err.code : err instanceof Error ? err.name : 'error');
    ctx.detailCache.set(orderId, null);
    return null;
  }
}

/** Detay yanıtını gözlem satırlarına çevir (yalnızca doğrulanmış ödemeler) */
export function detailsToTxs(details: ProviderPaymentDetail[], fallbackDate: string): ObservedTx[] {
  const out: ObservedTx[] = [];
  for (const p of details) {
    if (!isConfirmedStatus(p.status)) continue;
    for (const it of p.items) {
      out.push({
        transactionType: 'PAYMENT',
        transactionId: it.paymentTransactionId,
        paymentId: p.paymentId,
        paymentTxId: it.paymentTransactionId,
        conversationId: p.conversationId,
        basketId: p.basketId,
        amountMinor: it.paidMinor,
        currency: p.currency,
        providerStatus: p.status,
        afterSettlement: null,
        transactionDate: null,
        businessDate: fallbackDate
      });
      for (const r of it.refunds) {
        if (!isConfirmedStatus(r.status)) continue;
        out.push({
          transactionType: 'REFUND',
          transactionId: r.refundTxId,
          paymentId: p.paymentId,
          paymentTxId: it.paymentTransactionId,
          conversationId: r.conversationId,
          basketId: p.basketId,
          amountMinor: r.amountMinor,
          currency: r.currency ?? p.currency,
          providerStatus: r.status,
          afterSettlement: null,
          transactionDate: null,
          businessDate: r.createdDate ? istanbulDate(new Date(r.createdDate)) : fallbackDate
        });
      }
    }
  }
  return out;
}

// ── Karşılaştırmalar ───────────────────────────────────────────────

type PaymentGroup = {
  paymentId: string;
  conversationId: string | null;
  basketId: string | null;
  amountMinor: number;
  currency: string | null;
  businessDate: string;
  txIds: string[];
};

function groupPayments(txs: ObservedTx[]): PaymentGroup[] {
  const groups = new Map<string, PaymentGroup>();
  for (const t of txs) {
    if (t.transactionType !== 'PAYMENT' || !t.paymentId) continue;
    const g = groups.get(t.paymentId) ?? {
      paymentId: t.paymentId,
      conversationId: t.conversationId,
      basketId: t.basketId,
      amountMinor: 0,
      currency: t.currency,
      businessDate: t.businessDate,
      txIds: []
    };
    if (!g.txIds.includes(t.transactionId)) {
      g.txIds.push(t.transactionId);
      g.amountMinor += t.amountMinor ?? 0;
    }
    groups.set(t.paymentId, g);
  }
  return [...groups.values()];
}

async function comparePayments(ctx: Ctx, groups: PaymentGroup[]): Promise<void> {
  if (groups.length === 0) return;
  const paymentIds = groups.map((g) => g.paymentId);
  const orderIds = [...new Set(groups.flatMap((g) => [g.conversationId, g.basketId]).filter(isUuid))];
  const [captures, orders] = await Promise.all([
    prisma.paymentCapture.findMany({ where: { provider: ctx.provider, providerPaymentId: { in: paymentIds } } }),
    orderIds.length
      ? prisma.order.findMany({
          where: { id: { in: orderIds } },
          select: { id: true, status: true, total: true, paymentId: true, expiresAt: true, paymentProvider: true }
        })
      : Promise.resolve([])
  ]);
  const capByPid = new Map(captures.map((c) => [c.providerPaymentId, c]));
  const orderById = new Map(orders.map((o) => [o.id, o]));
  const ticketCounts = new Map<string, number>();
  if (orders.length) {
    const tc = await prisma.purchasedTicket.groupBy({
      by: ['orderId'],
      where: { orderId: { in: orders.map((o) => o.id) }, deletedAt: null },
      _count: { _all: true }
    });
    for (const t of tc) ticketCounts.set(t.orderId, (t._count as { _all: number })._all);
  }

  // Aynı siparişe bağlı ödeme kimlikleri (sağlayıcı gözlemi + yerel tahsilat)
  const payIdsByOrder = new Map<string, Set<string>>();
  const allObservedForOrders = orderIds.length ? await observed(ctx, { conversationIds: orderIds }) : [];
  for (const t of allObservedForOrders) {
    if (t.transactionType !== 'PAYMENT' || !t.paymentId || !isUuid(t.conversationId)) continue;
    const s = payIdsByOrder.get(t.conversationId) ?? new Set<string>();
    s.add(t.paymentId);
    payIdsByOrder.set(t.conversationId, s);
  }
  if (orderIds.length) {
    const caps = await prisma.paymentCapture.findMany({
      where: { provider: ctx.provider, orderId: { in: orderIds } },
      select: { orderId: true, providerPaymentId: true }
    });
    for (const c of caps) {
      const s = payIdsByOrder.get(c.orderId) ?? new Set<string>();
      s.add(c.providerPaymentId);
      payIdsByOrder.set(c.orderId, s);
    }
  }

  for (const g of groups) {
    const cap = capByPid.get(g.paymentId) ?? null;
    const orderId = [g.conversationId, g.basketId].find((id) => isUuid(id) && orderById.has(id)) ?? cap?.orderId ?? null;
    const order = orderId ? orderById.get(orderId) ?? null : null;
    const base = { providerPaymentId: g.paymentId, businessDate: g.businessDate, currency: g.currency };

    if (!order && !cap) {
      addFinding(ctx, 'provider_payment_without_order', g.paymentId, {
        ...base,
        actualMinor: g.amountMinor,
        details: { itemCount: g.txIds.length }
      });
      continue;
    }
    if (cap && order && cap.orderId !== order.id) {
      addFinding(ctx, 'duplicate_payment_link', g.paymentId, {
        ...base,
        orderId: order.id,
        captureId: cap.id,
        details: { captureOrderRef: cap.orderId.slice(0, 8) }
      });
    }
    const effectiveOrderId = order?.id ?? cap!.orderId;
    const pids = payIdsByOrder.get(effectiveOrderId);
    if (pids && pids.size > 1) {
      addFinding(ctx, 'duplicate_capture', effectiveOrderId, {
        orderId: effectiveOrderId,
        businessDate: g.businessDate,
        details: { paymentCount: pids.size }
      });
    }

    const expected = cap?.amountMinor ?? (order ? toMinor(order.total) : null);
    if (differs(expected, g.amountMinor)) {
      addFinding(ctx, 'amount_mismatch', g.paymentId, {
        ...base,
        orderId: effectiveOrderId,
        captureId: cap?.id ?? null,
        expectedMinor: expected,
        actualMinor: g.amountMinor
      });
    }
    const expectedCurrency = cap?.currency ?? 'TRY';
    if (g.currency && g.currency.toUpperCase() !== expectedCurrency.toUpperCase()) {
      addFinding(ctx, 'currency_mismatch', g.paymentId, {
        ...base,
        orderId: effectiveOrderId,
        captureId: cap?.id ?? null,
        details: { expectedCurrency, providerCurrency: g.currency }
      });
    }

    if (!order) continue;
    const tickets = ticketCounts.get(order.id) ?? 0;
    if (order.status === 'pending') {
      // Taze bekleyen sipariş expire-orders mutabakatının alanı (tekrarlanmaz)
      const expired = order.expiresAt ? ctx.now.getTime() - order.expiresAt.getTime() : 0;
      if (expired > PENDING_GRACE_MS && !cap) {
        addFinding(ctx, 'lost_callback', g.paymentId, { ...base, orderId: order.id, actualMinor: g.amountMinor });
      }
      continue;
    }
    if (order.status === 'cancelled') {
      if (!cap || (cap.status !== 'refunded' && cap.status !== 'resolved' && cap.status !== 'refund_required')) {
        addFinding(ctx, 'capture_on_cancelled_order', g.paymentId, {
          ...base,
          orderId: order.id,
          captureId: cap?.id ?? null,
          actualMinor: g.amountMinor,
          details: { captureStatus: cap?.status ?? null }
        });
      }
      continue;
    }
    if (order.status === 'paid') {
      if (tickets === 0 && (!cap || cap.status === 'fulfilled')) {
        addFinding(ctx, 'paid_without_tickets', order.id, { ...base, orderId: order.id, captureId: cap?.id ?? null });
      }
      if (!cap) {
        addFinding(ctx, 'capture_missing', g.paymentId, { ...base, orderId: order.id, actualMinor: g.amountMinor, details: { tickets } });
      }
    }
  }
}

async function compareProviderRefunds(ctx: Ctx, txs: ObservedTx[]): Promise<void> {
  const refundTxs = txs.filter((t) => isRefundType(t.transactionType));
  if (refundTxs.length === 0) return;
  const convIds = [...new Set(refundTxs.map((t) => t.conversationId).filter(isUuid))];
  const locals = convIds.length
    ? await prisma.paymentRefund.findMany({
        where: { id: { in: convIds } },
        select: { id: true, orderId: true, status: true, amountMinor: true, captureId: true, providerPaymentId: true, currency: true }
      })
    : [];
  const localById = new Map(locals.map((r) => [r.id, r]));
  // Bir iade birden fazla kırılım isteği olabilir → aynı conversationId'li tüm gözlemler
  const allForLocals = locals.length ? await observed(ctx, { conversationIds: locals.map((r) => r.id) }) : [];
  const providerSum = new Map<string, number>();
  const seen = new Set<string>();
  for (const t of allForLocals) {
    if (!isRefundType(t.transactionType) || !t.conversationId || seen.has(txKey(t))) continue;
    seen.add(txKey(t));
    providerSum.set(t.conversationId, (providerSum.get(t.conversationId) ?? 0) + (t.amountMinor ?? 0));
  }

  const unmatched = refundTxs.filter((t) => !(t.conversationId && localById.has(t.conversationId)));
  const capturesByPid = new Map<string, { id: string; orderId: string }>();
  const pids = [...new Set(unmatched.map((t) => t.paymentId).filter((p): p is string => !!p))];
  if (pids.length) {
    const caps = await prisma.paymentCapture.findMany({
      where: { provider: ctx.provider, providerPaymentId: { in: pids } },
      select: { id: true, orderId: true, providerPaymentId: true }
    });
    for (const c of caps) capturesByPid.set(c.providerPaymentId, c);
  }
  for (const t of unmatched) {
    const cap = t.paymentId ? capturesByPid.get(t.paymentId) : undefined;
    addFinding(ctx, 'refund_at_provider_not_local', `${t.transactionType}:${t.transactionId}`, {
      providerPaymentId: t.paymentId,
      providerTxId: t.transactionId,
      businessDate: t.businessDate,
      orderId: cap?.orderId ?? null,
      captureId: cap?.id ?? null,
      actualMinor: t.amountMinor,
      currency: t.currency,
      details: { transactionType: t.transactionType, afterSettlement: t.afterSettlement }
    });
  }

  for (const r of locals) {
    const actual = providerSum.get(r.id) ?? 0;
    const base = {
      orderId: r.orderId,
      refundId: r.id,
      captureId: r.captureId,
      providerPaymentId: r.providerPaymentId,
      expectedMinor: r.amountMinor,
      actualMinor: actual,
      currency: r.currency
    };
    if (r.status === 'succeeded') {
      if (differs(r.amountMinor, actual)) addFinding(ctx, 'refund_amount_mismatch', r.id, base);
    } else if (r.status === 'failed') {
      addFinding(ctx, 'refund_failed_locally_at_provider', r.id, base);
    } else {
      addFinding(ctx, 'refund_unknown_confirmed_at_provider', r.id, { ...base, details: { localStatus: r.status } });
    }
  }
}

/** Yerelde ödendi/iade edildi görünen kayıtlar sağlayıcıda var mı? */
async function compareLocalSide(ctx: Ctx, date: string): Promise<void> {
  const { start, end } = istanbulDayRange(date);
  const [captures, legacy] = await Promise.all([
    prisma.paymentCapture.findMany({
      where: { provider: ctx.provider, createdAt: { gte: start, lt: end } },
      select: { id: true, orderId: true, providerPaymentId: true, amountMinor: true }
    }),
    prisma.order.findMany({
      where: {
        paymentProvider: ctx.provider,
        paidAt: { gte: start, lt: end },
        paymentId: { not: null },
        deletedAt: null,
        status: { in: ['paid', 'refunded'] }
      },
      select: { id: true, paymentId: true, total: true }
    })
  ]);
  const candidates = new Map<string, { orderId: string; captureId: string | null; amountMinor: number | null }>();
  for (const o of legacy) candidates.set(o.paymentId!, { orderId: o.id, captureId: null, amountMinor: toMinor(o.total) });
  for (const c of captures) candidates.set(c.providerPaymentId, { orderId: c.orderId, captureId: c.id, amountMinor: c.amountMinor });
  await verifyLocalPayments(ctx, candidates, date);

  const refunds = await prisma.paymentRefund.findMany({
    where: {
      provider: ctx.provider,
      status: 'succeeded',
      OR: [{ resolvedAt: { gte: start, lt: end } }, { resolvedAt: null, updatedAt: { gte: start, lt: end } }]
    },
    select: { id: true, orderId: true, amountMinor: true, providerRefundId: true, captureId: true, providerPaymentId: true }
  });
  await verifyLocalRefunds(ctx, refunds.filter((r) => !(r.providerRefundId ?? '').startsWith('local:')), date);
}

async function verifyLocalPayments(
  ctx: Ctx,
  candidates: Map<string, { orderId: string; captureId: string | null; amountMinor: number | null }>,
  date: string | null
): Promise<void> {
  if (candidates.size === 0) return;
  const seen = new Set(
    (await observed(ctx, { paymentIds: [...candidates.keys()] }))
      .filter((t) => t.transactionType === 'PAYMENT' && t.paymentId)
      .map((t) => t.paymentId!)
  );
  for (const [pid, c] of candidates) {
    if (seen.has(pid)) continue;
    const details = await detailsFor(ctx, c.orderId);
    if (details === null) continue; // ertelendi → çalıştırma succeeded olmaz
    const match = details.find((d) => d.paymentId === pid);
    if (match && isConfirmedStatus(match.status)) continue;
    const tickets = await prisma.purchasedTicket.count({ where: { orderId: c.orderId, deletedAt: null } });
    if (match && !isConfirmedStatus(match.status)) {
      addFinding(ctx, 'provider_status_unrecognized', pid, {
        orderId: c.orderId,
        captureId: c.captureId,
        providerPaymentId: pid,
        businessDate: date,
        details: { providerStatus: match.status, tickets }
      });
      continue;
    }
    addFinding(ctx, tickets > 0 ? 'tickets_unverified_payment' : 'local_payment_not_at_provider', pid, {
      orderId: c.orderId,
      captureId: c.captureId,
      providerPaymentId: pid,
      businessDate: date,
      expectedMinor: c.amountMinor,
      details: { tickets }
    });
  }
}

async function verifyLocalRefunds(
  ctx: Ctx,
  refunds: Array<{ id: string; orderId: string; amountMinor: number; captureId: string | null; providerPaymentId: string | null }>,
  date: string | null
): Promise<void> {
  if (refunds.length === 0) return;
  const seen = new Set(
    (await observed(ctx, { conversationIds: refunds.map((r) => r.id) }))
      .filter((t) => isRefundType(t.transactionType) && t.conversationId)
      .map((t) => t.conversationId!)
  );
  for (const r of refunds) {
    if (seen.has(r.id)) continue;
    const details = await detailsFor(ctx, r.orderId);
    if (details === null) continue;
    const found = details.some((p) => p.items.some((it) => it.refunds.some((x) => x.conversationId === r.id && isConfirmedStatus(x.status))));
    if (found) continue;
    addFinding(ctx, 'refund_local_not_at_provider', r.id, {
      orderId: r.orderId,
      refundId: r.id,
      captureId: r.captureId,
      providerPaymentId: r.providerPaymentId,
      businessDate: date,
      expectedMinor: r.amountMinor
    });
  }
}

/** Sonucu belirsiz kalmış iadeler sağlayıcıda var mı? (tarih bağımsız, sınırlı) */
async function checkUnknownRefunds(ctx: Ctx, where: Prisma.PaymentRefundWhereInput = {}): Promise<void> {
  const unknown = await prisma.paymentRefund.findMany({
    where: {
      provider: ctx.provider,
      status: { in: ['unknown', 'manual_review'] },
      updatedAt: { lt: new Date(ctx.now.getTime() - UNKNOWN_REFUND_MIN_AGE_MS) },
      ...where
    },
    select: { id: true, orderId: true, amountMinor: true, status: true, captureId: true, providerPaymentId: true, currency: true },
    orderBy: { updatedAt: 'asc' },
    take: 20
  });
  for (const r of unknown) {
    const seen = (await observed(ctx, { conversationIds: [r.id] })).filter((t) => isRefundType(t.transactionType));
    if (seen.length) continue; // compareProviderRefunds bulgusunu üretir
    const details = await detailsFor(ctx, r.orderId);
    if (details === null) continue;
    const matched = details.flatMap((p) => p.items.flatMap((it) => it.refunds.filter((x) => x.conversationId === r.id && isConfirmedStatus(x.status))));
    const base = {
      orderId: r.orderId,
      refundId: r.id,
      captureId: r.captureId,
      providerPaymentId: r.providerPaymentId,
      expectedMinor: r.amountMinor,
      currency: r.currency
    };
    if (matched.length) {
      addFinding(ctx, 'refund_unknown_confirmed_at_provider', r.id, {
        ...base,
        actualMinor: matched.reduce((s, x) => s + (x.amountMinor ?? 0), 0),
        details: { localStatus: r.status }
      });
    } else {
      addFinding(ctx, 'refund_unknown_not_at_provider', r.id, { ...base, actualMinor: 0, details: { localStatus: r.status } });
    }
  }
}

// ── Kilit ──────────────────────────────────────────────────────────

// Kolonlar `timestamp` (saat dilimsiz) ve Prisma onlara UTC yazar (heartbeat).
// Ham SQL'de `now()` oturum saat dilimine çevrilir; UTC dışı oturumda kilit
// yanlış "bayat" görünür ve iki çalışma eşzamanlı başlayabilirdi → hep UTC.
async function acquireLock(provider: string, runId: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ run_id: string; prev: string | null }>>`
    INSERT INTO provider_recon_locks (provider, run_id, acquired_at, heartbeat_at)
    VALUES (${provider}, ${runId}::uuid, (now() AT TIME ZONE 'UTC'), (now() AT TIME ZONE 'UTC'))
    ON CONFLICT (provider) DO UPDATE
      SET run_id = EXCLUDED.run_id, acquired_at = (now() AT TIME ZONE 'UTC'), heartbeat_at = (now() AT TIME ZONE 'UTC')
      WHERE provider_recon_locks.heartbeat_at < (now() AT TIME ZONE 'UTC') - make_interval(secs => ${LOCK_STALE_MS / 1000})
    RETURNING run_id::text AS run_id, NULL::text AS prev`;
  return rows.length === 1 && rows[0].run_id === runId;
}

async function heartbeat(ctx: Ctx): Promise<void> {
  if (!ctx.persist || !ctx.runId) return;
  await prisma.providerReconLock.updateMany({ where: { provider: ctx.provider, runId: ctx.runId }, data: { heartbeatAt: new Date() } });
  await prisma.providerReconRun.update({
    where: { id: ctx.runId },
    data: { heartbeatAt: new Date(), pagesFetched: ctx.stats.pagesFetched, transactionsSeen: ctx.stats.transactionsSeen }
  });
}

async function releaseLock(provider: string, runId: string): Promise<void> {
  await prisma.providerReconLock.deleteMany({ where: { provider, runId } }).catch(() => {});
}

// ── Kapsam ─────────────────────────────────────────────────────────

export function scopeKeyOf(scope: ReconScope, now: Date): string {
  switch (scope.type) {
    case 'daily': {
      const { from, to } = dailyDates(scope, now);
      return `daily:${from}..${to}`;
    }
    case 'range':
      return `range:${scope.from}..${scope.to}`;
    case 'order':
      return `order:${scope.orderId}`;
    case 'payment':
      return `payment:${scope.paymentId}`;
    case 'refund':
      return `refund:${scope.refundId}`;
  }
}

function dailyDates(scope: { lookbackDays?: number }, now: Date) {
  const lookback = Math.min(Math.max(scope.lookbackDays ?? DEFAULT_LOOKBACK_DAYS, 1), 14);
  const to = addDays(istanbulDate(now), -1); // bugün henüz tamamlanmadı
  return { from: addDays(to, -(lookback - 1)), to };
}

export function validateScope(scope: ReconScope, now: Date): void {
  if (scope.type === 'range') {
    if (!isBusinessDate(scope.from) || !isBusinessDate(scope.to) || scope.from > scope.to) {
      throw new ReconBlockedError('INVALID_RANGE', 'Geçersiz tarih aralığı');
    }
    if (scope.to > istanbulDate(now)) throw new ReconBlockedError('INVALID_RANGE', 'Gelecek tarih');
    if (enumerateDates(scope.from, scope.to).length > MAX_RANGE_DAYS) {
      throw new ReconBlockedError('RANGE_TOO_LONG', `En fazla ${MAX_RANGE_DAYS} gün`);
    }
  }
  if ((scope.type === 'order' || scope.type === 'refund') && !isUuid(scope.type === 'order' ? scope.orderId : scope.refundId)) {
    throw new ReconBlockedError('INVALID_ID', 'Geçersiz kimlik');
  }
  if (scope.type === 'payment' && !/^\d{1,30}$/.test(scope.paymentId)) {
    throw new ReconBlockedError('INVALID_ID', 'Geçersiz ödeme kimliği');
  }
}

// ── Ana giriş ──────────────────────────────────────────────────────

export async function runProviderReconciliation(opts: RunOptions): Promise<RunResult> {
  const now = opts.now ?? new Date();
  const mode = opts.mode;
  if (mode !== 'dry_run' && mode !== 'reconciliation') {
    throw new ReconBlockedError('INVALID_MODE', 'Geçersiz mod');
  }
  validateScope(opts.scope, now);
  const writesBlocked = isDatabaseWriteBlocked();
  if (mode !== 'dry_run' && writesBlocked) {
    throw new ReconBlockedError('PREVIEW_READ_ONLY', `${getDeploymentEnv()} ortamında yalnızca dry_run çalışabilir`);
  }
  await ensureDbConnection();

  const source = opts.source ?? createIyzicoReconSource();
  const scopeKey = scopeKeyOf(opts.scope, now);
  const ctx: Ctx = {
    provider: source.provider,
    mode,
    persist: !writesBlocked,
    runId: null,
    source,
    now,
    deadline: Date.now() + (opts.budgetMs ?? DEFAULT_BUDGET_MS),
    maxDetailLookups: opts.maxDetailLookups ?? DEFAULT_MAX_DETAIL_LOOKUPS,
    mem: new Map(),
    drafts: new Map(),
    flushed: new Set(),
    stats: { pagesFetched: 0, transactionsSeen: 0, detailLookups: 0, detailDeferred: 0 },
    detailCache: new Map()
  };
  const result: RunResult = {
    runId: null,
    persisted: ctx.persist,
    mode,
    scopeKey,
    status: 'failed',
    datesProcessed: [],
    datesPending: [],
    pagesFetched: 0,
    transactionsSeen: 0,
    detailLookups: 0,
    detailDeferred: 0,
    findingsCount: 0,
    findingsByType: {}
  };

  let lockRunId: string | null = null;
  try {
    if (ctx.persist) {
      const candidateId = randomUUID();
      if (!(await acquireLock(ctx.provider, candidateId))) {
        return { ...result, status: 'aborted', errorCode: 'RECON_LOCKED' };
      }
      lockRunId = candidateId;
      // Kilidi devraldıysak eski "running" çalıştırmalar çökmüş demektir
      await prisma.providerReconRun.updateMany({
        where: { provider: ctx.provider, status: 'running' },
        data: { status: 'aborted', errorCode: 'STALE_LOCK_TAKEN_OVER', finishedAt: new Date() }
      });
      ctx.runId = await openRun(ctx, opts, scopeKey, candidateId);
      if (ctx.runId !== candidateId) {
        await prisma.providerReconLock.update({ where: { provider: ctx.provider }, data: { runId: ctx.runId } });
        lockRunId = ctx.runId;
      }
      result.runId = ctx.runId;
    }

    if (opts.scope.type === 'daily' || opts.scope.type === 'range') {
      await runDates(ctx, opts.scope, result);
    } else {
      await runTarget(ctx, opts.scope, result);
    }
    await flushFindings(ctx);
  } catch (err) {
    result.status = 'failed';
    result.errorCode = err instanceof ReconBlockedError || err instanceof ProviderReportingError ? err.code : 'INTERNAL_ERROR';
    console.error('[provider-recon] run failed', result.errorCode, err instanceof Error ? err.name : 'error');
  } finally {
    result.pagesFetched = ctx.stats.pagesFetched;
    result.transactionsSeen = ctx.stats.transactionsSeen;
    result.detailLookups = ctx.stats.detailLookups;
    result.detailDeferred = ctx.stats.detailDeferred;
    result.findingsCount = ctx.drafts.size;
    for (const d of ctx.drafts.values()) result.findingsByType[d.type] = (result.findingsByType[d.type] ?? 0) + 1;
    if (mode === 'dry_run') result.findings = [...ctx.drafts.values()].slice(0, DRY_RUN_SAMPLE);
    if (ctx.persist && ctx.runId) {
      await closeRun(ctx, result).catch((e) => console.error('[provider-recon] close failed', e instanceof Error ? e.name : 'error'));
    }
    if (lockRunId) await releaseLock(ctx.provider, lockRunId);
  }
  return result;
}

async function openRun(ctx: Ctx, opts: RunOptions, scopeKey: string, newId: string): Promise<string> {
  // Kesintiye uğramış aynı kapsamlı reconciliation çalıştırması → devam
  if (ctx.mode === 'reconciliation' && (opts.scope.type === 'daily' || opts.scope.type === 'range')) {
    const prev = await prisma.providerReconRun.findFirst({
      where: { provider: ctx.provider, scopeKey, mode: 'reconciliation', status: { in: ['partial', 'failed', 'aborted'] } },
      orderBy: { startedAt: 'desc' }
    });
    if (prev) {
      await prisma.providerReconRun.update({
        where: { id: prev.id },
        data: { status: 'running', heartbeatAt: new Date(), finishedAt: null, errorCode: null, errorMessage: null }
      });
      return prev.id;
    }
  }
  await prisma.providerReconRun.create({
    data: {
      id: newId,
      provider: ctx.provider,
      mode: ctx.mode,
      scopeType: opts.scope.type,
      scopeKey,
      scope: opts.scope as unknown as Prisma.InputJsonValue,
      trigger: opts.trigger ?? 'manual',
      startedBy: isUuid(opts.actorId ?? null) ? opts.actorId! : null
    }
  });
  return newId;
}

async function closeRun(ctx: Ctx, result: RunResult): Promise<void> {
  await prisma.providerReconRun.update({
    where: { id: ctx.runId! },
    data: {
      status: result.status,
      finishedAt: new Date(),
      heartbeatAt: new Date(),
      pagesFetched: result.pagesFetched,
      transactionsSeen: result.transactionsSeen,
      findingsCount: result.findingsCount,
      errorCode: result.errorCode ?? null,
      summary: {
        datesProcessed: result.datesProcessed,
        datesPending: result.datesPending,
        detailLookups: result.detailLookups,
        detailDeferred: result.detailDeferred,
        findingsByType: result.findingsByType
      }
    }
  });
}

/** Önceki yarım kalmış reconciliation çalıştırmalarının işlenmemiş günleri */
async function carryOverDates(ctx: Ctx, exclude: string): Promise<{ dates: string[]; runIds: string[] }> {
  if (!ctx.persist || ctx.mode !== 'reconciliation') return { dates: [], runIds: [] };
  const since = new Date(ctx.now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const runs = await prisma.providerReconRun.findMany({
    where: {
      provider: ctx.provider,
      mode: 'reconciliation',
      scopeType: { in: ['daily', 'range'] },
      status: { in: ['partial', 'failed', 'aborted'] },
      startedAt: { gte: since },
      id: { not: exclude }
    },
    include: { checkpoints: { where: { status: { not: 'done' } }, select: { businessDate: true } } }
  });
  const dates = new Set<string>();
  for (const r of runs) for (const c of r.checkpoints) dates.add(c.businessDate);
  return { dates: [...dates], runIds: runs.map((r) => r.id) };
}

async function runDates(ctx: Ctx, scope: Extract<ReconScope, { type: 'daily' | 'range' }>, result: RunResult) {
  const { from, to } = scope.type === 'daily' ? dailyDates(scope, ctx.now) : scope;
  const carry = scope.type === 'daily' && ctx.runId ? await carryOverDates(ctx, ctx.runId) : { dates: [], runIds: [] };
  const dates = [...new Set([...carry.dates, ...enumerateDates(from, to)])].sort();

  let failures = 0;
  for (const date of dates) {
    if (Date.now() > ctx.deadline) {
      result.datesPending.push(date);
      continue;
    }
    const done = await processDate(ctx, date);
    if (done === 'done') result.datesProcessed.push(date);
    else {
      result.datesPending.push(date);
      if (done === 'failed') failures += 1;
    }
  }
  if (result.datesPending.length === 0) {
    // daily: tüm eski belirsiz iadeler (en eski 20); range: yalnızca aralıkta açılanlar
    await checkUnknownRefunds(
      ctx,
      scope.type === 'range'
        ? { createdAt: { gte: istanbulDayRange(from).start, lt: istanbulDayRange(to).end } }
        : {}
    );
  }
  await flushFindings(ctx);

  const complete = result.datesPending.length === 0 && ctx.stats.detailDeferred === 0;
  result.status = complete ? 'succeeded' : result.datesProcessed.length || ctx.stats.pagesFetched ? 'partial' : 'failed';
  if (!complete && failures) result.errorCode = 'PAGE_FETCH_FAILED';
  else if (!complete && ctx.stats.detailDeferred) result.errorCode = 'VERIFICATION_DEFERRED';
  else if (!complete) result.errorCode = 'BUDGET_EXHAUSTED';

  // Önceki yarım çalıştırmaların günleri bu çalıştırmada tamamlandıysa kapat
  if (complete && carry.runIds.length) {
    await prisma.providerReconRun.updateMany({
      where: { id: { in: carry.runIds } },
      data: { status: 'aborted', errorCode: `SUPERSEDED_BY:${ctx.runId}` }
    });
  }
}

/** Bir günün bütün sayfaları + karşılaştırma. Sayfa checkpoint'inden devam eder. */
async function processDate(ctx: Ctx, date: string): Promise<'done' | 'partial' | 'failed'> {
  let cp = ctx.persist && ctx.runId
    ? await prisma.providerReconCheckpoint.upsert({
        where: { runId_businessDate: { runId: ctx.runId, businessDate: date } },
        create: { runId: ctx.runId, businessDate: date },
        update: {}
      })
    : null;
  if (cp?.status === 'done') return 'done';
  // dry_run devam ettirilmez (gözlem saklanmaz) → baştan
  let page = cp && ctx.mode === 'reconciliation' ? cp.lastPage + 1 : 1;
  let total: number | null = cp && ctx.mode === 'reconciliation' ? cp.totalPages : null;

  while (total === null || page <= total) {
    if (Date.now() > ctx.deadline) return 'partial';
    if (page > MAX_PAGES_PER_DAY) break;
    let res;
    try {
      res = await ctx.source.listTransactions(date, page);
    } catch (err) {
      const code = err instanceof ProviderReportingError ? err.code : 'PROVIDER_UNREACHABLE';
      if (cp) {
        cp = await prisma.providerReconCheckpoint.update({
          where: { id: cp.id },
          data: { status: 'failed', attempts: { increment: 1 }, lastError: code }
        });
      }
      console.warn('[provider-recon] page failed', date, page, code);
      return 'failed';
    }
    ctx.stats.pagesFetched += 1;
    ctx.stats.transactionsSeen += res.transactions.length;
    await saveObserved(
      ctx,
      res.transactions.map((t) => ({ ...t, businessDate: providerBusinessDate(t.transactionDate, date) }))
    );
    // Sayfa sayısı çalışma sırasında artabilir (geç gelen işlem) → en günceli
    total = res.totalPageCount;
    if (cp) {
      cp = await prisma.providerReconCheckpoint.update({
        where: { id: cp.id },
        data: { lastPage: page, totalPages: total, status: 'pending', lastError: null }
      });
    }
    await heartbeat(ctx);
    if (total === 0) break;
    page += 1;
  }

  const txs = await observed(ctx, { dates: [date] });
  await comparePayments(ctx, groupPayments(txs));
  await compareProviderRefunds(ctx, txs);
  await compareLocalSide(ctx, date);
  await flushFindings(ctx);

  if (cp) await prisma.providerReconCheckpoint.update({ where: { id: cp.id }, data: { status: 'done' } });
  return 'done';
}

async function runTarget(ctx: Ctx, scope: Extract<ReconScope, { type: 'order' | 'payment' | 'refund' }>, result: RunResult) {
  let orderId: string | null = null;
  if (scope.type === 'order') orderId = scope.orderId;
  if (scope.type === 'refund') {
    orderId = (await prisma.paymentRefund.findUnique({ where: { id: scope.refundId }, select: { orderId: true } }))?.orderId ?? null;
  }
  if (scope.type === 'payment') {
    orderId =
      (await prisma.paymentCapture.findFirst({ where: { provider: ctx.provider, providerPaymentId: scope.paymentId }, select: { orderId: true } }))?.orderId ??
      null;
    if (!orderId) {
      const obs = await observed(ctx, { paymentIds: [scope.paymentId] });
      orderId = obs.map((t) => t.conversationId).find(isUuid) ?? null;
    }
    if (!orderId) {
      // SDK paymentId ile detay sorgusu desteklemiyor (bkz. source.ts)
      result.status = 'failed';
      result.errorCode = 'PAYMENT_NOT_LINKED';
      return;
    }
  }
  if (!orderId) {
    result.status = 'failed';
    result.errorCode = 'NOT_FOUND';
    return;
  }
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, paymentId: true, total: true, status: true } });
  if (!order) {
    result.status = 'failed';
    result.errorCode = 'NOT_FOUND';
    return;
  }

  ctx.maxDetailLookups = Math.max(ctx.maxDetailLookups, 1);
  const details = await detailsFor(ctx, order.id);
  if (details === null) {
    result.status = 'failed';
    result.errorCode = 'PROVIDER_UNREACHABLE';
    return;
  }
  ctx.stats.transactionsSeen += details.length;
  for (const d of details) {
    if (!isConfirmedStatus(d.status)) {
      addFinding(ctx, 'provider_status_unrecognized', d.paymentId, {
        orderId: order.id,
        providerPaymentId: d.paymentId,
        details: { providerStatus: d.status }
      });
    }
  }
  const txs = await observed(ctx, { conversationIds: [order.id], paymentIds: details.map((d) => d.paymentId) });
  await comparePayments(ctx, groupPayments(txs));
  await compareProviderRefunds(ctx, txs);

  const [captures, refunds] = await Promise.all([
    prisma.paymentCapture.findMany({ where: { provider: ctx.provider, orderId: order.id }, select: { id: true, providerPaymentId: true, amountMinor: true } }),
    prisma.paymentRefund.findMany({
      where: { provider: ctx.provider, orderId: order.id, status: 'succeeded' },
      select: { id: true, orderId: true, amountMinor: true, providerRefundId: true, captureId: true, providerPaymentId: true }
    })
  ]);
  const candidates = new Map<string, { orderId: string; captureId: string | null; amountMinor: number | null }>();
  if (order.paymentId && order.status !== 'pending') {
    candidates.set(order.paymentId, { orderId: order.id, captureId: null, amountMinor: toMinor(order.total) });
  }
  for (const c of captures) candidates.set(c.providerPaymentId, { orderId: order.id, captureId: c.id, amountMinor: c.amountMinor });
  await verifyLocalPayments(ctx, candidates, null);
  await verifyLocalRefunds(ctx, refunds.filter((r) => !(r.providerRefundId ?? '').startsWith('local:')), null);
  await checkUnknownRefunds(ctx, { orderId: order.id });

  result.status = ctx.stats.detailDeferred === 0 ? 'succeeded' : 'partial';
  if (ctx.stats.detailDeferred) result.errorCode = 'VERIFICATION_DEFERRED';
}
