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
import type { PaymentProviderName, PaymentVerifyResult } from '@/lib/payments/types';
import { fulfillPaidOrder } from '@/lib/services/orders';
import type { PaymentCaptureStatus, Prisma } from '@prisma/client';

/** Geçici hatada otomatik yeniden deneme sınırı (sonra refund_required) */
export const MAX_FULFILLMENT_ATTEMPTS = 5;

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
  source?: 'callback' | 'reconciliation';
  status?: Extract<PaymentCaptureStatus, 'captured' | 'manual_review'>;
  reason?: string;
}): Promise<{ id: string; status: PaymentCaptureStatus; attempts: number }> {
  const row = await prisma.paymentCapture.upsert({
    where: {
      provider_providerPaymentId: {
        provider: params.provider,
        providerPaymentId: params.providerPaymentId
      }
    },
    create: {
      orderId: params.orderId,
      provider: params.provider,
      providerPaymentId: params.providerPaymentId,
      amount: params.amount ?? null,
      currency: params.currency ?? 'TRY',
      status: params.status ?? 'captured',
      reason: params.reason ?? null,
      source: params.source ?? 'callback'
    },
    update: {},
    select: { id: true, status: true, attempts: true }
  });
  return row;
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
  >;
  source?: 'callback' | 'reconciliation';
}): Promise<CaptureOutcome> {
  await ensureDbConnection();
  const { provider, verified } = params;
  const source = params.source ?? 'callback';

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
        source,
        status: 'manual_review',
        reason: `amount_check:${amountCheck.reason}`
      });
      captureId = cap.id;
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
    source
  });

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
    const flags = result.possibleDuplicate ? ['possible_duplicate_purchase'] : [];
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
