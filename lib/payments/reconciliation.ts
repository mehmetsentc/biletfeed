/**
 * GÖREV 02 — Ödeme mutabakatı (expire-orders cron'u, 15 dk'da bir).
 *
 *  1. Süresi dolmuş bekleyen sipariş iptal edilmeden ÖNCE PSP'de gerçekten
 *     ödenip ödenmediği sorgulanır (callback kaybolduysa / DB o an kopuksa).
 *     Ödenmişse normal tahsilat akışı (handleVerifiedPayment) çalışır.
 *     Yalnızca PSP'nin AÇIK sonucu (valid + failed/cancelled) iptal nedenidir.
 *     Belirsiz durum (sorgu hatası/zaman aşımı, null yanıt, sonuçlanmamış
 *     ödeme, sağlayıcı yok/sorgulanamıyor, sipariş kimliği tutmuyor) asla
 *     "başarısız" sayılmaz: sipariş bekler (stok/kupon rezervasyonu korunur).
 *     48 saat sonra hâlâ belirsizse sipariş iptal EDİLMEZ; `payment_captures`
 *     tablosuna `unverified:<orderId>` kimlikli manual_review işaret satırı
 *     yazılır (admin kuyruğunda görünür) ve sipariş otomatik taramadan çıkar.
 *     Admin bu satırı kapatınca sipariş iptal edilip rezervasyon bırakılır
 *     (admin-finance.resolveCaptureManually); geç gelen gerçek ödeme normal
 *     tahsilat akışıyla işlenir ve işaret satırı kendiliğinden kapanır.
 *     R12 — PSP oturumu olmayan (paymentSessionId=null) bekleyen sipariş:
 *     sorgulanacak oturum yoktur ve ödeme sayfaları oturumsuz siparişi
 *     açmaz; süre dolunca iptal edilir. Bu siparişe hiçbir yolda otomatik
 *     YENİ PSP oturumu açılmaz (createCheckout yeniden kullanımı da
 *     paymentSessionId≠null şartı arar). Geç gelen gerçek callback yine
 *     handleVerifiedPayment ile işlenir (iptal edilmiş sipariş kurtarma yolu).
 *  2. Geçici hatayla `captured` kalmış tahsilatlar için bilet oluşturma
 *     yeniden denenir (deneme sınırı captures.ts'de).
 *  3. Yarıda kesilmiş iadeler sınıflandırılır (refunds.ts markStaleRefunds).
 *  4. Otomatik iade yalnızca AUTO_REFUND_ENABLED=true + production'da;
 *     varsayılan KAPALI → refund_required kayıtlar admin onayını bekler.
 *
 * PSP'ye iade isteği yalnızca 4. adımda (açıkça etkinleştirilmişse) gönderilir.
 */
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { logPaymentAudit } from '@/lib/payments/payment-audit';
import { getPaymentProvider } from '@/lib/payments/provider';
import type { PaymentProvider, PaymentProviderName } from '@/lib/payments/types';
import {
  handleVerifiedPayment,
  MAX_FULFILLMENT_ATTEMPTS,
  recordCapture,
  UNKNOWN_STATUS_REVIEW_REASON,
  UNVERIFIED_PAYMENT_PREFIX
} from '@/lib/payments/captures';
import { isAutoRefundEnabled, markStaleRefunds, refundCapture } from '@/lib/payments/refunds';
import { expireStalePendingOrders, releaseOrphanedReservations } from '@/lib/services/orders';

export const MAX_PROVIDER_LOOKUPS_PER_RUN = 20;
export const GIVE_UP_LOOKUP_AFTER_MS = 48 * 60 * 60 * 1000;
export const CAPTURE_RETRY_DELAY_MS = 2 * 60 * 1000;
export const MAX_AUTO_REFUNDS_PER_RUN = 5;
export { UNVERIFIED_PAYMENT_PREFIX, UNKNOWN_STATUS_REVIEW_REASON };

