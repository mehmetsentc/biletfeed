/**
 * RC muhasebe dayanıklılığı — ödeme/iade sonrası muhasebe işinin kalıcı takibi.
 *
 * Her ödenmiş sipariş (`sale:<orderId>`) ve her muhasebeye yansıyacak iade
 * (`refund:<refundId>`) için `accounting_jobs` satırı tutulur. Satır, ödeme/iade
 * transaction'ı içinde (atomik) açılır; iş `after()` ile hemen, başarısız olursa
 * muhasebe cron'u (`/api/cron/accounting`) ile yeniden çalıştırılır.
 *
 * Adımlar (steps JSON) ayrı ayrı izlenir; DB adımları idempotenttir (tekil
 * indeksler) ve güvenle tekrarlanır. DIŞ SAĞLAYICI adımları (e-belge gönderimi,
 * e-belge iptali, e-posta) için kural:
 *  - çağrıdan ÖNCE adım `started` olarak kalıcı yazılır;
 *  - sonuç yazılamadan süreç düşerse adım `started` kalır → sonraki çalıştırma
 *    sağlayıcıyı YENİDEN ÇAĞIRMAZ, sonucu "bilinmiyor" sayar ve işi
 *    `manual_review`'a alır (çift e-belge riski);
 *  - başarısız/bilinmeyen e-belge sonucu otomatik yeniden denenmez (admin,
 *    sağlayıcı panelinden doğrulayıp mevcut "e-belge gönder" aracını kullanır).
 *
 * Tahsilat başarısı (`payment_captures`) ile fatura/muhasebe başarısı (bu
 * tablo) ayrı ayrı görünür: ödeme alınmış ama faturası kesilememiş sipariş
 * admin finans kuyruğunda listelenir.
 */
import type { AccountingJob, Prisma, PrismaClient } from '@prisma/client';
import { resolveOrderInvoiceBilling } from '@/lib/accounting/order-billing';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { logAccountingAudit } from '@/lib/accounting/audit';
import {
  activeSaleInvoiceWhere,
  createCreditNoteForRefund,
  createSaleInvoice
} from '@/lib/accounting/invoice';
import { reconcilePayment, markReconciliationRefunded } from '@/lib/accounting/reconciliation';
import {
  cancelPayoutsForOrder,
  computePayoutAmounts,
  scheduleOrganizerPayout
} from '@/lib/accounting/commission';
import { deferRevenueRecognition, reverseRevenueForOrder } from '@/lib/accounting/revenue';
import { readEInvoiceMeta } from '@/lib/accounting/einvoice/meta';

type Db = PrismaClient | Prisma.TransactionClient;

export const ACCOUNTING_JOB_MAX_ATTEMPTS = 8;
/** `processing` bu süreden uzun kalırsa süreç düşmüş sayılır ve iş geri alınır */
export const ACCOUNTING_JOB_STALE_MS = 15 * 60 * 1000;
const BASE_BACKOFF_MS = 5 * 60 * 1000;
const MAX_BACKOFF_MS = 6 * 60 * 60 * 1000;
/** Banka (EFT) iadesine devredilen iade de muhasebeye yansır (lib/payments/refunds.ts) */
const BANK_FALLBACK_CODE = 'bank_refund_requested';
/**
 * Banka (EFT) iadesine devredilen iade ancak admin EFT'yi `completed` yaptığında
 * kesinleşir (lib/services/bank-refund.ts bu geçişte iade satırına
 * resolutionNote='bank_completed:<ref>' yazar). Devir anında muhasebe açılmaz.
 */
const BANK_COMPLETED_NOTE_PREFIX = 'bank_completed:';

/** Muhasebeye yansıyacak (para gerçekten iade edilmiş) iade satırı koşulu */
export const SETTLED_REFUND_WHERE: Prisma.PaymentRefundWhereInput = {
  OR: [
    { status: 'succeeded' },
    {
      status: 'failed',
      errorCode: BANK_FALLBACK_CODE,
      resolutionNote: { startsWith: BANK_COMPLETED_NOTE_PREFIX }
    }
  ]
};

function isRefundSettled(refund: { status: string; errorCode: string | null; resolutionNote: string | null }): boolean {
  return (
    refund.status === 'succeeded' ||
    (refund.status === 'failed' &&
      refund.errorCode === BANK_FALLBACK_CODE &&
      (refund.resolutionNote ?? '').startsWith(BANK_COMPLETED_NOTE_PREFIX))
  );
}
/** Fatura kesilmeyen ödeme türleri (davetiye, baskı) */
const NON_INVOICED_PROVIDERS = ['invitation', 'print'];

