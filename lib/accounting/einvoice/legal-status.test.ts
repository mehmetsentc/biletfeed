import { describe, expect, it } from 'vitest';
import {
  describeInvoiceLegalStatus,
  resolveInvoiceLegalStatus
} from '@/lib/accounting/einvoice/legal-status';
import { notFiscalNoticeFor } from '@/lib/accounting/email';
import { buildInvoiceEmail } from '@/lib/email/invoice-template';

const meta = (einvoice: Record<string, unknown>) => ({ einvoice });

describe('mali belge niteliği (mock dürüstlüğü)', () => {
  it('yeni kayıt, mock sağlayıcı kabul etse bile mali belge değildir (test)', () => {
    const r = describeInvoiceLegalStatus({
      einvoiceProvider: 'mock',
      metadata: meta({ provider: 'mock', status: 'accepted', mock: true, uuid: 'u-1' })
    });
    expect(r.legalStatus).toBe('not_fiscal_test');
    expect(r.legalLabel).toBe('Mali belge değil (test)');
    expect(r.isFiscalDocument).toBe(false);
  });

  it('eski kayıt (kolon NULL) metadata mock işaretiyle test olarak ayırt edilir', () => {
    expect(resolveInvoiceLegalStatus({ einvoiceProvider: null, metadata: meta({ mock: true, status: 'accepted' }) })).toBe('not_fiscal_test');
    expect(resolveInvoiceLegalStatus({ einvoiceProvider: null, metadata: meta({ providerRef: 'mock-abcd1234', status: 'accepted' }) })).toBe('not_fiscal_test');
    expect(resolveInvoiceLegalStatus({ einvoiceProvider: null, metadata: meta({ channel: 'mock' }) })).toBe('not_fiscal_test');
  });

  it('eski kayıt, mock işareti yoksa (Paraşüt kabul yazsa bile) doğrulanmadı', () => {
    const r = describeInvoiceLegalStatus({
      einvoiceProvider: null,
      metadata: meta({ provider: 'parasut', status: 'accepted', uuid: 'x' })
    });
    expect(r.legalStatus).toBe('unverified');
    expect(r.legalLabel).toBe('Doğrulanmadı');
    expect(resolveInvoiceLegalStatus({ einvoiceProvider: null, metadata: {} })).toBe('unverified');
  });

  it('gerçek sağlayıcı: kabul → mali belge; gönderildi → bekleniyor; hata → değil', () => {
    expect(resolveInvoiceLegalStatus({ einvoiceProvider: 'parasut', metadata: meta({ status: 'accepted' }) })).toBe('fiscal');
    expect(resolveInvoiceLegalStatus({ einvoiceProvider: 'parasut', metadata: meta({ status: 'submitted' }) })).toBe('fiscal_pending');
    expect(resolveInvoiceLegalStatus({ einvoiceProvider: 'gib', metadata: meta({ status: 'failed' }) })).toBe('not_fiscal');
    // kanalda iptal edilmiş gerçek belge mali belgedir (iptal ayrı gösterilir)
    expect(
      resolveInvoiceLegalStatus({ einvoiceProvider: 'parasut', metadata: meta({ status: 'rejected', cancelledAt: '2026-12-11', uuid: 'u' }) })
    ).toBe('fiscal');
  });

  it('kanal kapalı (none) → mali belge değil (iç kayıt)', () => {
    expect(resolveInvoiceLegalStatus({ einvoiceProvider: 'none', metadata: meta({ status: 'skipped' }) })).toBe('not_fiscal');
  });

  it('müşteri e-postası mali belge olmayanı fatura olarak sunmaz', () => {
    const notice = notFiscalNoticeFor('not_fiscal_test');
    expect(notice).toMatch(/Mali belge değil \(test\)/);
    expect(notFiscalNoticeFor('fiscal')).toBeUndefined();
    const html = buildInvoiceEmail({
      buyerName: 'A',
      invoiceNumber: 'BF2026000001',
      totalGross: 100,
      currency: 'TRY',
      notFiscalNotice: notice
    });
    expect(html).toContain('Sipariş belgeniz');
    expect(html).toContain('Mali belge değil (test)');
    expect(html).not.toContain('Faturanız hazır');
  });
});
