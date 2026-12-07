/**
 * GÖREV 02 — Güvenli iade defteri (payment_refunds).
 *
 * Kurallar:
 *  - Her iade denemesi PSP çağrısından ÖNCE benzersiz bir satır olarak yazılır
 *    (status=pending); satırın id'si PSP'ye conversationId olarak gider.
 *  - Sipariş satırı `FOR UPDATE` ile kilitlenerek: açık iade (pending/processing/
 *    unknown/manual_review) varsa yenisi açılmaz → eşzamanlı/çift iade engellenir.
 *  - İade tutarı: siparişin tahsil edilen tutarı − (başarılı + açık iadeler +
 *    eski sistemde iade edilmiş biletlerin payı). Aşılırsa istek gönderilmez.
 *  - PSP çağrısı DB transaction'ı / satır kilidi DIŞINDA yapılır (zaman aşımı 25 sn).
 *  - Sonuç:
 *      succeeded → biletler REFUNDED kalır, stok geri eklenir, tüm biletler
 *                  bittiyse sipariş refunded; denetim logu.
 *      failed    → bilet sahiplenmesi geri alınır (VALID), para hareketi yok.
 *      unknown   → biletler sahiplenilmiş kalır, OTOMATİK YENİDEN GÖNDERİLMEZ;
 *                  admin iyzico panelinden doğrulayıp elle sonuçlandırır.
 *  - Preview/development'ta canlı PSP çağrısı ortam korumasıyla reddedilir
 *    (lib/runtime/deployment-env.ts) → failed (istek gönderilmedi).
 *  - Otomatik iade (insan onayı olmadan) `AUTO_REFUND_ENABLED=true` + production
 *    olmadıkça çalışmaz. Varsayılan: kapalı.
 */
import type { PaymentRefund, Prisma, PaymentRefundStatus } from '@prisma/client';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { logPaymentAudit } from '@/lib/payments/payment-audit';
import { getPaymentProvider } from '@/lib/payments/provider';
import type {
  PaymentProvider,
  PaymentProviderName,
  PaymentRefundOutcome,
  PaymentRefundResult
} from '@/lib/payments/types';
import { PaymentNotConfiguredError } from '@/lib/payments/types';
import {
  LiveOperationBlockedError,
  isProductionDeployment
} from '@/lib/runtime/deployment-env';

type Tx = Prisma.TransactionClient;

export const REFUND_PSP_TIMEOUT_MS = 25_000;
/** processing'de bu süreden uzun kalan iade → unknown (fonksiyon yarıda kesildi) */
export const STALE_PROCESSING_MS = 10 * 60 * 1000;

/** Para iadesi henüz sonuçlanmamış / sonucu belirsiz durumlar */
export const OPEN_REFUND_STATUSES: PaymentRefundStatus[] = [
  'pending',
  'processing',
  'unknown',
  'manual_review'
];

/** Banka EFT iadesine devredilmiş satır (PSP başarısız; para borcu sürüyor) */
export const BANK_FALLBACK_CODE = 'bank_refund_requested';

/** Testler için PSP seçimi enjekte edilebilir */
let providerResolver: (name: PaymentProviderName) => PaymentProvider = (name) =>
  getPaymentProvider(name);
export function __setRefundProviderResolverForTests(
  fn: ((name: PaymentProviderName) => PaymentProvider) | null
): void {
  providerResolver = fn ?? ((name) => getPaymentProvider(name));
}

let refundTimeoutMs = REFUND_PSP_TIMEOUT_MS;
export function __setRefundTimeoutForTests(ms: number | null): void {
  refundTimeoutMs = ms ?? REFUND_PSP_TIMEOUT_MS;
}

export function isAutoRefundEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.AUTO_REFUND_ENABLED === 'true' && isProductionDeployment(env);
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export class RefundRejectedError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'RefundRejectedError';
    this.code = code;
  }
}

async function lockOrder(tx: Tx, orderId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
}

/** Bu satır kilit altındayken iade açık mı? (banka devri hariç) */
async function hasOpenRefund(tx: Tx, orderId: string): Promise<boolean> {
  const n = await tx.paymentRefund.count({
    where: {
      orderId,
      status: { in: OPEN_REFUND_STATUSES },
      NOT: { errorCode: BANK_FALLBACK_CODE }
    }
  });
  return n > 0;
}

