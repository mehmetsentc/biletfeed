import { prisma } from '@/lib/db/prisma';

/**
 * Pilot ticari kullanım kapısı: ücretli bilet satışı yalnızca işletme tarafından
 * doğrulanmış (Organizer.verified) ve fatura/IBAN profili tamamlanmış
 * organizatörlere açılır. Organizatör kaydı otomatik onaylanmaya devam eder;
 * kapı, mevcut etkinlik onayı adımında uygulanır.
 */
export interface OrganizerSalesReadiness {
  ready: boolean;
  missing: string[];
}

type BillingSnapshot = {
  iban: string;
  companyLegalName: string;
  taxOffice: string;
  taxNumber: string;
  invoiceAddress: string;
};

export function evaluateOrganizerSalesReadiness(input: {
  status: string;
  verified: boolean;
  billingProfiles: BillingSnapshot[];
}): OrganizerSalesReadiness {
  const missing: string[] = [];
  if (input.status !== 'approved') missing.push('organizatör hesabı onaylı değil');
  if (!input.verified) missing.push('organizatör işletme tarafından doğrulanmadı');
  const complete = input.billingProfiles.some(
    (p) =>
      p.iban.replace(/\s+/g, '').length >= 26 &&
      p.companyLegalName.trim().length >= 2 &&
      p.taxOffice.trim().length >= 2 &&
      /^\d{10,11}$/.test(p.taxNumber.trim()) &&
      p.invoiceAddress.trim().length >= 5
  );
  if (!complete) missing.push('fatura/IBAN profili eksik (unvan, vergi dairesi, VKN/TCKN, adres, IBAN)');
  return { ready: missing.length === 0, missing };
}

export async function getOrganizerSalesReadiness(organizerId: string) {
  const organizer = await prisma.organizer.findUnique({
    where: { id: organizerId },
    select: {
      status: true,
      verified: true,
      billingProfiles: {
        where: { deletedAt: null },
        select: {
          iban: true,
          companyLegalName: true,
          taxOffice: true,
          taxNumber: true,
          invoiceAddress: true
        }
      }
    }
  });
  if (!organizer) return { ready: false, missing: ['organizatör bulunamadı'] };
  return evaluateOrganizerSalesReadiness(organizer);
}

/** Etkinliklerden herhangi birinde satışa açık ücretli bilet türü var mı? */
export async function eventsHavePaidTickets(eventIds: string[]): Promise<boolean> {
  const count = await prisma.ticketType.count({
    where: { eventId: { in: eventIds }, deletedAt: null, price: { gt: 0 }, invitationOnly: false }
  });
  return count > 0;
}

export function salesNotReadyMessage(missing: string[]): string {
  return `Ücretli satış onaylanamaz: ${missing.join('; ')}. Organizatörler sayfasından doğrulayın ve organizatörden fatura profilini tamamlamasını isteyin.`;
}
