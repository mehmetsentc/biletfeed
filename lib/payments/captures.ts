/**
 * GÖREV 02 — Doğrulanmış tahsilatların sahipsiz kalmaması.
 *
 * Akış (callback ve mutabakat cron'u aynı fonksiyonu kullanır):
 *   1. PSP doğrulaması (imza/retrieve) çağıran tarafta yapılır.
 *   2. Tahsilat `payment_captures` tablosuna, bilet oluşturma denenmeden ÖNCE
 *      ayrı bir yazmayla kaydedilir (provider + providerPaymentId benzersiz →
 *      tekrar gelen callback aynı satırı bulur).
 *   3. `fulfillPaidOrder` (sipariş satırı FOR UPDATE ile kilitli) çalışır.
 *   4. Sonuç tahsilat satırına yazılır:
 *        başarı                         → fulfilled
 *        kalıcı iş hatası (stok vb.)    → refund_required
 *        inceleme gerektiren durum      → manual_review
 *        geçici/sınıflandırılmamış hata → captured (cron yeniden dener;
 *                                          deneme sınırı → refund_required)
 *
 * Tutar/para birimi uyuşmazlığında bilet oluşturulmaz, tahsilat manual_review
 * olur (PSP'den para çekilmiş olabilir; otomatik karar verilmez).
 *
 * Bu modül hiçbir koşulda PSP'ye iade isteği göndermez.
 */
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { logPaymentAudit } from '@/lib/payments/payment-audit';
import { isFulfillmentError } from '@/lib/payments/fulfillment-errors';
import { verifyOrderPaymentAmount } from '@/lib/payments/verify-order-payment';
import type { PaymentCaptureItem, PaymentProviderName, PaymentVerifyResult } from '@/lib/payments/types';
import { toMinor } from '@/lib/payments/money';
import { iyzicoSignatureMode } from '@/lib/payments/financial-flags';
import { fulfillPaidOrder, releaseOrderReservations } from '@/lib/services/orders';
import type { PaymentCaptureStatus, Prisma } from '@prisma/client';

/** Geçici hatada otomatik yeniden deneme sınırı (sonra refund_required) */
export const MAX_FULFILLMENT_ATTEMPTS = 5;

/**
 * Belirsiz PSP durumu için admin incelemesi işaret satırı (mutabakat, 48 sa).
 * Gerçek bir tahsilat DEĞİLDİR: iade edilemez (refunds.ts), bilet üretmez.
 */
export const UNVERIFIED_PAYMENT_PREFIX = 'unverified:';
export const UNKNOWN_STATUS_REVIEW_REASON = 'psp_status_unknown';

export function isUnverifiedPaymentMarker(providerPaymentId: string): boolean {
  return providerPaymentId.startsWith(UNVERIFIED_PAYMENT_PREFIX);
}

export type CaptureOutcome =
  | { outcome: 'fulfilled'; orderId: string; ticketCount: number; alreadyFulfilled: boolean; captureId: string }
  | { outcome: 'refund_required'; orderId: string; captureId: string; reason: string }
  | { outcome: 'manual_review'; orderId: string; captureId: string | null; reason: string }
  | { outcome: 'retry_later'; orderId: string; captureId: string | null; reason: string };

function errorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  // Log/DB'ye bağlantı dizesi vb. sızmasın
  return msg.replace(/postgres(ql)?:\/\/\S+/gi, '[redacted-url]').slice(0, 500);
}

function errorCode(err: unknown): string {
  if (isFulfillmentError(err)) return err.code;
  const code = (err as { code?: unknown })?.code;
  return typeof code === 'string' ? code : 'unclassified_error';
}

/** Terminal olmayan durumlar — üzerine yazılabilir */
const OPEN_STATUSES: PaymentCaptureStatus[] = ['captured'];

/**
 * Tahsilatı kalıcı kaydeder (idempotent). Var olan satırın durumunu ezmez.
 */
