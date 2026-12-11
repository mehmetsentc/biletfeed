/**
 * GÖREV 02 / 02.1 — Güvenli iade defteri (payment_refunds + payment_refund_items).
 *
 * Kurallar:
 *  - Tutarlar kuruş (tam sayı) ile hesaplanır; Float toplama yapılmaz.
 *  - Her iade denemesi PSP çağrısından ÖNCE benzersiz bir satır olarak yazılır
 *    (status=pending); satırın id'si PSP'ye conversationId olarak gider.
 *  - Sipariş satırı ve (varsa) tahsilat satırı `FOR UPDATE` ile kilitlenir:
 *    açık iade varsa yenisi açılmaz → eşzamanlı/çift iade engellenir.
 *  - Tavanlar: (a) sipariş: tahsil edilen − (başarılı + açık + banka devri +
 *    defter öncesi iade edilmiş biletler); (b) tahsilat: PSP'nin bildirdiği
 *    tahsilat − aynı tahsilata bağlı iadeler; (c) kırılım: kırılımın tahsil
 *    edilen tutarı − o kırılıma yapılmış/ayrılmış iadeler.
 *  - Kırılım dağıtımı iade AÇILIRKEN (kilit altında) yapılır ve
 *    payment_refund_items'a yazılır; gönderim kilit dışında, sırayla, kırılım
 *    başına bir istek. Bir kırılım başarısız/belirsiz olursa sonrakiler
 *    GÖNDERİLMEZ.
 *  - Sonuç:
 *      succeeded     → biletler REFUNDED kalır, stok geri eklenir, sipariş güncellenir.
 *      failed        → hiç para hareketi yok; bilet sahiplenmesi geri alınır.
 *      unknown       → biletler sahiplenilmiş kalır, OTOMATİK YENİDEN GÖNDERİLMEZ.
 *      manual_review → kısmi başarı (bazı kırılımlar iade edildi); admin tamamlar.
 *  - Manuel sonuçlandırma sağlayıcı kanıtı (iyzico referansı) ister.
 *  - Yeni yollar bayraklarla kapalıdır (lib/payments/financial-flags.ts).
 */
import type { PaymentRefund, Prisma, PaymentRefundStatus } from '@prisma/client';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { enqueueRefundAccounting } from '@/lib/accounting/jobs';
import { logPaymentAudit } from '@/lib/payments/payment-audit';
import { getPaymentProvider } from '@/lib/payments/provider';
import type {
  PaymentCaptureItem,
  PaymentProvider,
  PaymentProviderName,
  PaymentRefundOutcome,
  PaymentRefundResult
} from '@/lib/payments/types';
import { PaymentNotConfiguredError } from '@/lib/payments/types';
import { LiveOperationBlockedError } from '@/lib/runtime/deployment-env';
import { minorToNumber, sumMinor, toMinor, toMinorStrict } from '@/lib/payments/money';
import { allocateTicketShares, resolveOrderCaptureItems } from '@/lib/payments/refund-allocation';
import {
  isCaptureRefundEnabled,
  isIyzicoRefundV2Enabled,
  isMultiItemRefundEnabled
} from '@/lib/payments/financial-flags';

export { isAutoRefundEnabled } from '@/lib/payments/financial-flags';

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

/** Kırılım kapasitesini tüketen kırılım durumları (failed hariç) */
const ITEM_RESERVING_STATUSES: PaymentRefundStatus[] = ['succeeded', ...OPEN_REFUND_STATUSES];

/** Banka EFT iadesine devredilmiş satır (PSP başarısız; para borcu sürüyor) */
export const BANK_FALLBACK_CODE = 'bank_refund_requested';

/** PSP'ye istek GÖNDERİLMEDEN dönen hata kodları (banka yoluna uygun) */
export const NOT_SENT_ERROR_CODES = new Set([
  'PROVIDER_NO_REFUND_API',
  'PAYMENT_ID_MISSING',
  'TRANSACTION_ID_UNKNOWN',
  'MULTI_ITEM_V1_UNSUPPORTED',
  'CARD_REFUND_DISABLED',
  'AMOUNT_EXCEEDS_ITEM',
  'AMOUNT_INVALID',
  'CURRENCY_UNSUPPORTED',
  'PROVIDER_NOT_CONFIGURED',
  'PROVIDER_UNAVAILABLE'
]);

/**
 * İstek gönderilmedi AMA banka (IBAN) iadesine otomatik düşülmemeli: sağlayıcıda
 * panelden yapılmış iade/iptal olabilir → banka iadesi çift ödeme yaratır.
 * Manuel inceleme gerekir (production hotfix f2cd70f davranışı).
 */
export const NO_BANK_FALLBACK_ERROR_CODES = new Set(['PROVIDER_HISTORY_UNVERIFIED']);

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

export class RefundRejectedError extends Error {
  readonly code: string;
  /** Otomatik iade yapılmadı; kayıt manuel inceleme gerektiriyor (R5/R6) */
  readonly manualReview: boolean;
  constructor(code: string, message: string, opts: { manualReview?: boolean } = {}) {
    super(message);
    this.name = 'RefundRejectedError';
    this.code = code;
    this.manualReview = opts.manualReview === true;
  }
}

async function lockOrder(tx: Tx, orderId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`;
}

async function lockCapture(tx: Tx, captureId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM payment_captures WHERE id = ${captureId}::uuid FOR UPDATE`;
}

