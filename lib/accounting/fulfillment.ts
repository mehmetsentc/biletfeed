import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { createSaleInvoice } from '@/lib/accounting/invoice';
import { reconcilePayment } from '@/lib/accounting/reconciliation';
import {
  computePayoutAmounts,
  scheduleOrganizerPayout
} from '@/lib/accounting/commission';
import { deferRevenueRecognition } from '@/lib/accounting/revenue';
import { sendInvoiceEmail } from '@/lib/accounting/email';
import { getEInvoiceConfig } from '@/lib/accounting/einvoice/config';
import { submitInvoiceToGib } from '@/lib/accounting/einvoice/submit';
import {
  EMPTY_ORDER_BILLING_SNAPSHOT,
  parseOrderBillingSnapshot
} from '@/lib/services/user-billing';

type InvoiceBillingSource = {
  isCorporate: boolean;
  companyName: string | null;
  taxOffice: string | null;
  taxNumber: string | null;
  billingAddress: string | null;
};

/**
 * Faturada kullanılacak alıcı fatura bilgisi. Sırası: sipariş snapshot'ı →
 * (yalnız snapshot'ı NULL/okunamayan legacy sipariş) kullanıcı fatura profili → boş.
 * Fatura/iade faturası üreten başka bir yer bu sırayı izlemelidir.
 */
export function resolveOrderInvoiceBilling(order: {
  billingSnapshot: unknown;
  user: { billingProfile: InvoiceBillingSource | null };
}): InvoiceBillingSource & { source: 'snapshot' | 'profile' | 'none' } {
  const snapshot = parseOrderBillingSnapshot(order.billingSnapshot);
  if (snapshot) return { ...snapshot, source: 'snapshot' };
  const profile = order.user.billingProfile;
  if (profile) {
    return {
      isCorporate: profile.isCorporate,
      companyName: profile.companyName,
      taxOffice: profile.taxOffice,
      taxNumber: profile.taxNumber,
      billingAddress: profile.billingAddress,
      source: 'profile'
    };
  }
  return { ...EMPTY_ORDER_BILLING_SNAPSHOT, source: 'none' };
}

/**
 * Ödeme tamamlandıktan sonra muhasebe işlemlerini çalıştırır.
 * Sipariş transaction'ı dışında çağrılmalıdır.
 */
export async function processOrderAccounting(orderId: string): Promise<void> {
  await ensureDbConnection();

  const order = await prisma.order.findFirst({
    where: { id: orderId, status: 'paid', deletedAt: null },
    include: {
      user: { include: { billingProfile: true } },
      event: { select: { title: true, startDate: true, endDate: true } },
      items: { include: { ticketType: { select: { name: true } } } }
    }
  });

  if (!order) return;

  const alreadyInvoiced = await prisma.invoice.findFirst({
    where: { orderId, status: 'issued' }
  });
  if (alreadyInvoiced) return;

  // Önce siparişin kendi fatura snapshot'ı (checkout'ta alıcının girdiği veri);
  // kullanıcı profili yalnız snapshot'ı olmayan legacy siparişler için yedektir.
  const billing = resolveOrderInvoiceBilling(order);
  const isCorporate =
    billing.isCorporate === true &&
    (billing.taxNumber ?? '').replace(/\D/g, '').length === 10;

  const buyerName = isCorporate
    ? billing.companyName?.trim() ||
      order.attendeeName?.trim() ||
      order.user.displayName?.trim() ||
      'Kurumsal Müşteri'
    : order.attendeeName?.trim() ||
      billing.companyName?.trim() ||
      order.user.displayName?.trim() ||
      'Bireysel Müşteri';

  // Bireysel / nihai tüketici: vergi no DB'de null; GİB katmanı 11111111111 kullanır
  const invoice = await createSaleInvoice({
    orderId: order.id,
    userId: order.userId,
    buyerName,
    buyerTaxNumber: isCorporate ? billing.taxNumber : null,
    buyerTaxOffice: isCorporate ? billing.taxOffice : null,
    buyerAddress: billing.billingAddress ?? null,
    totalGross: order.total,
    currency: 'TRY',
    lines: order.items.map((item) => ({
      description: `${order.event.title} — ${item.ticketType.name}`,
      quantity: item.quantity,
      unitPriceGross: item.unitPrice
    }))
  });

  // e-belge gönderimi (Paraşüt / GİB / mock). Hata siparişi bozmaz (failSoft).
  await submitInvoiceToGib({
    invoiceId: invoice.id,
    buyerEmail: order.user.email ?? order.attendeeEmail
  });

  await reconcilePayment({
    orderId: order.id,
    provider: order.paymentProvider,
    providerRef: order.paymentId,
    expectedAmount: order.total
  });

  const payoutAmounts = computePayoutAmounts({
    subtotal: order.subtotal,
    total: order.total,
    commission: order.commission
  });

  await scheduleOrganizerPayout({
    orderId: order.id,
    organizerId: order.organizerId,
    eventId: order.eventId,
    grossAmount: payoutAmounts.grossAmount,
    commissionAmount: payoutAmounts.commissionAmount
  });

  await deferRevenueRecognition({
    orderId: order.id,
    amount: order.total,
    eventDate: order.event.endDate
  });

  const einvoiceConfig = getEInvoiceConfig();
  const skipResend =
    einvoiceConfig.provider === 'parasut' &&
    einvoiceConfig.parasut.skipResendInvoice;

  if (order.user.email && !skipResend) {
    await sendInvoiceEmail({
      to: order.user.email,
      invoiceNumber: invoice.invoiceNumber,
      totalGross: invoice.totalGross,
      currency: invoice.currency,
      orderId: order.id,
      invoiceId: invoice.id,
      buyerName,
      eventTitle: order.event.title,
      issuedAt: invoice.issuedAt ?? undefined
    });
  }
}

export { createCreditNoteForRefund } from '@/lib/accounting/invoice';
export { processOrderRefundAccounting } from '@/lib/accounting/refund';
export { recognizeDueRevenue } from '@/lib/accounting/revenue';
export { logAccountingAudit } from '@/lib/accounting/audit';