export type StepStatus = 'started' | 'done' | 'skipped' | 'failed' | 'unknown';
export type StepState = {
  status: StepStatus;
  at: string;
  detail?: string;
  invoiceId?: string;
};
export type JobSteps = Record<string, StepState>;

export function saleJobKey(orderId: string): string {
  return `sale:${orderId}`;
}

export function refundJobKey(refundId: string): string {
  return `refund:${refundId}`;
}

export function accountingBackoffMs(attempts: number): number {
  const n = Math.max(1, attempts);
  return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** (n - 1));
}

// ---------------------------------------------------------------------------
// Dış yan etkiler — testte enjekte edilebilir (gerçek sağlayıcı çağrılmaz)
// ---------------------------------------------------------------------------

type SubmitResult = { ok: boolean; status: string; error?: string; skipped?: boolean };
type CancelResult = { ok: boolean; error?: string };
type EmailResult = { status: string; error?: string };

export type AccountingJobDeps = {
  submitInvoice: (p: { invoiceId: string; buyerEmail?: string | null }) => Promise<SubmitResult>;
  cancelInvoice: (p: { invoiceId: string; reason: string }) => Promise<CancelResult>;
  sendInvoiceEmail: (p: { invoiceId: string; to: string; buyerName: string; eventTitle: string; orderId: string }) => Promise<EmailResult>;
  /** Yalnızca test: DB adımında hata enjeksiyonu */
  beforeStep?: (step: string, job: AccountingJob) => Promise<void> | void;
};

const defaultDeps: AccountingJobDeps = {
  submitInvoice: async (p) => {
    const { submitInvoiceToGib } = await import('@/lib/accounting/einvoice/submit');
    return submitInvoiceToGib(p);
  },
  cancelInvoice: async (p) => {
    const { cancelInvoiceOnChannel } = await import('@/lib/accounting/einvoice/cancel');
    return cancelInvoiceOnChannel(p);
  },
  sendInvoiceEmail: async (p) => {
    const { sendInvoiceEmailForInvoice } = await import('@/lib/accounting/email');
    return sendInvoiceEmailForInvoice(p);
  }
};

let depsOverride: Partial<AccountingJobDeps> | null = null;

/** Yalnızca testler: dış sağlayıcı çağrılarını sahteyle değiştir (null = varsayılan) */
export function __setAccountingJobDepsForTests(deps: Partial<AccountingJobDeps> | null): void {
  depsOverride = deps;
}

function deps(): AccountingJobDeps {
  return { ...defaultDeps, ...(depsOverride ?? {}) };
}

// ---------------------------------------------------------------------------
// Kuyruğa alma
// ---------------------------------------------------------------------------

/**
 * Ödenmiş sipariş(ler) için satış muhasebesi işi aç. İdempotent
 * (dedupe_key UNIQUE, ON CONFLICT DO NOTHING). Ödeme transaction'ı içinde
 * çağrılır: sipariş `paid` olduysa iş kaydı da vardır.
 */
export async function enqueueSaleAccounting(
  db: Db,
  orderIds: string[],
  source = 'fulfillment',
  /** İlk çalıştırma zamanı (cron kendi `now`unu verir); varsayılan şimdi */
  at: Date = new Date()
): Promise<void> {
  const ids = [...new Set(orderIds)].filter(Boolean);
  if (ids.length === 0) return;
  const now = at;
  await db.accountingJob.createMany({
    data: ids.map((orderId) => ({
      dedupeKey: saleJobKey(orderId),
      kind: 'sale' as const,
      orderId,
      source,
      nextAttemptAt: now
    })),
    skipDuplicates: true
  });
}

/** Muhasebeye yansıyacak iade (başarılı veya bankaya devredilmiş) için iş aç. İdempotent. */
export async function enqueueRefundAccounting(
  db: Db,
  refund: { id: string; orderId: string },
  source = 'refund',
  at: Date = new Date()
): Promise<void> {
  await db.accountingJob.createMany({
    data: [
      {
        dedupeKey: refundJobKey(refund.id),
        kind: 'refund' as const,
        orderId: refund.orderId,
        refundId: refund.id,
        source,
        nextAttemptAt: at
      }
    ],
    skipDuplicates: true
  });
}

// ---------------------------------------------------------------------------
// Çalıştırma
// ---------------------------------------------------------------------------

