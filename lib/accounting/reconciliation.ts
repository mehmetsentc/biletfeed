import { prisma } from '@/lib/db/prisma';
import { logAccountingAudit } from '@/lib/accounting/audit';
import { isUniqueViolation } from '@/lib/accounting/db-errors';

/**
 * Ödeme geçidi komisyon oranı TAHMİNİ — gerçek PSP kesintisi değildir.
 * Bu tablodaki feeAmount/netAmount kesin mali kayıt değildir; kayıt metadata'sında
 * `feeSource: 'estimated'` ve `providerVerified: false` olarak işaretlenir. Gerçek
 * kesinti sağlayıcı raporuyla (GÖREV 03 mutabakatı) doğrulanır. Oranlar mali
 * müşavir onayı olmadan değiştirilmez.
 */
const PROVIDER_FEE_RATES: Record<string, number> = {
  iyzico: 0.0289,
  tosla: 0.0299,
  paytr: 0.0299,
  stripe: 0.029,
  mock: 0,
  free: 0
};

export async function reconcilePayment(params: {
  orderId: string;
  provider: string;
  providerRef?: string | null;
  expectedAmount: number;
  receivedAmount?: number;
  currency?: 'TRY' | 'USD' | 'EUR';
}) {
  // DB: payment_reconciliations_one_per_order (kısmi tekil indeks)
  const findExisting = () =>
    prisma.paymentReconciliation.findFirst({
      where: { orderId: params.orderId },
      orderBy: { createdAt: 'asc' }
    });
  const existing = await findExisting();
  if (existing) return existing;

  const received = params.receivedAmount ?? params.expectedAmount;
  const feeRate = PROVIDER_FEE_RATES[params.provider] ?? 0.03;
  const feeAmount = Math.round(received * feeRate * 100) / 100;
  const netAmount = Math.round((received - feeAmount) * 100) / 100;
  const status =
    Math.abs(received - params.expectedAmount) < 0.01
      ? 'reconciled'
      : 'mismatch';

  let row;
  try {
    row = await prisma.paymentReconciliation.create({
      data: {
        orderId: params.orderId,
        provider: params.provider,
        providerRef: params.providerRef ?? null,
        expectedAmount: params.expectedAmount,
        receivedAmount: received,
        feeAmount,
        netAmount,
        currency: params.currency ?? 'TRY',
        status,
        reconciledAt: status === 'reconciled' ? new Date() : null,
        metadata: {
          feeSource: 'estimated',
          estimatedFeeRate: feeRate,
          providerVerified: false
        }
      }
    });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const winner = await findExisting();
    if (winner) return winner;
    throw err;
  }

  await logAccountingAudit({
    action: 'reconciliation.created',
    entityType: 'payment_reconciliation',
    entityId: row.id,
    after: { status, provider: params.provider, netAmount }
  });

  return row;
}

/** İade sonrası mutabakat kaydını işaretle (tutarlar korunur, metadata + mismatch) */
export async function markReconciliationRefunded(orderId: string) {
  const row = await prisma.paymentReconciliation.findFirst({
    where: { orderId }
  });
  if (!row) return null;

  const prevMeta =
    typeof row.metadata === 'object' &&
    row.metadata !== null &&
    !Array.isArray(row.metadata)
      ? (row.metadata as Record<string, unknown>)
      : {};

  const updated = await prisma.paymentReconciliation.update({
    where: { id: row.id },
    data: {
      status: 'mismatch',
      metadata: {
        ...prevMeta,
        refunded: true,
        refundedAt: new Date().toISOString(),
        originalStatus: row.status
      }
    }
  });

  await logAccountingAudit({
    action: 'reconciliation.refunded',
    entityType: 'payment_reconciliation',
    entityId: updated.id,
    before: { status: row.status },
    after: { status: 'mismatch', refunded: true }
  });

  return updated;
}
