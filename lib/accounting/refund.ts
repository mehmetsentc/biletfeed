import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import {
  runRefundAccountingNow,
  type AccountingJobRunResult
} from '@/lib/accounting/jobs';

/**
 * Sipariş iadesi muhasebe ters kayıtları:
 * iade faturası (iade başına tek) + e-belgesi; tam iadede orijinal e-belge
 * iptali + hakediş iptali + gelir tersine + mutabakat işareti.
 *
 * RC muhasebe: her iade (`payment_refunds`) kendi `accounting_jobs` satırıyla
 * izlenir ve yeniden denenir (lib/accounting/jobs.ts). Bu fonksiyon siparişin
 * muhasebeye yansıyacak (başarılı veya bankaya devredilmiş) iadelerini
 * kuyruğa alıp çalıştırır.
 */
export async function processOrderRefundAccounting(
  orderId: string
): Promise<AccountingJobRunResult[]> {
  await ensureDbConnection();
  const refunds = await prisma.paymentRefund.findMany({
    where: {
      orderId,
      OR: [
        { status: 'succeeded' },
        { status: 'failed', errorCode: 'bank_refund_requested' }
      ]
    },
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