/**
 * Siparişin daha önce iade edilmiş / iadesi ayrılmış tutarı.
 * Eski sistemde (defter öncesi) REFUNDED yapılmış biletler bilet payı üzerinden
 * sayılır — bu muhafazakârdır (iade edilebilir tutarı fazla değil, az gösterir).
 */
export async function reservedRefundAmount(
  tx: Tx,
  order: { id: string; total: number }
): Promise<{ reserved: number; perTicket: number; issued: number }> {
  const [ledger, tickets] = await Promise.all([
    tx.paymentRefund.findMany({
      where: {
        orderId: order.id,
        OR: [
          { status: { in: ['succeeded', ...OPEN_REFUND_STATUSES] } },
          { status: 'failed', errorCode: BANK_FALLBACK_CODE }
        ]
      },
      select: { amount: true, ticketIds: true }
    }),
    tx.purchasedTicket.findMany({
      where: { orderId: order.id },
      select: { id: true, status: true }
    })
  ]);
  const issued = tickets.length;
  const perTicket = issued > 0 ? order.total / issued : 0;
  const ledgerTicketIds = new Set(ledger.flatMap((r) => r.ticketIds));
  const legacyRefunded = tickets.filter(
    (t) => t.status === 'REFUNDED' && !ledgerTicketIds.has(t.id)
  ).length;
  const reserved = round2(
    ledger.reduce((sum, r) => sum + r.amount, 0) + legacyRefunded * perTicket
  );
  return { reserved, perTicket, issued };
}

