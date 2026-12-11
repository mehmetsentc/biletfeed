import {
  EMPTY_ORDER_BILLING_SNAPSHOT,
  parseOrderBillingSnapshot
} from '@/lib/services/user-billing';

export type InvoiceBillingSource = {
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
 *
 * Ayrı modülde: hem fulfillment.ts (dışa aktarım) hem jobs.ts (satış faturası)
 * kullanır; fulfillment → jobs döngüsel bağımlılığı oluşmasın.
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