export type AccountingJobRunResult = {
  jobId: string;
  status: AccountingJob['status'] | 'not_claimed';
  reason?: string | null;
};

class DeferError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeferError';
  }
}

type Ctx = {
  job: AccountingJob;
  steps: JobSteps;
  review: string[];
  invoiceId: string | null;
};

function stamp(status: StepStatus, extra: Omit<StepState, 'status' | 'at'> = {}): StepState {
  return { status, at: new Date().toISOString(), ...extra };
}

async function saveSteps(ctx: Ctx): Promise<void> {
  await prisma.accountingJob.update({
    where: { id: ctx.job.id },
    data: {
      steps: ctx.steps as unknown as Prisma.InputJsonValue,
      invoiceId: ctx.invoiceId ?? undefined
    }
  });
}

async function setStep(ctx: Ctx, name: string, state: StepState): Promise<void> {
  ctx.steps[name] = state;
  await saveSteps(ctx);
}

/** DB adımı: tamamlandıysa atla; değilse çalıştır ve `done` yaz (hata → iş failed, yeniden denenir) */
async function dbStep(ctx: Ctx, name: string, fn: () => Promise<string | void>): Promise<void> {
  if (ctx.steps[name]?.status === 'done' || ctx.steps[name]?.status === 'skipped') return;
  await deps().beforeStep?.(name, ctx.job);
  const detail = await fn();
  await setStep(ctx, name, stamp('done', detail ? { detail } : {}));
}

/**
 * Dış sağlayıcı adımı (yeniden çağrılmaz).
 * - önceki çalıştırmada `started` kaldıysa → `unknown` + manuel inceleme
 * - önceki sonuç `failed`/`unknown` → manuel inceleme (otomatik tekrar yok)
 * - aksi halde `started` yazılır, çağrı yapılır, sonuç yazılır.
 */
async function externalStep(
  ctx: Ctx,
  name: string,
  reviewReason: string,
  call: () => Promise<{ outcome: 'done' | 'skipped' | 'failed' | 'unknown'; detail?: string }>,
  opts: { reviewOnFailure?: boolean } = {}
): Promise<void> {
  const reviewOnFailure = opts.reviewOnFailure !== false;
  const prev = ctx.steps[name];
  if (prev?.status === 'done' || prev?.status === 'skipped') return;
  if (prev?.status === 'started') {
    await setStep(ctx, name, stamp('unknown', { detail: 'Önceki çalıştırma sonucu yazamadan kesildi; sağlayıcı yeniden çağrılmadı' }));
    if (reviewOnFailure) ctx.review.push(`${reviewReason}_result_unknown`);
    return;
  }
  if (prev?.status === 'failed' || prev?.status === 'unknown') {
    if (reviewOnFailure) ctx.review.push(`${reviewReason}_${prev.status}`);
    return;
  }
  await setStep(ctx, name, stamp('started'));
  let res: { outcome: 'done' | 'skipped' | 'failed' | 'unknown'; detail?: string };
  try {
    res = await call();
  } catch (err) {
    // Çağrı istisnası (zaman aşımı, ağ): sağlayıcıda işlem gerçekleşmiş olabilir
    res = { outcome: 'unknown', detail: err instanceof Error ? err.message.slice(0, 300) : 'bilinmeyen hata' };
  }
  await setStep(ctx, name, stamp(res.outcome, res.detail ? { detail: res.detail.slice(0, 300) } : {}));
  if ((res.outcome === 'failed' || res.outcome === 'unknown') && reviewOnFailure) {
    ctx.review.push(`${reviewReason}_${res.outcome}`);
  }
}

/** e-belge gönderimi (satış faturası / iade faturası) */
async function einvoiceStep(ctx: Ctx, name: string, invoiceId: string, buyerEmail?: string | null): Promise<void> {
  if (!ctx.steps[name]) {
    // Fatura başka yoldan (admin "gönder" / eski sürüm) zaten gönderildiyse tekrar gönderme
    const inv = await prisma.invoice.findUnique({ where: { id: invoiceId }, select: { status: true, metadata: true } });
    const meta = readEInvoiceMeta(inv?.metadata);
    if (inv?.status === 'cancelled') {
      await setStep(ctx, name, stamp('skipped', { detail: 'fatura iptal' }));
      return;
    }
    if (meta.status) {
      const known = meta.status === 'accepted' || meta.status === 'submitted' || meta.status === 'pending' || meta.status === 'skipped';
      await setStep(ctx, name, stamp(known ? 'done' : 'failed', { detail: `mevcut e-belge durumu: ${meta.status}` }));
      if (!known) ctx.review.push('einvoice_failed');
      return;
    }
  }
  await externalStep(ctx, name, 'einvoice', async () => {
    const r = await deps().submitInvoice({ invoiceId, buyerEmail });
    // submitInvoiceToGib failSoft modda ok=true dönebilir; gerçek sonuç status'tadır
    if (r.status === 'accepted' || r.status === 'submitted' || r.status === 'pending') {
      return { outcome: 'done', detail: r.status };
    }
    if (r.status === 'skipped') return { outcome: 'skipped', detail: 'e-belge kanalı kapalı (mali belge düzenlenmedi)' };
    return { outcome: 'failed', detail: r.error ?? r.status };
  });
}