/** PSP çağrısı — zaman aşımı ve istisnalar sınıflandırılır; asla fırlatmaz */
export async function callProviderRefund(
  provider: PaymentProvider,
  input: Parameters<NonNullable<PaymentProvider['refundPayment']>>[0],
  timeoutMs = REFUND_PSP_TIMEOUT_MS
): Promise<PaymentRefundResult & { outcome: PaymentRefundOutcome }> {
  if (!provider.refundPayment) {
    return {
      ok: false,
      outcome: 'failed',
      errorCode: 'PROVIDER_NO_REFUND_API',
      error: 'Sağlayıcının iade API’si yok'
    };
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('refund_timeout')), timeoutMs);
    });
    const res = await Promise.race([provider.refundPayment(input), timeout]);
    const outcome: PaymentRefundOutcome = res.outcome ?? (res.ok ? 'succeeded' : 'failed');
    return { ...res, outcome };
  } catch (err) {
    // İstek gönderilmeden reddedilen durumlar → kesin başarısız (para hareketi yok)
    if (err instanceof LiveOperationBlockedError) {
      return { ok: false, outcome: 'failed', errorCode: err.code, error: err.message };
    }
    if (err instanceof PaymentNotConfiguredError) {
      return { ok: false, outcome: 'failed', errorCode: 'PROVIDER_NOT_CONFIGURED', error: err.message };
    }
    const timedOut = err instanceof Error && err.message === 'refund_timeout';
    return {
      ok: false,
      outcome: 'unknown',
      errorCode: timedOut ? 'TIMEOUT' : 'PROVIDER_EXCEPTION',
      error: err instanceof Error ? err.message.slice(0, 300) : 'unknown'
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function audit(params: {
  action: string;
  refund: Pick<PaymentRefund, 'id' | 'orderId' | 'amount' | 'status'>;
  actorId?: string | null;
  actorRole?: string | null;
  before?: unknown;
  after?: unknown;
}): Promise<void> {
  try {
    const { logAccountingAudit } = await import('@/lib/accounting/audit');
    await logAccountingAudit({
      action: params.action,
      entityType: 'payment_refund',
      entityId: params.refund.id,
      actorId: params.actorId ?? null,
      actorRole: params.actorRole ?? 'system',
      before: params.before,
      after: params.after ?? {
        orderId: params.refund.orderId,
        amount: params.refund.amount,
        status: params.refund.status
      }
    });
  } catch (err) {
    console.error('[refund-audit]', params.refund.id, err instanceof Error ? err.message : err);
  }
}

async function restoreStock(tx: Tx, ticketIds: string[]): Promise<void> {
  if (ticketIds.length === 0) return;
  const rows = await tx.purchasedTicket.findMany({
    where: { id: { in: ticketIds } },
    select: { ticketTypeId: true }
  });
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.ticketTypeId, (counts.get(r.ticketTypeId) ?? 0) + 1);
  for (const [ticketTypeId, n] of counts) {
    await tx.ticketType.update({
      where: { id: ticketTypeId },
      data: { sold: { decrement: n } }
    });
  }
}

/**
 * Başarılı (PSP doğrulanmış veya admin tarafından doğrulanmış) iadeyi
 * siparişe/biletlere/stoğa yansıtır. Tek transaction, idempotent.
 */
async function finalizeSucceeded(
  refundId: string,
  data: { providerRefundId?: string | null; raw?: unknown; resolvedBy?: string | null; note?: string | null },
  fromStatuses: PaymentRefundStatus[]
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const refund = await tx.paymentRefund.findUnique({ where: { id: refundId } });
    if (!refund) return false;
    await lockOrder(tx, refund.orderId);
    const moved = await tx.paymentRefund.updateMany({
      where: { id: refundId, status: { in: fromStatuses } },
      data: {
        status: 'succeeded',
        providerRefundId: data.providerRefundId ?? undefined,
        providerResponse: data.raw ? (data.raw as Prisma.InputJsonValue) : undefined,
        resolvedAt: data.resolvedBy ? new Date() : undefined,
        resolvedBy: data.resolvedBy ?? undefined,
        resolutionNote: data.note ?? undefined,
        lastCheckedAt: new Date()
      }
    });
    if (moved.count === 0) return false;

    if (refund.ticketIds.length > 0) {
      // Biletler zaten REFUNDED olarak sahiplenilmiş durumda; stok iadesi burada.
      await restoreStock(tx, refund.ticketIds);
    }

    if (refund.captureId) {
      // Biletsiz tahsilat iadesi: sepet grubundaki biletsiz siparişler refunded
      const capture = await tx.paymentCapture.update({
        where: { id: refund.captureId },
        data: { status: 'refunded', resolvedAt: new Date(), resolvedBy: data.resolvedBy ?? 'system' }
      });
      const order = await tx.order.findUnique({
        where: { id: capture.orderId },
        select: { id: true, cartGroupId: true }
      });
      const orderIds = order?.cartGroupId
        ? (await tx.order.findMany({ where: { cartGroupId: order.cartGroupId }, select: { id: true } })).map((o) => o.id)
        : [capture.orderId];
      for (const id of orderIds) {
        const active = await tx.purchasedTicket.count({
          where: { orderId: id, deletedAt: null, status: { in: ['VALID', 'USED'] } }
        });
        if (active === 0) {
          await tx.order.updateMany({
            where: { id, status: { in: ['pending', 'cancelled'] } },
            data: { status: 'refunded', expiresAt: null }
          });
          await tx.transaction.updateMany({
            where: { orderId: id },
            data: { status: 'refunded' }
          });
        }
      }
      return true;
    }

    const remaining = await tx.purchasedTicket.count({
      where: { orderId: refund.orderId, deletedAt: null, status: { in: ['VALID', 'USED'] } }
    });
    if (remaining === 0) {
      await tx.order.update({ where: { id: refund.orderId }, data: { status: 'refunded' } });
      await tx.transaction.updateMany({
        where: { orderId: refund.orderId },
        data: { status: 'refunded' }
      });
    }
    return true;
  });
}

/** Kesin başarısız iade: bilet sahiplenmesini geri al */
export async function finalizeFailed(
  refundId: string,
  data: { errorCode?: string; error?: string; raw?: unknown; resolvedBy?: string | null; note?: string | null },
  fromStatuses: PaymentRefundStatus[]
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const refund = await tx.paymentRefund.findUnique({ where: { id: refundId } });
    if (!refund) return false;
    await lockOrder(tx, refund.orderId);
    const moved = await tx.paymentRefund.updateMany({
      where: { id: refundId, status: { in: fromStatuses } },
      data: {
        status: 'failed',
        errorCode: data.errorCode ?? undefined,
        errorMessage: data.error?.slice(0, 500) ?? undefined,
        providerResponse: data.raw ? (data.raw as Prisma.InputJsonValue) : undefined,
        resolvedAt: data.resolvedBy ? new Date() : undefined,
        resolvedBy: data.resolvedBy ?? undefined,
        resolutionNote: data.note ?? undefined,
        lastCheckedAt: new Date()
      }
    });
    if (moved.count === 0) return false;
    if (refund.ticketIds.length > 0) {
      await tx.purchasedTicket.updateMany({
        where: { id: { in: refund.ticketIds }, status: 'REFUNDED' },
        data: { status: 'VALID' }
      });
    }
    return true;
  });
}

