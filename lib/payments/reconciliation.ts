/**
 * GÖREV 02 — Ödeme mutabakatı (expire-orders cron'u, 15 dk'da bir).
 *
 *  1. Süresi dolmuş bekleyen sipariş iptal edilmeden ÖNCE PSP'de gerçekten
 *     ödenip ödenmediği sorgulanır (callback kaybolduysa / DB o an kopuksa).
 *     Ödenmişse normal tahsilat akışı (handleVerifiedPayment) çalışır.
 *     PSP sorgulanamazsa sipariş bu turda iptal edilmez; 48 saat sonra yine
 *     sorgulanamıyorsa iptal edilir (bekleyen sipariş stok ayırmaz).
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
import { handleVerifiedPayment, MAX_FULFILLMENT_ATTEMPTS } from '@/lib/payments/captures';
import { isAutoRefundEnabled, markStaleRefunds, refundCapture } from '@/lib/payments/refunds';
import { expireStalePendingOrders } from '@/lib/services/orders';

export const MAX_PROVIDER_LOOKUPS_PER_RUN = 20;
export const GIVE_UP_LOOKUP_AFTER_MS = 48 * 60 * 60 * 1000;
export const CAPTURE_RETRY_DELAY_MS = 2 * 60 * 1000;
export const MAX_AUTO_REFUNDS_PER_RUN = 5;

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
};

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
    autoRefunds: 0
  };

  // 1. Bekleyen siparişler: iptalden önce PSP sorgusu
  let lookups = 0;
  report.cancelledPending = await expireStalePendingOrders({
    shouldCancel: async (order) => {
      const name = order.paymentProvider as PaymentProviderName;
      if (name === 'free' || !order.paymentSessionId) return true;
      let provider: PaymentProvider;
      try {
        provider = providerResolver(name);
      } catch {
        return true;
      }
      if (!provider.retrieveCheckoutStatus) return true;
      if (lookups >= MAX_PROVIDER_LOOKUPS_PER_RUN) return false; // sonraki tura
      lookups += 1;
      try {
        const status = await provider.retrieveCheckoutStatus({
          id: order.id,
          paymentSessionId: order.paymentSessionId
        });
        if (!status) return true;
        if (status.valid && status.status === 'paid' && status.orderId === order.id) {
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
        return true;
      } catch (err) {
        report.lookupFailures += 1;
        console.warn('[reconciliation] provider lookup failed', order.id,
          err instanceof Error ? err.name : 'error');
        const expiredFor = order.expiresAt ? now.getTime() - order.expiresAt.getTime() : 0;
        return expiredFor > GIVE_UP_LOOKUP_AFTER_MS;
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