export async function recordCapture(params: {
  orderId: string;
  provider: PaymentProviderName;
  providerPaymentId: string;
  amount?: number;
  currency?: string;
  items?: PaymentCaptureItem[];
  metadata?: Record<string, unknown>;
  source?: 'callback' | 'reconciliation';
  status?: Extract<PaymentCaptureStatus, 'captured' | 'manual_review'>;
  reason?: string;
}): Promise<{ id: string; status: PaymentCaptureStatus; attempts: number; orderId: string }> {
  const select = { id: true, status: true, attempts: true, orderId: true } as const;
  const where = {
    provider_providerPaymentId: {
      provider: params.provider,
      providerPaymentId: params.providerPaymentId
    }
  };
  try {
    return await prisma.paymentCapture.upsert({
      where,
      create: {
        orderId: params.orderId,
        provider: params.provider,
        providerPaymentId: params.providerPaymentId,
        amountMinor: toMinor(params.amount) ?? null,
        currency: params.currency ?? 'TRY',
        status: params.status ?? 'captured',
        reason: params.reason ?? null,
        source: params.source ?? 'callback',
        items: (params.items ?? []) as unknown as Prisma.InputJsonValue,
        metadata: (params.metadata ?? {}) as Prisma.InputJsonValue
      },
      update: {},
      select
    });
  } catch (err) {
    // Eşzamanlı callback'ler aynı anda INSERT'e düşerse kaybeden taraf benzersizlik
    // ihlali (P2002) alır: Prisma bu upsert'i SELECT+INSERT olarak çalıştırır. Yazma
    // tekrarlanmaz; kazanan satır okunur ve "var olan satırın durumunu ezmez"
    // sözleşmesi korunur.
    if (isUniqueViolation(err)) {
      const existing = await prisma.paymentCapture.findUnique({ where, select });
      if (existing) return existing;
    }
    throw err;
  }
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'P2002';
}

/** PSP'den gelen ve kalıcı saklanacak bilgi (kişisel/kart verisi yok) */
function captureMetadata(v: Pick<PaymentVerifyResult, 'fraudStatus' | 'signatureValid'>): Record<string, unknown> {
  const m: Record<string, unknown> = {};
  if (v.fraudStatus !== undefined) m.fraudStatus = v.fraudStatus;
  if (v.signatureValid !== undefined) m.signatureValid = v.signatureValid;
  return m;
}

/**
 * Aynı PSP ödeme kimliği başka bir siparişle gelirse: yeni sipariş biletlenmez,
 * mevcut tahsilat satırına çakışma işaretlenir ve denetim kaydı yazılır.
 */
async function flagPaymentIdConflict(captureId: string, otherOrderId: string, provider: string): Promise<void> {
  const row = await prisma.paymentCapture.findUnique({ where: { id: captureId }, select: { metadata: true } });
  const meta = (row?.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
    ? (row.metadata as Record<string, unknown>)
    : {});
  const others = Array.isArray(meta.conflictOrderIds) ? (meta.conflictOrderIds as string[]) : [];
  if (!others.includes(otherOrderId)) others.push(otherOrderId);
  await prisma.paymentCapture.update({
    where: { id: captureId },
    data: { metadata: { ...meta, paymentIdConflict: true, conflictOrderIds: others } as Prisma.InputJsonValue }
  });
  logPaymentAudit('capture_manual_review', { provider, orderId: otherOrderId, reason: 'payment_id_conflict' });
  try {
    const { logAccountingAudit } = await import('@/lib/accounting/audit');
    await logAccountingAudit({
      action: 'capture.payment_id_conflict',
      entityType: 'payment_capture',
      entityId: captureId,
      actorRole: 'system',
      after: { otherOrderId }
    });
  } catch {
    /* denetim logu yazılamazsa akışı bozma */
  }
}