export type ExecuteRefundResult = {
  refundId: string;
  outcome: PaymentRefundOutcome;
  providerRefundId?: string;
  errorCode?: string;
  error?: string;
};

/**
 * pending satırı processing'e alır ve PSP'yi BİR KEZ çağırır. Satır pending
 * değilse (başka bir istek aldı / zaten çağrıldı) hiçbir şey göndermez.
 */
export async function executeRefund(
  refundId: string,
  opts: { actorId?: string | null; actorRole?: string | null; finalizeOnFailure?: boolean } = {}
): Promise<ExecuteRefundResult> {
  const claimed = await prisma.paymentRefund.updateMany({
    where: { id: refundId, status: 'pending' },
    data: { status: 'processing', attempts: { increment: 1 }, lastCheckedAt: new Date() }
  });
  const refund = await prisma.paymentRefund.findUniqueOrThrow({ where: { id: refundId } });
  if (claimed.count === 0) {
    return { refundId, outcome: 'unknown', errorCode: 'NOT_PENDING', error: `İade ${refund.status} durumunda` };
  }

  let res: PaymentRefundResult & { outcome: PaymentRefundOutcome };
  const local = refund.provider === 'free' ||
    (refund.provider === 'mock' && !providerResolver('mock').refundPayment);
  if (local) {
    // Ücretsiz / yerel mock: PSP yok, para hareketi yok (önceki davranış)
    res = { ok: true, outcome: 'succeeded', providerRefundId: `local:${refund.id}` };
  } else if (!refund.providerPaymentId) {
    res = { ok: false, outcome: 'failed', errorCode: 'PAYMENT_ID_MISSING', error: 'Ödeme kimliği yok' };
  } else if (refund.currency !== 'TRY') {
    res = { ok: false, outcome: 'failed', errorCode: 'CURRENCY_UNSUPPORTED', error: `Para birimi ${refund.currency}` };
  } else {
    let provider: PaymentProvider | null = null;
    try {
      provider = providerResolver(refund.provider as PaymentProviderName);
    } catch (err) {
      res = { ok: false, outcome: 'failed', errorCode: 'PROVIDER_UNAVAILABLE', error: err instanceof Error ? err.message : 'provider' };
    }
    if (provider) {
      res = await callProviderRefund(provider, {
        orderId: refund.orderId,
        paymentId: refund.providerPaymentId,
        amount: refund.amount,
        currency: 'TRY',
        reason: refund.reason ?? undefined,
        refundId: refund.id
      }, refundTimeoutMs);
    }
  }
  res = res!;

  if (res.outcome === 'succeeded') {
    await finalizeSucceeded(refund.id, { providerRefundId: res.providerRefundId, raw: res.raw }, ['processing']);
    logPaymentAudit('refund_succeeded', { refundId: refund.id, orderId: refund.orderId, amount: refund.amount });
    await audit({ action: 'refund.succeeded', refund: { ...refund, status: 'succeeded' }, actorId: opts.actorId, actorRole: opts.actorRole });
  } else if (res.outcome === 'failed') {
    if (opts.finalizeOnFailure !== false) {
      await finalizeFailed(refund.id, { errorCode: res.errorCode, error: res.error, raw: res.raw }, ['processing']);
    }
    logPaymentAudit('refund_failed', { refundId: refund.id, orderId: refund.orderId, errorCode: res.errorCode });
    await audit({ action: 'refund.failed', refund: { ...refund, status: 'failed' }, actorId: opts.actorId, actorRole: opts.actorRole, after: { errorCode: res.errorCode } });
  } else {
    await prisma.paymentRefund.updateMany({
      where: { id: refund.id, status: 'processing' },
      data: {
        status: 'unknown',
        errorCode: res.errorCode ?? null,
        errorMessage: res.error?.slice(0, 500) ?? null,
        providerResponse: res.raw ? (res.raw as Prisma.InputJsonValue) : undefined,
        lastCheckedAt: new Date()
      }
    });
    logPaymentAudit('refund_unknown', { refundId: refund.id, orderId: refund.orderId, errorCode: res.errorCode });
    await audit({ action: 'refund.unknown', refund: { ...refund, status: 'unknown' }, actorId: opts.actorId, actorRole: opts.actorRole, after: { errorCode: res.errorCode } });
  }

  return {
    refundId: refund.id,
    outcome: res.outcome,
    providerRefundId: res.providerRefundId,
    errorCode: res.errorCode,
    error: res.error
  };
}