async function runSale(ctx: Ctx): Promise<void> {
  const { job } = ctx;
  const order = await prisma.order.findFirst({
    where: { id: job.orderId, deletedAt: null },
    include: {
      user: { include: { billingProfile: true } },
      event: { select: { title: true, startDate: true, endDate: true } },
      items: { include: { ticketType: { select: { name: true } } } }
    }
  });
  if (!order) {
    ctx.review.push('order_not_found');
    return;
  }
  if (order.status !== 'paid' && ctx.steps.invoice?.status !== 'done') {
    // Fatura kesilmeden sipariş iade/iptal edildi: otomatik fatura+iade zinciri kurulmaz
    ctx.review.push(`order_not_paid:${order.status}`);
    return;
  }

  // 1) Satış faturası (DB, idempotent)
  if (ctx.steps.invoice?.status === 'done' && ctx.steps.invoice.invoiceId) {
    ctx.invoiceId = ctx.steps.invoice.invoiceId;
  } else {
    await deps().beforeStep?.('invoice', job);
    const active = await prisma.invoice.findFirst({
      where: activeSaleInvoiceWhere(order.id),
      orderBy: { createdAt: 'asc' },
      select: { id: true, invoiceNumber: true }
    });
    let invoice = active;
    if (!invoice) {
      const cancelled = await prisma.invoice.findFirst({
        where: { orderId: order.id, type: { not: 'credit_note' }, status: 'cancelled' },
        select: { id: true }
      });
      if (cancelled) {
        // Admin iptal etmiş: yeniden kesmek insan kararıdır
        await setStep(ctx, 'invoice', stamp('skipped', { detail: 'satış faturası iptal edilmiş; yeniden kesilmedi', invoiceId: cancelled.id }));
        ctx.review.push('sale_invoice_cancelled');
        return;
      }
      invoice = await createSaleInvoice(buildSaleInvoiceInput(order));
    }
    ctx.invoiceId = invoice.id;
    await setStep(ctx, 'invoice', stamp('done', { invoiceId: invoice.id, detail: invoice.invoiceNumber }));
  }
  const invoiceId = ctx.invoiceId!;

  // 2) e-belge (DIŞ — yeniden çağrılmaz)
  await einvoiceStep(ctx, 'einvoice', invoiceId, order.user.email ?? order.attendeeEmail);

  // 3–5) Mutabakat, hakediş, gelir (DB, idempotent)
  await dbStep(ctx, 'reconciliation', async () => {
    await reconcilePayment({
      orderId: order.id,
      provider: order.paymentProvider,
      providerRef: order.paymentId,
      expectedAmount: order.total
    });
  });
  await dbStep(ctx, 'payout', async () => {
    const amounts = computePayoutAmounts({
      subtotal: order.subtotal,
      total: order.total,
      commission: order.commission
    });
    await scheduleOrganizerPayout({
      orderId: order.id,
      organizerId: order.organizerId,
      eventId: order.eventId,
      grossAmount: amounts.grossAmount,
      commissionAmount: amounts.commissionAmount
    });
  });
  await dbStep(ctx, 'revenue', async () => {
    await deferRevenueRecognition({
      orderId: order.id,
      amount: order.total,
      eventDate: order.event.endDate
    });
  });

  // 6) Fatura e-postası (DIŞ, en iyi çaba; tekrar gönderilmez, işi incelemeye almaz)
  if (!ctx.steps.email) {
    const einv = ctx.steps.einvoice?.status;
    const to = order.user.email;
    const { getEInvoiceConfig } = await import('@/lib/accounting/einvoice/config');
    const cfg = getEInvoiceConfig();
    const skipResend = cfg.provider === 'parasut' && cfg.parasut.skipResendInvoice;
    if (!to || skipResend) {
      await setStep(ctx, 'email', stamp('skipped', { detail: !to ? 'alıcı e-postası yok' : 'Paraşüt e-postası kullanılıyor' }));
    } else if (einv !== 'done' && einv !== 'skipped') {
      await setStep(ctx, 'email', stamp('skipped', { detail: 'e-belge adımı tamamlanmadı' }));
    }
  }
  await externalStep(
    ctx,
    'email',
    'email',
    async () => {
      const r = await deps().sendInvoiceEmail({
        invoiceId,
        to: order.user.email!,
        buyerName: buildBuyerName(order),
        eventTitle: order.event.title,
        orderId: order.id
      });
      return r.status === 'sent' ? { outcome: 'done' } : { outcome: 'failed', detail: r.error ?? r.status };
    },
    { reviewOnFailure: false }
  );
}

