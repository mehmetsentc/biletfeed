import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import {
  runRefundAccountingNow,
  SETTLED_REFUND_WHERE,
  type AccountingJobRunResult
} from '@/lib/accounting/jobs';

/**
 * Sipariş iadesi muhasebe ters kayıtları:
 * iade faturası (iade başına tek) + e-belgesi; tam iadede orijinal e-belge
 * iptali + hakediş iptali + gelir tersine + mutabakat işareti.
 *
 * RC muhasebe: her iade (`payment_refunds`) kendi `accounting_jobs` satırıyla
 * izlenir ve yeniden denenir (lib/accounting/jobs.ts). Bu fonksiyon siparişin
 * muhasebeye yansıyacak (kart iadesi başarılı veya EFT'si tamamlanmış) iadelerini
 * kuyruğa alıp çalıştırır.
 */
export async function processOrderRefundAccounting(
  orderId: string
): Promise<AccountingJobRunResult[]> {
  await ensureDbConnection();
  const refunds = await prisma.paymentRefund.findMany({
    where: { orderId, ...SETTLED_REFUND_WHERE },
    select: { id: true, orderId: true },
    orderBy: { createdAt: 'asc' }
  });
  const results: AccountingJobRunResult[] = [];
  for (const refund of refunds) {
    const r = await runRefundAccountingNow(refund, 'direct');
    if (r) results.push(r);
  }
  return results;
}