/**
 * Biletli sipariş için iade satırı açar: sipariş kilidi + açık iade kontrolü +
 * tutar sınırı + bilet sahiplenmesi tek transaction'da.
 */
export async function openTicketRefund(params: {
  orderId: string;
  ticketIds: string[];
  /** Sipariş kalan tüm aktif biletleri iade ediliyorsa kalan tutarın tamamı */
  reason?: string;
  requestedBy?: string | null;
  requestedByRole?: string | null;
}): Promise<PaymentRefund> {
  return prisma.$transaction(async (tx) => {
    await lockOrder(tx, params.orderId);
    const order = await tx.order.findUnique({
      where: { id: params.orderId },
      select: { id: true, status: true, total: true, paymentProvider: true, paymentId: true }
    });
    if (!order) throw new RefundRejectedError('order_not_found', 'Sipariş bulunamadı');
    if (order.status !== 'paid') {
      throw new RefundRejectedError('order_not_paid', 'Yalnızca ödenmiş siparişler iade edilebilir');
    }
    if (await hasOpenRefund(tx, order.id)) {
      throw new RefundRejectedError(
        'refund_in_progress',
        'Bu sipariş için sonuçlanmamış bir iade var; önce o işlem sonuçlandırılmalı'
      );
    }

    // Tutar, sahiplenmeden ÖNCE hesaplanır (yeni sahiplenilen biletler eski
    // sistemde iade edilmiş gibi sayılmasın).
    const { reserved, perTicket } = await reservedRefundAmount(tx, order);

    const claim = await tx.purchasedTicket.updateMany({
      where: { id: { in: params.ticketIds }, orderId: order.id, status: 'VALID', deletedAt: null },
      data: { status: 'REFUNDED' }
    });
    if (claim.count !== params.ticketIds.length) {
      throw new RefundRejectedError(
        'tickets_not_refundable',
        'Bu biletler için başka bir iade işlemi sürüyor veya tamamlandı'
      );
    }

    const refundable = round2(order.total - reserved);
    const remainingActive = await tx.purchasedTicket.count({
      where: { orderId: order.id, deletedAt: null, status: { in: ['VALID', 'USED'] } }
    });
    const amount =
      remainingActive === 0 ? refundable : round2(Math.min(refundable, perTicket * params.ticketIds.length));
    if (!(amount > 0)) {
      throw new RefundRejectedError('nothing_refundable', 'İade edilebilir tutar kalmadı');
    }
    if (amount - refundable > 0.009) {
      throw new RefundRejectedError('amount_exceeds_capture', 'İade tutarı tahsil edilen tutarı aşıyor');
    }

    return tx.paymentRefund.create({
      data: {
        orderId: order.id,
        provider: order.paymentProvider,
        providerPaymentId: order.paymentId,
        amount,
        currency: 'TRY',
        status: 'pending',
        ticketIds: params.ticketIds,
        reason: params.reason ?? null,
        requestedBy: params.requestedBy ?? null,
        requestedByRole: params.requestedByRole ?? null
      }
    });
  });
}

/**
 * Biletsiz tahsilat (refund_required) için iade satırı açar. Tutar: PSP'nin
 * bildirdiği tahsilat (yoksa sipariş/sepet grubu toplamı) − önceki iadeler.
 */
