import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { directoryEventWhere } from './organizers';

describe('herkese açık organizatör dizini', () => {
  it('yalnız yayında/tamamlanmış, silinmemiş iç etkinlikleri sayar', () => {
    expect(directoryEventWhere).toEqual({
      deletedAt: null,
      status: { in: ['published', 'completed'] },
      listingType: 'internal'
    });
  });

  it('özel şirket, iletişim ve ödeme alanlarını seçmez', () => {
    const src = readFileSync('lib/services/organizers.ts', 'utf8');
    const fn = src.slice(src.indexOf('export async function getPublicOrganizerDirectory'));
    for (const field of ['contactEmail', 'contactPhone', 'accountHolderName', 'commissionRate', 'billingProfiles', 'payouts', 'ownerId']) {
      expect(fn).not.toContain(field);
    }
    expect(fn).toContain("status: 'approved'");
  });

  it('organizatörler sayfası örnek veri kullanmaz', () => {
    const page = readFileSync('app/(site)/organizatorler/page.tsx', 'utf8');
    expect(page).not.toMatch(/mockOrganizers|mock-organizers|getAllOrganizers/);
  });
});