/** payment_captures.items JSON → kırılım listesi (bozuk kayıtları atlar) */
export function parseCaptureItems(json: unknown): PaymentCaptureItem[] {
  if (!Array.isArray(json)) return [];
  const out: PaymentCaptureItem[] = [];
  for (const it of json as Array<Record<string, unknown>>) {
    const tx = it?.paymentTransactionId;
    const paid = it?.paidPriceMinor;
    if (typeof tx === 'string' && tx && typeof paid === 'number' && Number.isSafeInteger(paid) && paid > 0) {
      out.push({ paymentTransactionId: tx, itemId: typeof it.itemId === 'string' ? it.itemId : undefined, paidPriceMinor: paid });
    }
  }
  return out;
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

/** Tutar ayıran iade satırları: başarılı, açık ve bankaya devredilmiş */
const RESERVING_REFUND_WHERE: Prisma.PaymentRefundWhereInput = {
  OR: [
    { status: { in: ['succeeded', ...OPEN_REFUND_STATUSES] } },
    { status: 'failed', errorCode: BANK_FALLBACK_CODE }
  ]
};

/**
 * Siparişin daha önce iade edilmiş / iadesi ayrılmış tutarı (kuruş).
 * Eski sistemde (defter öncesi) REFUNDED yapılmış biletler, verilirse bilet
 * başına gerçek ödenen pay (R5 `shares`) üzerinden, verilmezse yukarı
 * yuvarlanmış eşit pay üzerinden sayılır — muhafazakârdır (iade edilebilir
 * tutarı fazla değil, az gösterir).
 */
export async function reservedRefundAmount(
  tx: Tx,
  order: { id: string; total: number },
  shares?: Map<string, number>
): Promise<{ reservedMinor: number; perTicketMinor: number; issued: number; totalMinor: number }> {
  const [ledger, tickets] = await Promise.all([
    tx.paymentRefund.findMany({
      where: { orderId: order.id, ...RESERVING_REFUND_WHERE },
      select: { amountMinor: true, ticketIds: true }
    }),
    tx.purchasedTicket.findMany({
      where: { orderId: order.id },
      select: { id: true, status: true }
    })
  ]);
  const totalMinor = toMinorStrict(order.total);
  const issued = tickets.length;
  // Yukarı yuvarlanmış pay: eski iadeleri fazla sayar (muhafazakâr)
  const perTicketMinor = issued > 0 ? Math.ceil(totalMinor / issued) : 0;
  const ledgerTicketIds = new Set(ledger.flatMap((r) => r.ticketIds));
  const legacy = tickets.filter((t) => t.status === 'REFUNDED' && !ledgerTicketIds.has(t.id));
  const legacyMinor = sumMinor(legacy.map((t) => shares?.get(t.id) ?? perTicketMinor));
  const reservedMinor = Math.min(totalMinor, sumMinor(ledger.map((r) => r.amountMinor)) + legacyMinor);
  return { reservedMinor, perTicketMinor, issued, totalMinor };
}

/** Aynı tahsilata bağlı iadelerin ayırdığı tutar (kuruş) */
async function captureReservedMinor(tx: Tx, captureId: string): Promise<number> {
  const rows = await tx.paymentRefund.findMany({
    where: { captureId, ...RESERVING_REFUND_WHERE },
    select: { amountMinor: true }
  });
  return sumMinor(rows.map((r) => r.amountMinor));
}

/** Kırılım başına kullanılmış (iade edilmiş veya sonucu beklenen) tutar */
async function itemUsedMinor(tx: Tx, txIds: string[]): Promise<Map<string, number>> {
  const used = new Map<string, number>();
  if (txIds.length === 0) return used;
  const rows = await tx.paymentRefundItem.findMany({
    where: { paymentTransactionId: { in: txIds }, status: { in: ITEM_RESERVING_STATUSES } },
    select: { paymentTransactionId: true, amountMinor: true }
  });
  for (const r of rows) used.set(r.paymentTransactionId, (used.get(r.paymentTransactionId) ?? 0) + r.amountMinor);
  return used;
}

/**
 * Kırılım dağıtımı (kilit altında). Dönüş: oluşturulacak kırılım satırları.
 *  - v2 açık: tek satır `payment:<paymentId>` (kırılımı iyzico seçer)
 *  - kırılım bilgisi yok: [] (sağlayıcı tek kırılımlı ödemeyi kendisi bulur)
 *  - tek kırılım: o kırılım (kalan kapasite yetmezse ret)
 *  - çok kırılım: bayrak kapalıysa [] (istek gönderilmeyecek); açıksa sırayla
 */
export async function allocateRefundItems(
  tx: Tx,
  params: {
    /** Kullanılabilir kırılımlar (biletli iadede YALNIZCA bu siparişe ait olanlar — R6) */
    items: PaymentCaptureItem[];
    amountMinor: number;
    providerPaymentId: string | null;
    /** Ödemenin toplam kırılım sayısı (çok kırılımlı ödeme bayrağı için); verilmezse items.length */
    paymentItemCount?: number;
  }
): Promise<{ rows: Array<{ paymentTransactionId: string; amountMinor: number }>; blockedCode?: string }> {
  if (isIyzicoRefundV2Enabled() && params.providerPaymentId) {
    return { rows: [{ paymentTransactionId: `payment:${params.providerPaymentId}`, amountMinor: params.amountMinor }] };
  }
  const items = params.items;
  if (items.length === 0) return { rows: [] };
  const paymentItems = Math.max(params.paymentItemCount ?? items.length, items.length);
  if (paymentItems > 1 && !isMultiItemRefundEnabled()) {
    return { rows: [], blockedCode: 'MULTI_ITEM_V1_UNSUPPORTED' };
  }
  const used = await itemUsedMinor(tx, items.map((i) => i.paymentTransactionId));
  let left = params.amountMinor;
  const rows: Array<{ paymentTransactionId: string; amountMinor: number }> = [];
  for (const item of items) {
    if (left <= 0) break;
    const remaining = item.paidPriceMinor - (used.get(item.paymentTransactionId) ?? 0);
    if (remaining <= 0) continue;
    const take = Math.min(remaining, left);
    rows.push({ paymentTransactionId: item.paymentTransactionId, amountMinor: take });
    left -= take;
  }
  if (left > 0) {
    throw new RefundRejectedError('amount_exceeds_items', 'İade tutarı ödeme kırılımlarının kalan tutarını aşıyor');
  }
  return { rows };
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

type AuditRefund = Pick<PaymentRefund, 'id' | 'orderId' | 'amountMinor' | 'status'> &
  Partial<Pick<PaymentRefund, 'captureId' | 'providerPaymentId' | 'providerRefundId'>>;

async function audit(params: {
  action: string;
  refund: AuditRefund;
  actorId?: string | null;
  actorRole?: string | null;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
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
      after: {
        orderId: params.refund.orderId,
        captureId: params.refund.captureId ?? null,
        providerPaymentId: params.refund.providerPaymentId ?? null,
        providerRefundId: params.refund.providerRefundId ?? null,
        amountMinor: params.refund.amountMinor,
        status: params.refund.status,
        ...(params.reason ? { reason: params.reason } : {}),
        ...(params.after && typeof params.after === 'object' ? (params.after as object) : {})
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
 * Başarılı (PSP doğrulanmış veya kanıtla doğrulanmış) iadeyi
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
    // Manuel doğrulamada sonuçlanmamış kırılımlar da iade edilmiş sayılır
    await tx.paymentRefundItem.updateMany({
      where: { refundId, status: { in: OPEN_REFUND_STATUSES } },
      data: { status: 'succeeded' }
    });

    if (refund.ticketIds.length > 0) {
      // Biletler zaten REFUNDED olarak sahiplenilmiş durumda; stok iadesi burada.
      await restoreStock(tx, refund.ticketIds);
      // İade muhasebesi (iade faturası, hakediş/gelir ters kaydı) iade ile
      // atomik kuyruğa alınır; manuel sonuçlandırılan iadeler de kapsanır.
      await enqueueRefundAccounting(tx, refund, 'refund');
    }

    if (refund.captureId && refund.ticketIds.length === 0) {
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

/** Kesin başarısız iade (hiç para hareketi yok): bilet sahiplenmesini geri al */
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
    await tx.paymentRefundItem.updateMany({
      where: { refundId, status: { in: OPEN_REFUND_STATUSES } },
      data: { status: 'failed', errorCode: data.errorCode ?? 'refund_failed' }
    });
    if (refund.ticketIds.length > 0) {
      await tx.purchasedTicket.updateMany({
        where: { id: { in: refund.ticketIds }, status: 'REFUNDED' },
        data: { status: 'VALID' }
      });
    }
    return true;
  });
}

export type ExecuteRefundOutcome = PaymentRefundOutcome | 'manual_review';

export type ExecuteRefundResult = {
  refundId: string;
  outcome: ExecuteRefundOutcome;
  providerRefundId?: string;
  errorCode?: string;
  error?: string;
};

type ItemResult = PaymentRefundResult & { outcome: PaymentRefundOutcome };

/** Tek kırılım (veya kırılımsız tek istek) için PSP çağrısı */
async function sendOne(
  refund: PaymentRefund,
  amountMinor: number,
  paymentTransactionId?: string
): Promise<ItemResult> {
  let provider: PaymentProvider;
  try {
    provider = providerResolver(refund.provider as PaymentProviderName);
  } catch (err) {
    return { ok: false, outcome: 'failed', errorCode: 'PROVIDER_UNAVAILABLE', error: err instanceof Error ? err.message : 'provider' };
  }
  return callProviderRefund(
    provider,
    {
      orderId: refund.orderId,
      paymentId: refund.providerPaymentId!,
      amount: minorToNumber(amountMinor),
      currency: 'TRY',
      reason: refund.reason ?? undefined,
      refundId: refund.id,
      paymentTransactionId:
        paymentTransactionId && !paymentTransactionId.startsWith('payment:') ? paymentTransactionId : undefined
    },
    refundTimeoutMs
  );
}

/**
 * pending satırı processing'e alır ve PSP'yi çağırır (kırılım başına en çok bir
 * kez). Satır pending değilse (başka bir istek aldı / zaten çağrıldı) hiçbir
 * şey göndermez.
 */
export async function executeRefund(
  refundId: string,
  opts: { actorId?: string | null; actorRole?: string | null; finalizeOnFailure?: boolean } = {}
): Promise<ExecuteRefundResult> {
  const claimed = await prisma.paymentRefund.updateMany({
    where: { id: refundId, status: 'pending' },
    data: { status: 'processing', attempts: { increment: 1 }, lastCheckedAt: new Date() }
  });
  const refund = await prisma.paymentRefund.findUniqueOrThrow({
    where: { id: refundId },
    include: { items: { orderBy: { createdAt: 'asc' } }, capture: { select: { items: true } } }
  });
  if (claimed.count === 0) {
    return { refundId, outcome: 'unknown', errorCode: 'NOT_PENDING', error: `İade ${refund.status} durumunda` };
  }

  let outcome: ExecuteRefundOutcome;
  let last: ItemResult | null = null;
  let providerRefundId: string | undefined;

  const local = refund.provider === 'free' ||
    (refund.provider === 'mock' && !providerResolver('mock').refundPayment);
  const captureItems = parseCaptureItems(refund.capture?.items);

  if (local) {
    // Ücretsiz / yerel mock: PSP yok, para hareketi yok (önceki davranış)
    last = { ok: true, outcome: 'succeeded', providerRefundId: `local:${refund.id}` };
    outcome = 'succeeded';
    providerRefundId = last.providerRefundId;
  } else if (!refund.providerPaymentId) {
    last = { ok: false, outcome: 'failed', errorCode: 'PAYMENT_ID_MISSING', error: 'Ödeme kimliği yok' };
    outcome = 'failed';
  } else if (refund.currency !== 'TRY') {
    last = { ok: false, outcome: 'failed', errorCode: 'CURRENCY_UNSUPPORTED', error: `Para birimi ${refund.currency}` };
    outcome = 'failed';
  } else if (refund.items.length === 0 && captureItems.length > 1 && !isIyzicoRefundV2Enabled()) {
    // Çok kırılımlı ödeme, kırılım bazlı iade kapalı: istek GÖNDERİLMEZ
    last = {
      ok: false,
      outcome: 'failed',
      errorCode: 'MULTI_ITEM_V1_UNSUPPORTED',
      error: 'Çok kırılımlı ödeme: kırılım bazlı iade kapalı; banka iadesi veya PSP panelinden iade gerekir'
    };
    outcome = 'failed';
  } else if (refund.items.length === 0) {
    // Kırılım bilgisi yok (eski sipariş): sağlayıcı tek kırılımlı ödemeyi kendisi bulur
    last = await sendOne(refund, refund.amountMinor);
    outcome = last.outcome;
    providerRefundId = last.providerRefundId;
    if (last.paymentTransactionId && last.outcome !== 'failed') {
      await prisma.paymentRefundItem
        .create({
          data: {
            refundId: refund.id,
            paymentTransactionId: last.paymentTransactionId,
            amountMinor: refund.amountMinor,
            status: last.outcome === 'succeeded' ? 'succeeded' : 'unknown',
            providerRefundRef: last.providerRefundId ?? null,
            errorCode: last.errorCode ?? null
          }
        })
        .catch(() => {});
    }
  } else {
    // Kırılım bazlı: sırayla, ilk başarısız/belirsizde dur
    let succeeded = 0;
    outcome = 'succeeded';
    for (const item of refund.items) {
      if (item.status !== 'pending') continue;
      const took = await prisma.paymentRefundItem.updateMany({
        where: { id: item.id, status: 'pending' },
        data: { status: 'processing' }
      });
      if (took.count === 0) continue;
      last = await sendOne(refund, item.amountMinor, item.paymentTransactionId);
      await prisma.paymentRefundItem.update({
        where: { id: item.id },
        data: {
          status: last.outcome,
          providerRefundRef: last.providerRefundId ?? null,
          errorCode: last.errorCode ?? null,
          errorMessage: last.error?.slice(0, 500) ?? null
        }
      });
      if (last.outcome === 'succeeded') {
        succeeded += 1;
        providerRefundId = providerRefundId ? `${providerRefundId},${last.providerRefundId ?? ''}` : last.providerRefundId;
        continue;
      }
      outcome = last.outcome === 'unknown' ? 'unknown' : succeeded > 0 ? 'manual_review' : 'failed';
      break;
    }
    if (outcome !== 'succeeded') {
      // Gönderilmeyen kırılımlar kapasite tüketmesin
      await prisma.paymentRefundItem.updateMany({
        where: { refundId: refund.id, status: 'pending' },
        data: { status: 'failed', errorCode: 'NOT_SENT_AFTER_PREVIOUS_ITEM' }
      });
    }
  }

  const res = last!;
  const auditBase = { ...refund, status: outcome === 'manual_review' ? 'manual_review' : outcome } as AuditRefund;

  if (outcome === 'succeeded') {
    await finalizeSucceeded(refund.id, { providerRefundId, raw: res.raw }, ['processing']);
    logPaymentAudit('refund_succeeded', { refundId: refund.id, orderId: refund.orderId, amountMinor: refund.amountMinor });
    await audit({ action: 'refund.succeeded', refund: { ...auditBase, providerRefundId: providerRefundId ?? null }, actorId: opts.actorId, actorRole: opts.actorRole });
  } else if (outcome === 'failed') {
    if (opts.finalizeOnFailure !== false) {
      await finalizeFailed(refund.id, { errorCode: res.errorCode, error: res.error, raw: res.raw }, ['processing']);
    } else {
      await prisma.paymentRefund.updateMany({
        where: { id: refund.id, status: 'processing' },
        data: { errorCode: res.errorCode ?? null, errorMessage: res.error?.slice(0, 500) ?? null }
      });
    }
    logPaymentAudit('refund_failed', { refundId: refund.id, orderId: refund.orderId, errorCode: res.errorCode });
    await audit({ action: 'refund.failed', refund: auditBase, actorId: opts.actorId, actorRole: opts.actorRole, after: { errorCode: res.errorCode } });
  } else {
    await prisma.paymentRefund.updateMany({
      where: { id: refund.id, status: 'processing' },
      data: {
        status: outcome,
        errorCode: outcome === 'manual_review' ? 'PARTIAL_ITEM_FAILURE' : res.errorCode ?? null,
        errorMessage: res.error?.slice(0, 500) ?? null,
        providerRefundId: providerRefundId ?? undefined,
        providerResponse: res.raw ? (res.raw as Prisma.InputJsonValue) : undefined,
        lastCheckedAt: new Date()
      }
    });
    logPaymentAudit('refund_unknown', { refundId: refund.id, orderId: refund.orderId, errorCode: res.errorCode, outcome });
    await audit({ action: `refund.${outcome}`, refund: auditBase, actorId: opts.actorId, actorRole: opts.actorRole, after: { errorCode: res.errorCode } });
  }

  return {
    refundId: refund.id,
    outcome,
    providerRefundId,
    errorCode: outcome === 'manual_review' ? 'PARTIAL_ITEM_FAILURE' : res.errorCode,
    error: res.error
  };
}

/** Siparişin ödemesine ait tahsilat satırı (defter öncesi siparişlerde null) */
async function findOrderCapture(
  tx: Tx,
  order: { paymentProvider: string; paymentId: string | null }
) {
  if (!order.paymentId) return null;
  return tx.paymentCapture.findUnique({
    where: { provider_providerPaymentId: { provider: order.paymentProvider, providerPaymentId: order.paymentId } }
  });
}

/**
 * Biletli sipariş için iade satırı açar: sipariş (+tahsilat) kilidi + açık iade
 * kontrolü + üç seviyeli tutar sınırı + kırılım dağıtımı + bilet sahiplenmesi
 * tek transaction'da.
 */
export async function openTicketRefund(params: {
  orderId: string;
  ticketIds: string[];
  reason?: string;
  requestedBy?: string | null;
  requestedByRole?: string | null;
}): Promise<PaymentRefund> {
  return prisma.$transaction(async (tx) => {
    await lockOrder(tx, params.orderId);
    const order = await tx.order.findUnique({
      where: { id: params.orderId },
      select: {
        id: true,
        status: true,
        total: true,
        subtotal: true,
        discount: true,
        paymentProvider: true,
        paymentId: true,
        cartGroupId: true,
        items: { select: { ticketTypeId: true, quantity: true, unitPrice: true } }
      }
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
    // Parasız iptal edilmiş (CANCELLED / silinmiş) bilet varsa para iadesi
    // yapılmaz: sipariş toplamı bu biletin payını da içerir, iade tavanı güvenle
    // hesaplanamaz → manuel inceleme (production davranışı, ürün kararı 2026-12-11).
    const cancelledWithoutRefund = await tx.purchasedTicket.count({
      where: { orderId: order.id, OR: [{ status: 'CANCELLED' }, { deletedAt: { not: null } }] }
    });
    if (cancelledWithoutRefund > 0) {
      throw new RefundRejectedError(
        'cancelled_without_refund',
        'Bu siparişte parasız iptal edilmiş bilet var; iade tavanı güvenle hesaplanamadığı için otomatik para iadesi yapılmadı. Manuel inceleme gerekli.'
      );
    }

    const capture = await findOrderCapture(tx, order);
    if (capture) await lockCapture(tx, capture.id);

    // R5 — bilet başına gerçekten ödenen pay (satır fiyatı + kupon/BOGO,
    // en büyük kalan yöntemi). Güvenilir kırılım yoksa tahmin yapılmaz.
    const allTickets = await tx.purchasedTicket.findMany({
      where: { orderId: order.id },
      select: { id: true, ticketTypeId: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
    });
    const lineMinor = order.items.map((i) => ({
      ticketTypeId: i.ticketTypeId,
      quantity: i.quantity,
      unitPriceMinor: toMinor(i.unitPrice) ?? -1
    }));
    const shareResult = allocateTicketShares({
      totalMinor: toMinorStrict(order.total),
      subtotalMinor: toMinor(order.subtotal) ?? -1,
      discountMinor: toMinor(order.discount) ?? -1,
      lines: lineMinor,
      tickets: allTickets
    });
    if (!shareResult.ok) {
      throw new RefundRejectedError(
        'manual_review_required',
        `Siparişin bilet bazlı ödeme kırılımı güvenilir değil (${shareResult.reason}); iade tutarı tahmin edilmedi. Manuel inceleme gerekli.`,
        { manualReview: true }
      );
    }
    const shares = shareResult.shares;

    // Tutar, sahiplenmeden ÖNCE hesaplanır (yeni sahiplenilen biletler eski
    // sistemde iade edilmiş gibi sayılmasın).
    const { reservedMinor, totalMinor } = await reservedRefundAmount(tx, order, shares);

    // Koşullu sahiplenme: okutma (validateTicketInput) da VALID koşuluyla
    // günceller → aynı bilette iade ve okutmadan yalnızca biri kazanır. Girişte
    // okutulmuş (entryCount > 0, çok girişli politikada VALID kalır) bilet para
    // iadesine alınmaz.
    const claim = await tx.purchasedTicket.updateMany({
      where: { id: { in: params.ticketIds }, orderId: order.id, status: 'VALID', deletedAt: null, entryCount: 0 },
      data: { status: 'REFUNDED' }
    });
    if (claim.count !== params.ticketIds.length) {
      throw new RefundRejectedError(
        'tickets_not_refundable',
        'Bu biletler için başka bir iade işlemi sürüyor, tamamlandı veya bilet girişte okutuldu'
      );
    }

    let refundableMinor = totalMinor - reservedMinor;
    if (capture?.amountMinor != null) {
      const captureRemaining = capture.amountMinor - (await captureReservedMinor(tx, capture.id));
      refundableMinor = Math.min(refundableMinor, captureRemaining);
    }
    const remainingActive = await tx.purchasedTicket.count({
      where: { orderId: order.id, deletedAt: null, status: { in: ['VALID', 'USED'] } }
    });
    const selectedMinor = sumMinor(params.ticketIds.map((id) => shares.get(id) ?? 0));
    // Son aktif biletler iade ediliyorsa kalan tahsilatın tamamı; aksi hâlde
    // seçilen biletlerin gerçek payları (kalan tahsilatla sınırlı)
    const amountMinor =
      remainingActive === 0 ? refundableMinor : Math.min(refundableMinor, selectedMinor);
    if (!(amountMinor > 0)) {
      throw new RefundRejectedError('nothing_refundable', 'İade edilebilir tutar kalmadı');
    }

    // R6 — yalnızca bu siparişin kendi satırlarına ait kırılımlar. Sepette
    // aynı ödemeyi paylaşan diğer siparişlerin kırılımları hariç; eşleme
    // kanıtlanamazsa iade başlatılmaz (manuel inceleme; transaction geri alınır).
    const captureItems = parseCaptureItems(capture?.items);
    const siblingWhere: Prisma.OrderWhereInput[] = [];
    if (order.cartGroupId) siblingWhere.push({ cartGroupId: order.cartGroupId });
    if (order.paymentId) siblingWhere.push({ paymentId: order.paymentId, paymentProvider: order.paymentProvider });
    const siblings = siblingWhere.length
      ? await tx.order.findMany({
          where: { id: { not: order.id }, OR: siblingWhere },
          select: { items: { select: { ticketTypeId: true } } }
        })
      : [];
    const mapping = resolveOrderCaptureItems({
      captureItems,
      orderTicketTypeIds: order.items.map((i) => i.ticketTypeId),
      otherOrderTicketTypeIds: siblings.flatMap((o) => o.items.map((i) => i.ticketTypeId)),
      selectedTicketTypeIds: allTickets.filter((t) => params.ticketIds.includes(t.id)).map((t) => t.ticketTypeId)
    });
    if (!mapping.ok) {
      throw new RefundRejectedError(
        'manual_review_required',
        `Ödeme kırılımlarının bu siparişe ait olduğu kanıtlanamadı (${mapping.reason}); iade başlatılmadı. Manuel inceleme gerekli.`,
        { manualReview: true }
      );
    }

    const allocation = await allocateRefundItems(tx, {
      items: mapping.items,
      amountMinor,
      providerPaymentId: order.paymentId,
      paymentItemCount: captureItems.length
    });

    return tx.paymentRefund.create({
      data: {
        orderId: order.id,
        captureId: capture?.id ?? null,
        provider: order.paymentProvider,
        providerPaymentId: order.paymentId,
        amountMinor,
        currency: 'TRY',
        status: 'pending',
        ticketIds: params.ticketIds,
        reason: params.reason ?? null,
        requestedBy: params.requestedBy ?? null,
        requestedByRole: params.requestedByRole ?? null,
        items: allocation.rows.length > 0 ? { create: allocation.rows } : undefined
      }
    });
  });
}

/**
 * Biletsiz tahsilat (refund_required) için iade satırı açar. Tutar: PSP'nin
 * bildirdiği tahsilat (yoksa sipariş/sepet grubu toplamı) − önceki iadeler.
 * YENİ yol: CAPTURE_REFUND_ENABLED=true olmadıkça kapalıdır.
 */
export async function openCaptureRefund(params: {
  captureId: string;
  reason?: string;
  requestedBy?: string | null;
  requestedByRole?: string | null;
  /** manual_review tahsilatları yalnızca açık admin kararıyla iade edilir */
  allowManualReview?: boolean;
}): Promise<PaymentRefund> {
  if (!isCaptureRefundEnabled()) {
    throw new RefundRejectedError(
      'capture_refund_disabled',
      'Biletsiz tahsilat iadesi henüz etkin değil (sandbox doğrulaması bekliyor). iyzico panelinden iade edip kanıtla kapatın veya banka iadesi kullanın.'
    );
  }
  return prisma.$transaction(async (tx) => {
    const capture0 = await tx.paymentCapture.findUnique({ where: { id: params.captureId } });
    if (!capture0) throw new RefundRejectedError('capture_not_found', 'Tahsilat kaydı bulunamadı');
    await lockOrder(tx, capture0.orderId);
    await lockCapture(tx, capture0.id);
    const capture = await tx.paymentCapture.findUniqueOrThrow({ where: { id: params.captureId } });

    const allowed = capture.status === 'refund_required' ||
      (params.allowManualReview === true && capture.status === 'manual_review');
    if (!allowed) {
      throw new RefundRejectedError('capture_not_refundable', `Tahsilat durumu: ${capture.status}`);
    }
    if (capture.providerPaymentId.startsWith('unverified:')) {
      // Mutabakatın belirsiz-durum işareti: PSP'de doğrulanmış ödeme yok, iade gönderilmez
      throw new RefundRejectedError('capture_unverified', 'Doğrulanmamış ödeme işareti iade edilemez');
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
    const capturedMinor = capture.amountMinor ?? sumMinor(groupIds.map((o) => toMinor(o.total) ?? 0));
    const amountMinor = capturedMinor - (await captureReservedMinor(tx, capture.id));
    if (!(amountMinor > 0)) throw new RefundRejectedError('nothing_refundable', 'İade edilebilir tutar kalmadı');

    const allocation = await allocateRefundItems(tx, {
      items: parseCaptureItems(capture.items),
      amountMinor,
      providerPaymentId: capture.providerPaymentId
    });

    return tx.paymentRefund.create({
      data: {
        orderId: capture.orderId,
        captureId: capture.id,
        provider: capture.provider,
        providerPaymentId: capture.providerPaymentId,
        amountMinor,
        currency: capture.currency,
        status: 'pending',
        ticketIds: [],
        reason: params.reason ?? capture.reason ?? null,
        requestedBy: params.requestedBy ?? null,
        requestedByRole: params.requestedByRole ?? null,
        items: allocation.rows.length > 0 ? { create: allocation.rows } : undefined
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
  await audit({ action: 'refund.requested', refund, actorId: params.actorId, actorRole: params.actorRole, reason: params.reason ?? null });
  return executeRefund(refund.id, { actorId: params.actorId, actorRole: params.actorRole });
}

/** Manuel sonuçlandırmada kabul edilen kanıt */
export type RefundEvidence = {
  /** iyzico iade referansı / refundTxId / refundHostReference vb. */
  providerReference: string;
  /** 'provider_api' (raporlama servisiyle doğrulandı) | 'provider_panel' (admin panelden okudu) */
  method: 'provider_api' | 'provider_panel';
};

/**
 * Belirsiz / manuel inceleme iadesini admin sonuçlandırır. Başarılı sayılması
 * için sağlayıcı kanıtı (iade referansı) ZORUNLUDUR; yalnızca nota dayanarak
 * para iadesi gerçekleşmiş kabul edilmez. Kısmi başarı (bazı kırılımlar iade
 * edildi) "başarısız" olarak kapatılamaz.
 */
export async function resolveRefundManually(params: {
  refundId: string;
  outcome: 'succeeded' | 'failed';
  note: string;
  actorId: string;
  actorRole?: string | null;
  evidence?: RefundEvidence;
}): Promise<boolean> {
  await ensureDbConnection();
  const note = params.note.trim();
  if (note.length < 5) throw new RefundRejectedError('note_required', 'Açıklama zorunlu (en az 5 karakter)');
  const ref = params.evidence?.providerReference?.trim() ?? '';
  if (params.outcome === 'succeeded' && ref.length < 4) {
    throw new RefundRejectedError(
      'evidence_required',
      'Başarılı iade için sağlayıcı iade referansı (iyzico panelindeki iade işlem numarası) zorunlu'
    );
  }
  const before = await prisma.paymentRefund.findUnique({
    where: { id: params.refundId },
    include: { items: { select: { status: true } } }
  });
  if (!before) throw new RefundRejectedError('refund_not_found', 'İade kaydı bulunamadı');
  // Banka devri satırı bu yolla kapatılmaz (banka iade kuyruğundan yönetilir)
  if (before.errorCode === BANK_FALLBACK_CODE) {
    throw new RefundRejectedError('bank_refund_managed', 'Banka iadesi kuyruğundan yönetilir');
  }
  if (params.outcome === 'failed' && before.items.some((i) => i.status === 'succeeded')) {
    throw new RefundRejectedError(
      'partial_refund_succeeded_items',
      'Bazı kırılımlar iade edilmiş; "başarısız" kapatılamaz. Kalan tutarı panelden/bankadan tamamlayıp kanıtla "başarılı" kapatın.'
    );
  }
  const from: PaymentRefundStatus[] = ['unknown', 'manual_review'];
  const evidenceNote = ref ? `${note} [kanıt:${params.evidence!.method}:${ref}]` : note;
  const ok =
    params.outcome === 'succeeded'
      ? await finalizeSucceeded(params.refundId, { resolvedBy: params.actorId, note: evidenceNote, providerRefundId: before.providerRefundId ?? ref }, from)
      : await finalizeFailed(params.refundId, { resolvedBy: params.actorId, note: evidenceNote, errorCode: 'manual_resolution' }, from);
  if (!ok) throw new RefundRejectedError('refund_not_resolvable', `İade ${before.status} durumunda`);
  await audit({
    action: `refund.manual_${params.outcome}`,
    refund: { ...before, status: params.outcome },
    actorId: params.actorId,
    actorRole: params.actorRole ?? 'admin',
    before: { status: before.status },
    after: { status: params.outcome, note, evidence: params.evidence ?? null },
    reason: note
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
  const stale = await prisma.paymentRefund.findMany({
    where: { status: 'processing', updatedAt: { lt: cutoff } },
    select: { id: true }
  });
  let unknown = 0;
  for (const r of stale) {
    const res = await prisma.paymentRefund.updateMany({
      where: { id: r.id, status: 'processing' },
      data: { status: 'unknown', errorCode: 'STALE_PROCESSING', lastCheckedAt: now }
    });
    if (res.count > 0) {
      unknown += 1;
      await prisma.paymentRefundItem.updateMany({
        where: { refundId: r.id, status: 'processing' },
        data: { status: 'unknown', errorCode: 'STALE_PROCESSING' }
      });
    }
  }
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
  return { unknown, released };
}

/**
 * Banka (EFT) devrinden ÖNCE sağlayıcı tarafı iade geçmişi doğrulaması.
 * Kart iadesi kapalı olsa bile (CARD_REFUND_DISABLED / IYZICO_V1_REFUND_ENABLED
 * kapalı) çalışır. Sağlayıcının doğrulama yöntemi yoksa, çağrı hata verirse veya
 * zaman aşımına uğrarsa ok=false (fail-closed). Asla fırlatmaz; yeniden denemez.
 * Ücretsiz/yerel sağlayıcılarda para hareketi olmadığından doğrulama gerekmez.
 */
export async function verifyProviderRefundHistory(refund: {
  orderId: string;
  provider: string;
  providerPaymentId: string | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  if (refund.provider === 'free') return { ok: true };
  if (!refund.providerPaymentId) return { ok: false, error: 'Ödeme kimliği yok; sağlayıcı iade geçmişi doğrulanamadı' };
  let provider: PaymentProvider;
  try {
    provider = providerResolver(refund.provider as PaymentProviderName);
  } catch {
    return { ok: false, error: 'Sağlayıcı bulunamadı; iade geçmişi doğrulanamadı' };
  }
  if (!provider.verifyRefundHistory) {
    return { ok: false, error: 'Sağlayıcı iade geçmişi sorgulanamıyor; banka iadesi otomatik açılmadı' };
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('history_timeout')), refundTimeoutMs);
    });
    const res = await Promise.race([
      provider.verifyRefundHistory({ orderId: refund.orderId, paymentId: refund.providerPaymentId }),
      timeout
    ]);
    return res && res.ok === true ? { ok: true } : { ok: false, error: res?.error ?? 'Sağlayıcı iade geçmişi doğrulanamadı' };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error && err.message === 'history_timeout'
        ? 'Sağlayıcı iade geçmişi sorgusu zaman aşımına uğradı'
        : 'Sağlayıcı iade geçmişi sorgulanamadı'
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Banka devri yapılamayan (sağlayıcı geçmişi doğrulanamadı) iadeyi manuel
 * incelemeye alır: biletler sahiplenilmiş kalır, açık iade yeni iade ve EFT
 * açılmasını engeller. Admin sağlayıcı panelinden doğrulayıp
 * resolveRefundManually ile kapatır.
 */
export async function markRefundManualReview(
  refundId: string,
  data: { errorCode: string; error: string; actorId?: string | null; actorRole?: string | null }
): Promise<boolean> {
  const moved = await prisma.paymentRefund.updateMany({
    where: { id: refundId, status: 'processing' },
    data: { status: 'manual_review', errorCode: data.errorCode, errorMessage: data.error.slice(0, 500), lastCheckedAt: new Date() }
  });
  if (moved.count === 0) return false;
  await prisma.paymentRefundItem.updateMany({
    where: { refundId, status: { in: ['pending', 'processing'] } },
    data: { status: 'failed', errorCode: 'NOT_SENT_MANUAL_REVIEW' }
  });
  const row = await prisma.paymentRefund.findUnique({ where: { id: refundId } });
  if (row) {
    logPaymentAudit('refund_manual_review', { refundId, orderId: row.orderId, errorCode: data.errorCode });
    await audit({ action: 'refund.manual_review', refund: row, actorId: data.actorId, actorRole: data.actorRole, after: { errorCode: data.errorCode } });
  }
  return true;
}

/**
 * PSP iadesi kesin başarısız ve İSTEK GÖNDERİLMEDİ/PSP reddetti (veya PSP iade
 * API'si yok) → banka EFT iadesine devret. Para borcu sürdüğü için satır tutarı
 * iade edilebilir tutardan düşülmeye devam eder (errorCode=bank_refund_requested).
 * Biletler girişe kapanır, stok geri eklenir; sipariş/muhasebe EFT tamamlanana
 * kadar "iade edildi" sayılmaz.
 */
export async function handoffToBankRefund(params: {
  refundId: string;
  bankDetails: { accountHolder: string; iban: string };
  actorId?: string | null;
  partial: boolean;
}): Promise<string | null> {
  return prisma.$transaction(async (tx) => {
    const refund = await tx.paymentRefund.findUnique({ where: { id: params.refundId }, include: { items: { select: { status: true } } } });
    if (!refund) return null;
    // Herhangi bir kırılım kartta iade edildiyse / belirsizse bankaya devredilmez
    if (refund.items.some((i) => i.status === 'succeeded' || i.status === 'unknown' || i.status === 'processing')) return null;
    await lockOrder(tx, refund.orderId);
    // Siparişte sonucu belirsiz / incelemede başka bir iade varken EFT açılmaz
    const otherOpen = await tx.paymentRefund.count({
      where: {
        orderId: refund.orderId,
        id: { not: refund.id },
        status: { in: OPEN_REFUND_STATUSES },
        NOT: { errorCode: BANK_FALLBACK_CODE }
      }
    });
    if (otherOpen > 0) return null;
    const moved = await tx.paymentRefund.updateMany({
      where: { id: refund.id, status: 'processing' },
      data: { status: 'failed', errorCode: BANK_FALLBACK_CODE, lastCheckedAt: new Date() }
    });
    if (moved.count === 0) return null;
    const bank = await tx.bankRefundRequest.create({
      data: {
        orderId: refund.orderId,
        amount: minorToNumber(refund.amountMinor),
        accountHolder: params.bankDetails.accountHolder.trim(),
        iban: params.bankDetails.iban.replace(/\s+/g, '').toUpperCase(),
        reason: refund.reason,
        requestedBy: params.actorId ?? null,
        status: 'pending',
        // Yetkili admin iade akışından açılır → onaylı; EFT henüz gönderilmedi
        metadata: {
          provider: refund.provider,
          partial: params.partial,
          paymentRefundId: refund.id,
          amountMinor: refund.amountMinor,
          stage: 'approved',
          history: [{ to: 'approved', at: new Date().toISOString(), by: params.actorId ?? null }]
        }
      }
    });
    // Biletler girişe kapalı kalır (REFUNDED) ve stok geri eklenir. Sipariş ve
    // muhasebe para iadesi tamamlanmış gibi İŞARETLENMEZ: EFT yetkili admin
    // tarafından `completed` yapılınca (bank-refund.ts) sipariş refunded olur.
    await restoreStock(tx, refund.ticketIds);
    return bank.id;
  });
}