export async function openCaptureRefund(params: {
  captureId: string;
  reason?: string;
  requestedBy?: string | null;
  requestedByRole?: string | null;
  /** manual_review tahsilatları yalnızca açık admin kararıyla iade edilir */
  allowManualReview?: boolean;
}): Promise<PaymentRefund> {
  return prisma.$transaction(async (tx) => {
    const capture0 = await tx.paymentCapture.findUnique({ where: { id: params.captureId } });
    if (!capture0) throw new RefundRejectedError('capture_not_found', 'Tahsilat kaydı bulunamadı');
    await lockOrder(tx, capture0.orderId);
    const capture = await tx.paymentCapture.findUniqueOrThrow({ where: { id: params.captureId } });

    const allowed = capture.status === 'refund_required' ||
      (params.allowManualReview === true && capture.status === 'manual_review');
    if (!allowed) {
      throw new RefundRejectedError('capture_not_refundable', `Tahsilat durumu: ${capture.status}`);
    }
    if (capture.currency !== 'TRY') {
      throw new RefundRejectedError('currency_unsupported', `Para birimi ${capture.currency}`);
    }

    const order = await tx.order.findUniqueOrThrow({
      where: { id: capture.orderId },
      select: { id: true, total: true, cartGroupId: true }
    });
    const groupIds = order.cartGroupId
      ? (await tx.order.findMany({ where: { cartGroupId: order.cartGroupId }, select: { id: true, total: true } }))
      : [{ id: order.id, total: order.total }];

    // Bu ödemeyle bilet üretilmiş olmamalı (aksi hâlde biletli iade yolu kullanılır)
    const issuedWithPayment = await tx.order.count({
      where: {
        id: { in: groupIds.map((o) => o.id) },
        paymentId: capture.providerPaymentId,
        status: 'paid'
      }
    });
    if (issuedWithPayment > 0) {
      throw new RefundRejectedError(
        'capture_has_tickets',
        'Bu ödemeyle bilet oluşturulmuş; bilet bazlı iade kullanılmalı'
      );
    }

    const open = await tx.paymentRefund.count({
      where: { captureId: capture.id, status: { in: OPEN_REFUND_STATUSES } }
    });
    if (open > 0) {
      throw new RefundRejectedError('refund_in_progress', 'Bu tahsilat için sonuçlanmamış bir iade var');
    }
    const prior = await tx.paymentRefund.aggregate({
      where: { captureId: capture.id, status: 'succeeded' },
      _sum: { amount: true }
    });
    const captured = capture.amount ?? round2(groupIds.reduce((s, o) => s + o.total, 0));
    const amount = round2(captured - (prior._sum.amount ?? 0));
    if (!(amount > 0)) throw new RefundRejectedError('nothing_refundable', 'İade edilebilir tutar kalmadı');

    return tx.paymentRefund.create({
      data: {
        orderId: capture.orderId,
        captureId: capture.id,
        provider: capture.provider,
        providerPaymentId: capture.providerPaymentId,
        amount,
        currency: capture.currency,
        status: 'pending',
        ticketIds: [],
        reason: params.reason ?? capture.reason ?? null,
        requestedBy: params.requestedBy ?? null,
        requestedByRole: params.requestedByRole ?? null
      }
    });
  });
}

/** Biletsiz tahsilatı iade et (admin onayı veya etkinse otomatik) */
export async function refundCapture(params: {
  captureId: string;
  reason?: string;
  actorId?: string | null;
  actorRole?: string | null;
  allowManualReview?: boolean;
}): Promise<ExecuteRefundResult> {
  await ensureDbConnection();
  const refund = await openCaptureRefund({
    captureId: params.captureId,
    reason: params.reason,
    requestedBy: params.actorId,
    requestedByRole: params.actorRole,
    allowManualReview: params.allowManualReview
  });
  await audit({ action: 'refund.requested', refund, actorId: params.actorId, actorRole: params.actorRole });
  return executeRefund(refund.id, { actorId: params.actorId, actorRole: params.actorRole });
}

/**
 * Belirsiz / manuel inceleme iadesini admin sonuçlandırır (iyzico panelinden
 * doğruladıktan sonra). Sonuç denetim loguna yazılır.
 */
