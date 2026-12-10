import { describe, expect, it } from 'vitest';
import { evaluateOrganizerSalesReadiness } from './organizer-sales-readiness';

const billing = {
  iban: 'TR33 0006 1005 1978 6457 8413 26',
  companyLegalName: 'Örnek Organizasyon Ltd. Şti.',
  taxOffice: 'Konak',
  taxNumber: '1234567890',
  invoiceAddress: 'Alsancak Mah. 1 Sk. No:1 İzmir'
};

describe('evaluateOrganizerSalesReadiness', () => {
  it('doğrulanmış ve fatura profili tam organizatör hazırdır', () => {
    expect(
      evaluateOrganizerSalesReadiness({ status: 'approved', verified: true, billingProfiles: [billing] })
    ).toEqual({ ready: true, missing: [] });
  });

  it('otomatik onaylı ama doğrulanmamış organizatör ücretli satışa hazır değildir', () => {
    const r = evaluateOrganizerSalesReadiness({ status: 'approved', verified: false, billingProfiles: [billing] });
    expect(r.ready).toBe(false);
    expect(r.missing.join()).toMatch(/doğrulanmadı/);
  });

  it('eksik VKN veya IBAN fatura profilini geçersiz kılar', () => {
    const r = evaluateOrganizerSalesReadiness({
      status: 'approved',
      verified: true,
      billingProfiles: [{ ...billing, taxNumber: '12', iban: 'TR12' }]
    });
    expect(r.ready).toBe(false);
    expect(r.missing.join()).toMatch(/fatura\/IBAN/);
  });

  it('askıdaki organizatör hazır değildir', () => {
    expect(
      evaluateOrganizerSalesReadiness({ status: 'suspended', verified: true, billingProfiles: [billing] }).ready
    ).toBe(false);
  });
});