async function runRefund(ctx: Ctx): Promise<void> {
  const { job } = ctx;
  if (!job.refundId) {
    ctx.review.push('refund_missing');
    return;
  }
  const refund = await prisma.paymentRefund.findUnique({
    where: { id: job.refundId },
    include: { order: { select: { id: true, status: true } } }
  });
  if (!refund) {
    ctx.review.push('refund_missing');
    return;
  }
  const settled = isRefundSettled(refund);
  if (!settled) {
    // Belirsiz/açık iade muhasebeye yansıtılmaz (iade sonuçlanınca yeniden kuyruğa alınır)
    ctx.review.push(`refund_not_settled:${refund.status}`);
    return;
  }

  // Satış muhasebesi bitmeden iade faturası kesilmez
  let saleJob = await prisma.accountingJob.findUnique({ where: { dedupeKey: saleJobKey(refund.orderId) } });
  if (saleJob && saleJob.status !== 'succeeded' && saleJob.status !== 'manual_review') {
    // Vadesi gelmiş satış işi önce çalıştırılır (ör. EFT tamamlandığında satış
    // muhasebesi hâlâ kuyruktaysa); bitmezse iade işi ertelenir.
    await runAccountingJob(saleJob.id);
    saleJob = await prisma.accountingJob.findUnique({ where: { id: saleJob.id } });
    if (saleJob && saleJob.status !== 'succeeded' && saleJob.status !== 'manual_review') {
      throw new DeferError('sale_accounting_pending');
    }
  }

  const fullyRefunded = refund.order.status === 'refunded';

  // 1) İade faturası (DB, iade başına tek)
  let creditId: string | null = ctx.steps.creditNote?.invoiceId ?? null;
  let originalId: string | null = null;
  if (ctx.steps.creditNote?.status !== 'done' && ctx.steps.creditNote?.status !== 'skipped') {
    await deps().beforeStep?.('creditNote', job);
    const credit = await createCreditNoteForRefund(refund.orderId, {
      refundId: refund.id,
      amount: refund.amountMinor / 100
    });
    if (credit) {
      creditId = credit.id;
      await setStep(ctx, 'creditNote', stamp('done', { invoiceId: credit.id, detail: credit.invoiceNumber }));
    } else {
      await setStep(ctx, 'creditNote', stamp('skipped', { detail: 'iade edilecek aktif satış faturası yok' }));
    }
  }
  if (creditId) {
    ctx.invoiceId = creditId;
    const credit = await prisma.invoice.findUnique({ where: { id: creditId }, select: { metadata: true } });
    const meta = (credit?.metadata ?? {}) as Record<string, unknown>;
    originalId = typeof meta.originalInvoiceId === 'string' ? meta.originalInvoiceId : null;
    // 2) İade faturası e-belgesi (DIŞ)
    await einvoiceStep(ctx, 'creditNoteEinvoice', creditId);
  }

  if (!fullyRefunded) {
    // Kısmi iade: yalnızca iade faturası (hakediş/gelir düzeltmesi mevcut akışta yok)
    return;
  }

  // 3) Tam iade: orijinal e-belgeyi kanalda iptal et (DIŞ)
  if (originalId) {
    const original = await prisma.invoice.findUnique({ where: { id: originalId }, select: { status: true } });
    if (original?.status === 'cancelled' && !ctx.steps.cancelOriginal) {
      await setStep(ctx, 'cancelOriginal', stamp('done', { detail: 'zaten iptal' }));
    }
    await externalStep(ctx, 'cancelOriginal', 'einvoice_cancel', async () => {
      const r = await deps().cancelInvoice({ invoiceId: originalId!, reason: 'order_refund' });
      return r.ok ? { outcome: 'done' } : { outcome: 'failed', detail: r.error };
    });
  }

  // 4) Hakediş iptali, gelir tersine çevirme, mutabakat işareti (DB)
  await dbStep(ctx, 'payoutCancel', async () => {
    const rows = await cancelPayoutsForOrder(refund.orderId, 'order_refund');
    return `${rows.length} hakediş iptal`;
  });
  await dbStep(ctx, 'revenueReverse', async () => {
    const rows = await reverseRevenueForOrder(refund.orderId);
    return `${rows.length} gelir kaydı tersine`;
  });
  await dbStep(ctx, 'reconciliationRefund', async () => {
    await markReconciliationRefunded(refund.orderId);
  });
  // Tam iade ters kaydının denetim izi (önceki processOrderRefundAccounting ile aynı eylem; iş başına bir kez)
  await dbStep(ctx, 'refundAudit', async () => {
    await logAccountingAudit({
      action: 'refund.processed',
      entityType: 'order',
      entityId: refund.orderId,
      after: {
        refundId: refund.id,
        creditNoteId: creditId,
        cancelledInvoiceId: originalId,
        accountingJobId: job.id
      }
    });
  });
}