export async function resolveRefundManually(params: {
  refundId: string;
  outcome: 'succeeded' | 'failed';
  note: string;
  actorId: string;
  actorRole?: string | null;
}): Promise<boolean> {
  await ensureDbConnection();
  const note = params.note.trim();
  if (note.length < 5) throw new RefundRejectedError('note_required', 'Açıklama zorunlu (en az 5 karakter)');
  const before = await prisma.paymentRefund.findUnique({ where: { id: params.refundId } });
  if (!before) throw new RefundRejectedError('refund_not_found', 'İade kaydı bulunamadı');
  // Banka devri satırı bu yolla kapatılmaz (banka iade kuyruğundan yönetilir)
  if (before.errorCode === BANK_FALLBACK_CODE) {
    throw new RefundRejectedError('bank_refund_managed', 'Banka iadesi kuyruğundan yönetilir');
  }
  const from: PaymentRefundStatus[] = ['unknown', 'manual_review'];
  const ok =
    params.outcome === 'succeeded'
      ? await finalizeSucceeded(params.refundId, { resolvedBy: params.actorId, note }, from)
      : await finalizeFailed(params.refundId, { resolvedBy: params.actorId, note, errorCode: 'manual_resolution' }, from);
  if (!ok) throw new RefundRejectedError('refund_not_resolvable', `İade ${before.status} durumunda`);
  await audit({
    action: `refund.manual_${params.outcome}`,
    refund: { ...before, status: params.outcome },
    actorId: params.actorId,
    actorRole: params.actorRole ?? 'admin',
    before: { status: before.status },
    after: { status: params.outcome, note }
  });
  return true;
}

/**
 * Yarıda kesilmiş iadeler:
 *  - processing (PSP çağrısı başlamış olabilir) → unknown (manuel doğrulama)
 *  - pending (PSP'ye hiç gönderilmedi; executeRefund önce processing'e alır)
 *    → failed + bilet sahiplenmesi geri alınır
 */
export async function markStaleRefunds(now = new Date()): Promise<{ unknown: number; released: number }> {
  const cutoff = new Date(now.getTime() - STALE_PROCESSING_MS);
  const res = await prisma.paymentRefund.updateMany({
    where: { status: 'processing', updatedAt: { lt: cutoff } },
    data: { status: 'unknown', errorCode: 'STALE_PROCESSING', lastCheckedAt: now }
  });
  const stalePending = await prisma.paymentRefund.findMany({
    where: { status: 'pending', updatedAt: { lt: cutoff } },
    select: { id: true }
  });
  let released = 0;
  for (const r of stalePending) {
    if (await finalizeFailed(r.id, { errorCode: 'STALE_PENDING_NOT_SENT', error: 'PSP çağrısı yapılmadan kesildi' }, ['pending'])) {
      released += 1;
    }
  }
  return { unknown: res.count, released };
}

/**
 * PSP iadesi kesin başarısız (veya PSP iade API'si yok) → banka EFT iadesine
 * devret. Para borcu sürdüğü için satır tutarı iade edilebilir tutardan
 * düşülmeye devam eder (errorCode=bank_refund_requested). Biletler iade edilmiş
 * sayılır, stok geri eklenir (önceki banka iadesi davranışı).
 */
export async function handoffToBankRefund(params: {
  refundId: string;
  bankDetails: { accountHolder: string; iban: string };
  actorId?: string | null;
  partial: boolean;
}): Promise<string | null> {
  return prisma.$transaction(async (tx) => {
    const refund = await tx.paymentRefund.findUnique({ where: { id: params.refundId } });
    if (!refund) return null;
    await lockOrder(tx, refund.orderId);
    const moved = await tx.paymentRefund.updateMany({
      where: { id: refund.id, status: 'processing' },
      data: { status: 'failed', errorCode: BANK_FALLBACK_CODE, lastCheckedAt: new Date() }
    });
    if (moved.count === 0) return null;
    const bank = await tx.bankRefundRequest.create({
      data: {
        orderId: refund.orderId,
        amount: refund.amount,
        accountHolder: params.bankDetails.accountHolder.trim(),
        iban: params.bankDetails.iban.replace(/\s+/g, '').toUpperCase(),
        reason: refund.reason,
        requestedBy: params.actorId ?? null,
        status: 'pending',
        metadata: { provider: refund.provider, partial: params.partial, paymentRefundId: refund.id }
      }
    });
    await restoreStock(tx, refund.ticketIds);
    const remaining = await tx.purchasedTicket.count({
      where: { orderId: refund.orderId, deletedAt: null, status: { in: ['VALID', 'USED'] } }
    });
    if (remaining === 0) {
      await tx.order.update({ where: { id: refund.orderId }, data: { status: 'refunded' } });
      await tx.transaction.updateMany({ where: { orderId: refund.orderId }, data: { status: 'refunded' } });
    }
    return bank.id;
  });
}