let providerResolver: (name: PaymentProviderName) => PaymentProvider = (name) =>
  getPaymentProvider(name);
export function __setReconciliationProviderResolverForTests(
  fn: ((name: PaymentProviderName) => PaymentProvider) | null
): void {
  providerResolver = fn ?? ((name) => getPaymentProvider(name));
}

export type ReconciliationReport = {
  cancelledPending: number;
  paidFoundAtProvider: number;
  lookupFailures: number;
  capturesRetried: number;
  capturesFulfilled: number;
  refundsMarkedUnknown: number;
  refundsReleased: number;
  autoRefunds: number;
  /** PSP durumu belirsiz kaldığı için bu turda iptal edilmeyen sipariş sayısı */
  unknownStatus: number;
  /** 48 saati aşıp manual_review'a alınan belirsiz sipariş sayısı */
  unknownEscalated: number;
  /** İptal/iade edilmiş siparişlerden bırakılan rezervasyon adedi */
  stockHoldsReleased: number;
  /** İptal/iade edilmiş siparişlerden bırakılan kupon kullanımı */
  couponUsesReleased: number;
};

/**
 * 48 saati aşan belirsiz ödeme: sipariş iptal edilmez, admin kuyruğunda görünür
 * bir manual_review işaret satırı yazılır (idempotent). Stok/kupon rezervasyonu
 * siparişe bağlı kalır; para hareketi yapılmaz.
 */
async function escalateUnknownPayment(
  order: { id: string; paymentProvider: string; paymentSessionId: string | null; expiresAt: Date | null },
  why: string
): Promise<void> {
  await recordCapture({
    orderId: order.id,
    provider: order.paymentProvider as PaymentProviderName,
    providerPaymentId: `${UNVERIFIED_PAYMENT_PREFIX}${order.id}`,
    status: 'manual_review',
    reason: UNKNOWN_STATUS_REVIEW_REASON,
    source: 'reconciliation',
    metadata: {
      unverifiedPayment: true,
      why,
      paymentSessionId: order.paymentSessionId,
      expiresAt: order.expiresAt?.toISOString() ?? null
    }
  });
  logPaymentAudit('capture_manual_review', {
    provider: order.paymentProvider,
    orderId: order.id,
    reason: `${UNKNOWN_STATUS_REVIEW_REASON}:${why}`
  });
}