/**
 * Tek bir işi sahiplenip çalıştırır. Sahiplenme koşullu UPDATE ile yapılır:
 * aynı iş iki yerde (after() + cron) aynı anda çalışmaz.
 */
export async function runAccountingJob(jobId: string, now: Date = new Date()): Promise<AccountingJobRunResult> {
  await ensureDbConnection();
  const staleBefore = new Date(now.getTime() - ACCOUNTING_JOB_STALE_MS);
  const claimed = await prisma.accountingJob.updateMany({
    where: {
      id: jobId,
      OR: [
        { status: { in: ['pending', 'failed'] }, nextAttemptAt: { lte: now } },
        { status: 'processing', lockedAt: { lt: staleBefore } }
      ]
    },
    data: { status: 'processing', lockedAt: now, attempts: { increment: 1 } }
  });
  if (claimed.count === 0) return { jobId, status: 'not_claimed' };

  const job = await prisma.accountingJob.findUniqueOrThrow({ where: { id: jobId } });
  const ctx: Ctx = {
    job,
    steps: { ...((job.steps ?? {}) as JobSteps) },
    review: [],
    invoiceId: job.invoiceId
  };

  try {
    if (job.kind === 'sale') await runSale(ctx);
    else await runRefund(ctx);
  } catch (err) {
    const message = err instanceof Error ? err.message.slice(0, 500) : String(err).slice(0, 500);
    const exhausted = job.attempts >= ACCOUNTING_JOB_MAX_ATTEMPTS;
    const status = exhausted ? 'manual_review' : 'failed';
    await prisma.accountingJob.update({
      where: { id: job.id },
      data: {
        status,
        lockedAt: null,
        lastError: message,
        manualReviewReason: exhausted ? 'max_attempts_exceeded' : undefined,
        nextAttemptAt: new Date(now.getTime() + accountingBackoffMs(job.attempts)),
        steps: ctx.steps as unknown as Prisma.InputJsonValue,
        invoiceId: ctx.invoiceId ?? undefined
      }
    });
    await logAccountingAudit({
      action: exhausted ? 'accounting_job.manual_review' : 'accounting_job.failed',
      entityType: 'accounting_job',
      entityId: job.id,
      after: { kind: job.kind, orderId: job.orderId, refundId: job.refundId, attempts: job.attempts, error: message }
    });
    console.error('[accounting-job]', job.kind, job.orderId, message);
    return { jobId, status, reason: message };
  }

  const status = ctx.review.length > 0 ? 'manual_review' : 'succeeded';
  const reason = ctx.review.length > 0 ? [...new Set(ctx.review)].join(',') : null;
  await prisma.accountingJob.update({
    where: { id: job.id },
    data: {
      status,
      lockedAt: null,
      lastError: null,
      manualReviewReason: reason,
      steps: ctx.steps as unknown as Prisma.InputJsonValue,
      invoiceId: ctx.invoiceId ?? undefined
    }
  });
  await logAccountingAudit({
    action: `accounting_job.${status}`,
    entityType: 'accounting_job',
    entityId: job.id,
    after: { kind: job.kind, orderId: job.orderId, refundId: job.refundId, attempts: job.attempts, reason }
  });
  return { jobId, status, reason };
}

