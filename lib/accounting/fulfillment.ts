import { ensureDbConnection } from '@/lib/db/prisma';
import {
  runSaleAccountingNow,
  type AccountingJobRunResult
} from '@/lib/accounting/jobs';

/**
 * Ödeme tamamlandıktan sonra muhasebe işlemlerini çalıştırır.
 * Sipariş transaction'ı dışında çağrılmalıdır.
 *
 * RC muhasebe: iş artık kalıcı `accounting_jobs` satırıyla izlenir (fatura,
 * e-belge, mutabakat, hakediş, gelir, e-posta adımları). Hata yalnızca
 * loglanmaz; iş `failed` olur ve muhasebe cron'u yeniden dener. Dış sağlayıcı
 * sonucu bilinmiyorsa iş `manual_review`'a alınır, sağlayıcı yeniden çağrılmaz.
 * Alıcı fatura bilgisi `resolveOrderInvoiceBilling` ile (sipariş snapshot'ı →
 * legacy profil → boş) okunur. Ayrıntı: lib/accounting/jobs.ts.
 */
export async function processOrderAccounting(
  orderId: string
): Promise<AccountingJobRunResult | null> {
  await ensureDbConnection();
  return runSaleAccountingNow(orderId, 'direct');
}

export { resolveOrderInvoiceBilling } from '@/lib/accounting/order-billing';
export { createCreditNoteForRefund } from '@/lib/accounting/invoice';
export { processOrderRefundAccounting } from '@/lib/accounting/refund';
export { recognizeDueRevenue } from '@/lib/accounting/revenue';
export { logAccountingAudit } from '@/lib/accounting/audit';
