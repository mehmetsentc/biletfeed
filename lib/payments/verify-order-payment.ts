import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { logPaymentAudit } from '@/lib/payments/payment-audit';
import { sumMinor, toMinor } from '@/lib/payments/money';

/** Kuruş toleransı (önceki 0.01 TL ile aynı); karşılaştırma tam sayıda */
const AMOUNT_TOLERANCE_MINOR = 1;

/** Callback sonrası ödenen tutarın sipariş (veya sepet grubu) toplamıyla eşleşmesini doğrular */
export async function verifyOrderPaymentAmount(params: {
  orderId: string;
  amount?: number;
  currency?: string;
  provider: string;
}): Promise<{ ok: true } | { ok: false; reason: string }> {
  // Para birimi tutardan bağımsız doğrulanır: tutar göndermeyen bir callback
  // (Tosla vb.) TRY dışı para birimiyle bilet üretemez.
  if (params.currency && params.currency !== 'TRY') {
    logPaymentAudit('callback_amount_mismatch', {
      orderId: params.orderId,
      provider: params.provider,
      reason: 'currency',
      expected: 'TRY',
      received: params.currency
    });
    return { ok: false, reason: 'Para birimi uyuşmazlığı' };
  }

  if (params.amount === undefined) {
    // Bazı sağlayıcılar (Tosla vb.) callback'te Amount göndermez.
    // Hash doğrulaması güvenliği zaten sağlar; amount yoksa geç.
    return { ok: true };
  }

  await ensureDbConnection();
  const order = await prisma.order.findFirst({
    where: { id: params.orderId, deletedAt: null },
    select: { total: true, cartGroupId: true }
  });

  if (!order) {
    return { ok: false, reason: 'Sipariş bulunamadı' };
  }

  let expectedMinor = toMinor(order.total) ?? 0;
  if (order.cartGroupId) {
    const siblings = await prisma.order.findMany({
      where: { cartGroupId: order.cartGroupId, deletedAt: null },
      select: { total: true }
    });
    expectedMinor = sumMinor(siblings.map((s) => toMinor(s.total) ?? 0));
  }
  const receivedMinor = toMinor(params.amount);
  const expected = expectedMinor / 100;

  if (receivedMinor === null || Math.abs(receivedMinor - expectedMinor) > AMOUNT_TOLERANCE_MINOR) {
    logPaymentAudit('callback_amount_mismatch', {
      orderId: params.orderId,
      provider: params.provider,
      expected,
      received: params.amount
    });
    return { ok: false, reason: 'Tutar uyuşmazlığı' };
  }

  return { ok: true };
}