async function runByKey(dedupeKey: string): Promise<AccountingJobRunResult | null> {
  const job = await prisma.accountingJob.findUnique({ where: { dedupeKey }, select: { id: true } });
  return job ? runAccountingJob(job.id) : null;
}

/** Ödeme sonrası: işi aç (yoksa) ve hemen çalıştır. Hata fırlatmaz; sonuç iş satırındadır. */
export async function runSaleAccountingNow(orderId: string, source = 'fulfillment'): Promise<AccountingJobRunResult | null> {
  await enqueueSaleAccounting(prisma, [orderId], source);
  return runByKey(saleJobKey(orderId));
}

/** İade sonrası: işi aç (yoksa) ve hemen çalıştır. */
export async function runRefundAccountingNow(refund: { id: string; orderId: string }, source = 'refund'): Promise<AccountingJobRunResult | null> {
  await enqueueRefundAccounting(prisma, refund, source);
  return runByKey(refundJobKey(refund.id));
}

// ---------------------------------------------------------------------------
// Cron taraması
// ---------------------------------------------------------------------------

export type AccountingSweepResult = {
  enqueuedSale: number;
  enqueuedRefund: number;
  /** Geriye bakış penceresi dışında, faturası/işi olmayan ödenmiş siparişler (yalnızca rapor) */
  olderPaidWithoutInvoice: number;
  ran: number;
  succeeded: number;
  failed: number;
  manualReview: number;
  notClaimed: number;
};

/**
 * Muhasebe cron'u:
 *  1) Ödenmiş ama satış faturası/hakediş/gelir/mutabakat kaydı eksik ve işi
 *     olmayan siparişleri (pencere içinde) kuyruğa alır.
 *  2) Muhasebeye yansıyacak ama iade faturası/işi olmayan iadeleri kuyruğa alır
 *     (eski akışla iade faturası kesilmiş siparişler hariç).
 *  3) Vadesi gelmiş (pending/failed) ve takılı kalmış (processing, bayat) işleri
 *     sırayla çalıştırır. manual_review işleri ÇALIŞTIRILMAZ.
 *
 * Pencere dışı eski eksikler otomatik faturalanmaz (geriye dönük toplu fatura
 * insan kararıdır); yalnızca sayılır.
 */