export async function runPaymentReconciliation(now = new Date()): Promise<ReconciliationReport> {
  await ensureDbConnection();
  const report: ReconciliationReport = {
    cancelledPending: 0,
    paidFoundAtProvider: 0,
    lookupFailures: 0,
    capturesRetried: 0,
    capturesFulfilled: 0,
    refundsMarkedUnknown: 0,
    refundsReleased: 0,
    autoRefunds: 0,
    unknownStatus: 0,
    unknownEscalated: 0,
    stockHoldsReleased: 0,
    couponUsesReleased: 0
  };

  // 1. Bekleyen siparişler: iptalden önce PSP sorgusu
  let lookups = 0;
  report.cancelledPending = await expireStalePendingOrders({
    shouldCancel: async (order) => {
      const name = order.paymentProvider as PaymentProviderName;
      // Ücretsiz sipariş PSP'ye gitmez. R12: oturumu olmayan siparişte sorgulanacak
      // PSP ödemesi yoktur (ödeme sayfası açılmaz) → iptal; yeni oturum açılmaz.
      if (name === 'free' || !order.paymentSessionId) return true;

      const expiredFor = order.expiresAt ? now.getTime() - order.expiresAt.getTime() : 0;
      // Belirsiz durum: bu turda iptal YOK; 48 saat sonra manual_review işareti.
      const unknown = async (why: string): Promise<boolean> => {
        report.unknownStatus += 1;
        if (expiredFor > GIVE_UP_LOOKUP_AFTER_MS) {
          try {
            await escalateUnknownPayment(order, why);
            report.unknownEscalated += 1;
          } catch (err) {
            console.warn('[reconciliation] unknown status escalation failed', order.id,
              err instanceof Error ? err.name : 'error');
          }
        }
        return false;
      };

      let provider: PaymentProvider;
      try {
        provider = providerResolver(name);
      } catch {
        return unknown('provider_unavailable');
      }
      if (!provider.retrieveCheckoutStatus) return unknown('status_not_queryable');
      if (lookups >= MAX_PROVIDER_LOOKUPS_PER_RUN) return false; // sonraki tura
      lookups += 1;
      try {
        const status = await provider.retrieveCheckoutStatus({
          id: order.id,
          paymentSessionId: order.paymentSessionId
        });
        if (!status) return unknown('no_status');
        if (status.valid && status.status === 'paid') {
          if (status.orderId !== order.id) return unknown('order_mismatch');
          report.paidFoundAtProvider += 1;
          logPaymentAudit('reconciliation_paid_found', { provider: name, orderId: order.id });
          try {
            await handleVerifiedPayment({ provider: name, verified: status, source: 'reconciliation' });
          } catch (err) {
            console.warn('[reconciliation] paid order handling failed', order.id,
              err instanceof Error ? err.name : 'error');
          }
          return false; // ödenmiş sipariş asla iptal edilmez
        }
        // Yalnızca PSP'nin açık "ödenmedi" sonucu iptal nedenidir
        if (status.valid && (status.status === 'failed' || status.status === 'cancelled')) return true;
        return unknown('not_final');
      } catch (err) {
        report.lookupFailures += 1;
        console.warn('[reconciliation] provider lookup failed', order.id,
          err instanceof Error ? err.name : 'error');
        return unknown('lookup_failed');
      }
    }
  });

  // 2. Geçici hatayla bekleyen tahsilatlar
  const retry = await prisma.paymentCapture.findMany({
    where: {
      status: 'captured',
      attempts: { lt: MAX_FULFILLMENT_ATTEMPTS },
      updatedAt: { lt: new Date(now.getTime() - CAPTURE_RETRY_DELAY_MS) }
    },
    orderBy: { createdAt: 'asc' },
    take: 20
  });
  for (const cap of retry) {
    report.capturesRetried += 1;
    const res = await handleVerifiedPayment({
      provider: cap.provider as PaymentProviderName,
      verified: {
        orderId: cap.orderId,
        providerPaymentId: cap.providerPaymentId,
        amount: cap.amountMinor != null ? cap.amountMinor / 100 : undefined,
        currency: cap.currency
      },
      source: 'reconciliation'
    });
    if (res.outcome === 'fulfilled') report.capturesFulfilled += 1;
  }

  // 2b. Bekleme dışına çıkmış siparişlerde kalmış stok/kupon rezervasyonları
  const orphaned = await releaseOrphanedReservations();
  report.stockHoldsReleased = orphaned.stock;
  report.couponUsesReleased = orphaned.coupons;

  // 3. Yarıda kalmış iadeler
  const stale = await markStaleRefunds(now);
  report.refundsMarkedUnknown = stale.unknown;
  report.refundsReleased = stale.released;

  // 4. Otomatik iade (varsayılan kapalı)
  if (isAutoRefundEnabled()) {
    const due = await prisma.paymentCapture.findMany({
      where: { status: 'refund_required' },
      orderBy: { createdAt: 'asc' },
      take: MAX_AUTO_REFUNDS_PER_RUN
    });
    for (const cap of due) {
      try {
        await refundCapture({ captureId: cap.id, actorRole: 'system', reason: `auto:${cap.reason ?? ''}` });
        report.autoRefunds += 1;
      } catch (err) {
        console.warn('[reconciliation] auto refund skipped', cap.id,
          err instanceof Error ? err.message : 'error');
      }
    }
  }

  return report;
}