async function transitionCapture(
  id: string,
  to: PaymentCaptureStatus,
  data: Omit<Prisma.PaymentCaptureUpdateManyMutationInput, 'status'> = {}
): Promise<boolean> {
  const res = await prisma.paymentCapture.updateMany({
    where: { id, status: { in: OPEN_STATUSES } },
    data: { ...data, status: to }
  });
  return res.count > 0;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Tosla 20 karakterli kısaltılmış sipariş kimliği gönderebilir (echo yoksa).
 * Tam UUID'ye çözülür; çözülemezse olduğu gibi döner (çağıran UUID kontrolü yapar).
 */
async function resolvePaymentOrderId(orderId: string): Promise<string> {
  if (UUID_RE.test(orderId) || orderId.length > 32) return orderId;
  const prefix = orderId.toLowerCase().replace(/[^0-9a-f]/g, '').slice(0, 32);
  if (!prefix) return orderId;
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM orders
    WHERE REPLACE(id::text, '-', '') ILIKE ${prefix + '%'}
      AND deleted_at IS NULL
    LIMIT 2
  `;
  // Belirsiz önek (birden fazla eşleşme) çözülmez
  return rows.length === 1 ? rows[0]!.id : orderId;
}

export type PaymentBindingFailure =
  | 'order_not_found'
  | 'provider_mismatch'
  | 'session_mismatch'
  | 'currency_mismatch'
  | 'cart_group_mismatch'
  | 'payment_id_conflict';

/**
 * Callback ↔ sipariş bağı: tahsilat yalnızca siparişin kendi ödeme oturumuna
 * aitse biletlenir. Geçerli imzalı bir Tosla callback'i bir iyzico siparişini
 * tamamlayamaz; başka oturumun / para biriminin / sepet grubunun ödemesi kabul
 * edilmez; PSP ödeme kimliği başka bir siparişe bağlıysa ikinci sipariş biletlenmez.
 */
export async function checkPaymentBinding(params: {
  provider: PaymentProviderName;
  orderId: string;
  providerPaymentId: string;
  sessionId?: string;
  currency?: string;
}): Promise<{ ok: true } | { ok: false; reason: PaymentBindingFailure }> {
  if (!UUID_RE.test(params.orderId)) return { ok: false, reason: 'order_not_found' };
  const order = await prisma.order.findFirst({
    where: { id: params.orderId, deletedAt: null },
    select: { id: true, paymentProvider: true, paymentSessionId: true, cartGroupId: true }
  });
  if (!order) return { ok: false, reason: 'order_not_found' };
  if (order.paymentProvider !== params.provider) return { ok: false, reason: 'provider_mismatch' };
  if (params.currency && params.currency !== 'TRY') return { ok: false, reason: 'currency_mismatch' };
  if (params.sessionId && order.paymentSessionId && params.sessionId !== order.paymentSessionId) {
    return { ok: false, reason: 'session_mismatch' };
  }
  if (order.cartGroupId) {
    // Sepet grubu tek ödemedir: tüm kardeşler aynı sağlayıcı ve aynı oturumda olmalı
    const siblings = await prisma.order.findMany({
      where: { cartGroupId: order.cartGroupId, deletedAt: null },
      select: { paymentProvider: true, paymentSessionId: true }
    });
    const mismatch = siblings.some(
      (s) =>
        s.paymentProvider !== order.paymentProvider ||
        (s.paymentSessionId ?? null) !== (order.paymentSessionId ?? null)
    );
    if (mismatch) return { ok: false, reason: 'cart_group_mismatch' };
  }
  if (params.providerPaymentId) {
    const other = await prisma.order.findFirst({
      where: {
        paymentId: params.providerPaymentId,
        paymentProvider: params.provider,
        id: { not: order.id },
        status: { in: ['paid', 'refunded'] },
        deletedAt: null
      },
      select: { id: true, cartGroupId: true }
    });
    if (other && !(order.cartGroupId && other.cartGroupId === order.cartGroupId)) {
      return { ok: false, reason: 'payment_id_conflict' };
    }
  }
  return { ok: true };
}

/**
 * PSP tarafından doğrulanmış "paid" sonucunu işler. Hata fırlatmaz; sonucu döner.
 * (DB tamamen erişilemezse recordCapture hatası yukarı çıkar — çağıran 5xx/yönlendirme
 * verir ve sipariş pending kalır; mutabakat cron'u PSP'yi sorgulayıp yeniden işler.)
 */
export async function handleVerifiedPayment(params: {
  provider: PaymentProviderName;
  verified: Pick<
    PaymentVerifyResult,
    'orderId' | 'providerPaymentId' | 'amount' | 'currency'
  > & Partial<Pick<PaymentVerifyResult, 'items' | 'fraudStatus' | 'signatureValid' | 'sessionId'>>;
  source?: 'callback' | 'reconciliation';
}): Promise<CaptureOutcome> {
  await ensureDbConnection();
  const { provider } = params;
  const verified = { ...params.verified, orderId: await resolvePaymentOrderId(params.verified.orderId) };
  const source = params.source ?? 'callback';
  const meta = captureMetadata(verified);

  /**
   * İnceleme kaydı: sipariş varsa tahsilat manual_review olarak saklanır (para
   * sahipsiz kalmaz), bilet üretilmez, sipariş alanları (sağlayıcı, ödeme
   * kimliği, durum) değiştirilmez. Var olan açık (captured) satır da incelemeye alınır.
   */
  async function recordForReview(reason: string): Promise<CaptureOutcome> {
    const exists = UUID_RE.test(verified.orderId)
      ? await prisma.order.count({ where: { id: verified.orderId } })
      : 0;
    let captureId: string | null = null;
    if (exists > 0) {
      const cap = await recordCapture({
        orderId: verified.orderId,
        provider,
        providerPaymentId: verified.providerPaymentId,
        amount: verified.amount,
        currency: verified.currency,
        items: verified.items,
        metadata: meta,
        source,
        status: 'manual_review',
        reason
      });
      captureId = cap.id;
      if (cap.orderId !== verified.orderId) {
        await flagPaymentIdConflict(cap.id, verified.orderId, provider);
        captureId = null;
      } else if (cap.status === 'captured') {
        await transitionCapture(cap.id, 'manual_review', { reason });
      }
    }
    logPaymentAudit('capture_manual_review', { provider, orderId: verified.orderId, reason });
    return { outcome: 'manual_review', orderId: verified.orderId, captureId, reason };
  }

  // İşaret satırı kimliği gerçek PSP ödeme kimliği olarak kabul edilmez
  if (isUnverifiedPaymentMarker(verified.providerPaymentId)) {
    return { outcome: 'manual_review', orderId: verified.orderId, captureId: null, reason: 'unverified_marker' };
  }

  // İmza `enforce` modunda tutmuyorsa: tahsilat saklanır, bilet üretilmez.
  if (verified.signatureValid === false && iyzicoSignatureMode() === 'enforce') {
    const exists = await prisma.order.count({ where: { id: verified.orderId } });
    let captureId: string | null = null;
    if (exists > 0) {
      const cap = await recordCapture({
        orderId: verified.orderId,
        provider,
        providerPaymentId: verified.providerPaymentId,
        amount: verified.amount,
        currency: verified.currency,
        items: verified.items,
        metadata: meta,
        source,
        status: 'manual_review',
        reason: 'signature_mismatch'
      });
      captureId = cap.id;
    }
    logPaymentAudit('capture_manual_review', { provider, orderId: verified.orderId, reason: 'signature_mismatch' });
    return { outcome: 'manual_review', orderId: verified.orderId, captureId, reason: 'signature_mismatch' };
  }

  const binding = await checkPaymentBinding({
    provider,
    orderId: verified.orderId,
    providerPaymentId: verified.providerPaymentId,
    sessionId: verified.sessionId,
    currency: verified.currency
  });
  if (!binding.ok) {
    return recordForReview(`binding:${binding.reason}`);
  }

  const amountCheck = await verifyOrderPaymentAmount({
    orderId: verified.orderId,
    amount: verified.amount,
    currency: verified.currency,
    provider
  });

  if (!amountCheck.ok) {
    // Sipariş bulunamadıysa tahsilat yine de bir siparişe bağlanamaz (FK);
    // yalnızca denetim logu kalır.
    const orderExists = await prisma.order.count({ where: { id: verified.orderId } });
    let captureId: string | null = null;
    if (orderExists > 0) {
      const cap = await recordCapture({
        orderId: verified.orderId,
        provider,
        providerPaymentId: verified.providerPaymentId,
        amount: verified.amount,
        currency: verified.currency,
        items: verified.items,
        metadata: meta,
        source,
        status: 'manual_review',
        reason: `amount_check:${amountCheck.reason}`
      });
      captureId = cap.id;
      if (cap.orderId !== verified.orderId) {
        await flagPaymentIdConflict(cap.id, verified.orderId, provider);
        captureId = null;
      }
    }
    logPaymentAudit('capture_manual_review', {
      provider,
      orderId: verified.orderId,
      reason: amountCheck.reason
    });
    return {
      outcome: 'manual_review',
      orderId: verified.orderId,
      captureId,
      reason: amountCheck.reason
    };
  }

  const capture = await recordCapture({
    orderId: verified.orderId,
    provider,
    providerPaymentId: verified.providerPaymentId,
    amount: verified.amount,
    currency: verified.currency,
    items: verified.items,
    metadata: meta,
    source
  });

  if (capture.orderId !== verified.orderId) {
    // Aynı ödeme kimliği başka siparişe bağlı: ikinci sipariş için bilet YOK.
    await flagPaymentIdConflict(capture.id, verified.orderId, provider);
    return { outcome: 'manual_review', orderId: verified.orderId, captureId: capture.id, reason: 'payment_id_conflict' };
  }

  if (capture.status === 'refund_required' || capture.status === 'manual_review' ||
      capture.status === 'refunded' || capture.status === 'resolved') {
    // Bu tahsilat daha önce karara bağlandı; tekrar gelen callback bilet üretmez.
    return capture.status === 'manual_review'
      ? { outcome: 'manual_review', orderId: verified.orderId, captureId: capture.id, reason: 'already_in_review' }
      : { outcome: 'refund_required', orderId: verified.orderId, captureId: capture.id, reason: `capture_${capture.status}` };
  }

  try {
    const result = await fulfillPaidOrder({
      orderId: verified.orderId,
      provider,
      providerPaymentId: verified.providerPaymentId
    });
    const flags = [
      ...(result.possibleDuplicate ? ['possible_duplicate_purchase'] : []),
      ...(result.couponOverLimit ? ['coupon_over_limit'] : [])
    ];
    await transitionCapture(capture.id, 'fulfilled', {
      attempts: { increment: 1 },
      lastError: null,
      ...(flags.length > 0 || result.orderId !== verified.orderId
        ? {
            metadata: {
              flags,
              ...(result.orderId !== verified.orderId
                ? { fulfilledOrderId: result.orderId }
                : {})
            }
          }
        : {})
    });
    // Belirsiz durum işareti (varsa) gerçek tahsilatla kapanır
    await prisma.paymentCapture
      .updateMany({
        where: {
          orderId: verified.orderId,
          providerPaymentId: { startsWith: UNVERIFIED_PAYMENT_PREFIX },
          status: 'manual_review'
        },
        data: {
          status: 'resolved',
          resolvedAt: new Date(),
          resolvedBy: 'system',
          resolutionNote: `PSP ödemesi doğrulandı ve biletlendi (tahsilat ${capture.id})`
        }
      })
      .catch(() => {});
    logPaymentAudit('callback_fulfilled', {
      provider,
      orderId: result.orderId,
      ticketCount: result.ticketCount,
      source
    });
    return {
      outcome: 'fulfilled',
      orderId: result.orderId,
      ticketCount: result.ticketCount,
      alreadyFulfilled: result.alreadyFulfilled,
      captureId: capture.id
    };
  } catch (err) {
    const code = errorCode(err);
    const message = errorMessage(err);
    const attempts = capture.attempts + 1;

    if (isFulfillmentError(err) && err.needsReview) {
      await transitionCapture(capture.id, 'manual_review', {
        reason: code,
        lastError: message,
        attempts: { increment: 1 }
      }).catch(() => {});
      logPaymentAudit('capture_manual_review', { provider, orderId: verified.orderId, reason: code });
      return { outcome: 'manual_review', orderId: verified.orderId, captureId: capture.id, reason: code };
    }

    const permanent = isFulfillmentError(err) && !err.retryable;
    if (permanent || attempts >= MAX_FULFILLMENT_ATTEMPTS) {
      await transitionCapture(capture.id, 'refund_required', {
        reason: permanent ? code : `max_attempts:${code}`,
        lastError: message,
        attempts: { increment: 1 }
      }).catch(() => {});
      logPaymentAudit('capture_refund_required', { provider, orderId: verified.orderId, reason: code });
      // Bu tahsilat bilet üretmeyecek: siparişin stok rezervasyonu satışa döner
      // (tahsilat kaydı kalır; para iadesi admin kararıyla).
      await releaseOrderReservations({ orderId: verified.orderId, reason: `capture_refund_required:${code}` }).catch(
        (relErr) => console.warn('[captures] reservation release failed', verified.orderId,
          relErr instanceof Error ? relErr.name : 'error')
      );
      return {
        outcome: 'refund_required',
        orderId: verified.orderId,
        captureId: capture.id,
        reason: code
      };
    }

    // Geçici: captured kalır; mutabakat yeniden dener.
    await prisma.paymentCapture
      .updateMany({
        where: { id: capture.id, status: 'captured' },
        data: { attempts: { increment: 1 }, lastError: message, reason: code }
      })
      .catch(() => {});
    logPaymentAudit('capture_retry_later', { provider, orderId: verified.orderId, reason: code });
    return { outcome: 'retry_later', orderId: verified.orderId, captureId: capture.id, reason: code };
  }
}