export async function runAccountingSweep(params: {
  now?: Date;
  limit?: number;
  lookbackDays?: number;
  /** Yalnızca bu siparişler (hedefli yeniden çalıştırma / testler); verilmezse tümü */
  orderIds?: string[];
} = {}): Promise<AccountingSweepResult> {
  await ensureDbConnection();
  const now = params.now ?? new Date();
  const limit = Math.max(1, Math.min(params.limit ?? 25, 100));
  const lookbackDays = params.lookbackDays ?? 3;
  const since = new Date(now.getTime() - lookbackDays * 24 * 60 * 60 * 1000);
  const scope = params.orderIds ? { in: params.orderIds } : undefined;

  const missingSaleRecords: Prisma.OrderWhereInput = {
    OR: [
      { invoices: { none: { type: { not: 'credit_note' } } } },
      { payouts: { none: {} } },
      { revenueEntries: { none: {} } },
      { reconciliations: { none: {} } }
    ]
  };
  const baseSale: Prisma.OrderWhereInput = {
    ...(scope ? { id: scope } : {}),
    status: 'paid',
    deletedAt: null,
    paymentProvider: { notIn: NON_INVOICED_PROVIDERS },
    accountingJobs: { none: { kind: 'sale' } },
    ...missingSaleRecords
  };

  const saleGaps = await prisma.order.findMany({
    where: { ...baseSale, paidAt: { gte: since } },
    select: { id: true },
    orderBy: { paidAt: 'asc' },
    take: limit
  });
  await enqueueSaleAccounting(prisma, saleGaps.map((o) => o.id), 'sweep', now);

  const olderPaidWithoutInvoice = await prisma.order.count({
    where: {
      ...(scope ? { id: scope } : {}),
      status: 'paid',
      deletedAt: null,
      paymentProvider: { notIn: NON_INVOICED_PROVIDERS },
      accountingJobs: { none: { kind: 'sale' } },
      invoices: { none: { type: { not: 'credit_note' } } },
      OR: [{ paidAt: { lt: since } }, { paidAt: null }]
    }
  });

  const refundGaps = await prisma.paymentRefund.findMany({
    where: {
      ...(scope ? { orderId: scope } : {}),
      ticketIds: { isEmpty: false },
      // EFT iadesi devirden günler sonra tamamlanabilir: tamamlanma (resolvedAt) da pencereye girer
      AND: [SETTLED_REFUND_WHERE, { OR: [{ createdAt: { gte: since } }, { resolvedAt: { gte: since } }] }],
      accountingJobs: { none: {} },
      creditNote: null,
      // Eski akışla (refund_id'siz) iade faturası kesilmiş siparişe dokunma
      order: { invoices: { none: { type: 'credit_note', refundId: null } } }
    },
    select: { id: true, orderId: true },
    orderBy: { createdAt: 'asc' },
    take: limit
  });
  for (const r of refundGaps) await enqueueRefundAccounting(prisma, r, 'sweep', now);

  const staleBefore = new Date(now.getTime() - ACCOUNTING_JOB_STALE_MS);
  const due = await prisma.accountingJob.findMany({
    where: {
      ...(scope ? { orderId: scope } : {}),
      OR: [
        { status: { in: ['pending', 'failed'] }, nextAttemptAt: { lte: now } },
        { status: 'processing', lockedAt: { lt: staleBefore } }
      ]
    },
    // Satış işleri önce: iade işi satış muhasebesini bekler
    orderBy: [{ kind: 'asc' }, { nextAttemptAt: 'asc' }],
    select: { id: true },
    take: limit
  });

  const result: AccountingSweepResult = {
    enqueuedSale: saleGaps.length,
    enqueuedRefund: refundGaps.length,
    olderPaidWithoutInvoice,
    ran: 0,
    succeeded: 0,
    failed: 0,
    manualReview: 0,
    notClaimed: 0
  };
  // Sıralı (sınırlı paralellik — docs/DECISIONS.md DB bağlantı politikası)
  for (const j of due) {
    const r = await runAccountingJob(j.id, now);
    if (r.status === 'not_claimed') {
      result.notClaimed += 1;
      continue;
    }
    result.ran += 1;
    if (r.status === 'succeeded') result.succeeded += 1;
    else if (r.status === 'manual_review') result.manualReview += 1;
    else result.failed += 1;
  }
  return result;
}

// ---------------------------------------------------------------------------
// Yardımcılar
// ---------------------------------------------------------------------------

type SaleOrder = Prisma.OrderGetPayload<{
  include: {
    user: { include: { billingProfile: true } };
    event: { select: { title: true; startDate: true; endDate: true } };
    items: { include: { ticketType: { select: { name: true } } } };
  };
}>;

/**
 * Alıcı fatura bilgisi: sipariş snapshot'ı → (legacy) kullanıcı profili → boş.
 * Kullanıcı profili doğrudan okunmaz (resolveOrderInvoiceBilling).
 */
function isCorporateBuyer(billing: ReturnType<typeof resolveOrderInvoiceBilling>): boolean {
  return billing.isCorporate === true && (billing.taxNumber ?? '').replace(/\D/g, '').length === 10;
}

function buildBuyerName(order: SaleOrder): string {
  const billing = resolveOrderInvoiceBilling(order);
  return isCorporateBuyer(billing)
    ? billing.companyName?.trim() ||
        order.attendeeName?.trim() ||
        order.user.displayName?.trim() ||
        'Kurumsal Müşteri'
    : order.attendeeName?.trim() ||
        billing.companyName?.trim() ||
        order.user.displayName?.trim() ||
        'Bireysel Müşteri';
}

/** Satış faturası girdisi (önceki processOrderAccounting ile aynı kurallar) */
function buildSaleInvoiceInput(order: SaleOrder) {
  const billing = resolveOrderInvoiceBilling(order);
  const isCorporate = isCorporateBuyer(billing);
  // Bireysel / nihai tüketici: vergi no DB'de null; GİB katmanı 11111111111 kullanır
  return {
    orderId: order.id,
    userId: order.userId,
    buyerName: buildBuyerName(order),
    buyerTaxNumber: isCorporate ? billing.taxNumber : null,
    buyerTaxOffice: isCorporate ? billing.taxOffice : null,
    buyerAddress: billing.billingAddress ?? null,
    totalGross: order.total,
    currency: 'TRY' as const,
    lines: order.items.map((item) => ({
      description: `${order.event.title} — ${item.ticketType.name}`,
      quantity: item.quantity,
      unitPriceGross: item.unitPrice
    }))
  };
}
