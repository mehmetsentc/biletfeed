import { readEInvoiceMeta } from '@/lib/accounting/einvoice/meta';

/**
 * Faturanın MALİ BELGE niteliği (RC muhasebe — mock dürüstlüğü).
 *
 * `invoices` satırı her zaman iç kayıttır; yasal e-Arşiv/e-Fatura ancak gerçek
 * bir sağlayıcı (Paraşüt / GİB / entegratör) belgeyi kabul ettiğinde oluşur.
 * Production'da `EINVOICE_PROVIDER` tanımlı değilse kod varsayılanı `mock`tur:
 * mock "kabul" sonucu yasal belge DEĞİLDİR ve öyle gösterilmez.
 *
 * Ayırt etme:
 *  - `invoices.einvoice_provider` (bu sürümle eklendi) — e-belge sonucunu
 *    kaydeden sağlayıcı; yalnızca yeni kayıtlarda dolu.
 *  - Eski kayıtlar (kolon NULL): metadata'da açık mock işareti varsa (mock=true,
 *    provider/channel 'mock', providerRef 'mock-…') "test"; aksi halde metadata
 *    sonradan değişebildiği için kesin hüküm verilmez → "doğrulanmadı".
 */
export type InvoiceLegalStatus =
  | 'fiscal'
  | 'fiscal_pending'
  | 'not_fiscal_test'
  | 'not_fiscal'
  | 'unverified';

export const INVOICE_LEGAL_LABELS: Record<InvoiceLegalStatus, string> = {
  fiscal: 'Mali belge',
  fiscal_pending: 'Mali belge bekleniyor',
  not_fiscal_test: 'Mali belge değil (test)',
  not_fiscal: 'Mali belge değil (iç kayıt)',
  unverified: 'Doğrulanmadı'
};

/** Gerçek e-belge sağlayıcıları (mock ve none hariç) */
export const REAL_EINVOICE_PROVIDERS = new Set(['parasut', 'gib', 'gib-efatura', 'http']);

export function hasMockMarker(metadata: unknown, einvoiceProvider?: string | null): boolean {
  if (einvoiceProvider === 'mock') return true;
  const einv = readEInvoiceMeta(metadata);
  if (einv.mock === true) return true;
  if (einv.provider === 'mock' || einv.channel === 'mock') return true;
  return typeof einv.providerRef === 'string' && einv.providerRef.startsWith('mock-');
}

export function resolveInvoiceLegalStatus(invoice: {
  einvoiceProvider?: string | null;
  metadata: unknown;
}): InvoiceLegalStatus {
  if (hasMockMarker(invoice.metadata, invoice.einvoiceProvider)) return 'not_fiscal_test';

  const provider = invoice.einvoiceProvider ?? null;
  if (!provider) return 'unverified';
  if (!REAL_EINVOICE_PROVIDERS.has(provider)) return 'not_fiscal';

  const einv = readEInvoiceMeta(invoice.metadata);
  if (einv.status === 'accepted') return 'fiscal';
  // Kanalda iptal edilen gerçek belge: iptal ayrı gösterilir (yaşam döngüsü "İptal")
  if (einv.cancelledAt && typeof einv.uuid === 'string' && einv.uuid) return 'fiscal';
  if (einv.status === 'submitted' || einv.status === 'pending') return 'fiscal_pending';
  return 'not_fiscal';
}

export function describeInvoiceLegalStatus(invoice: {
  einvoiceProvider?: string | null;
  metadata: unknown;
}): { legalStatus: InvoiceLegalStatus; legalLabel: string; isFiscalDocument: boolean } {
  const legalStatus = resolveInvoiceLegalStatus(invoice);
  return {
    legalStatus,
    legalLabel: INVOICE_LEGAL_LABELS[legalStatus],
    isFiscalDocument: legalStatus === 'fiscal'
  };
}
