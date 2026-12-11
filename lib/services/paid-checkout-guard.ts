import { prisma } from '@/lib/db/prisma';
import { evaluateOrganizerSalesReadiness } from '@/lib/services/organizer-sales-readiness';
import { isSalesClosedTicketType } from '@/lib/tickets/purchase-types';

/**
 * Ücretli ödeme başlangıcında organizatör + etkinlik + bilet hazırlığı (2026-12-11).
 *
 * Neden: organizatör hazırlığı (`organizer-sales-readiness`) yalnızca etkinlik
 * onayında ve ücretliye geçişte kontrol ediliyordu. Onaydan sonra askıya alınan
 * organizatör, silinen fatura profili, yayından kalkan etkinlik veya kapanan
 * satış penceresi yeni ücretli ödemeyi durdurmuyordu.
 *
 * Kurallar (yalnız ücretli ödeme, sipariş/koltuk/fatura yazımından ÖNCE):
 * - organizatör onaylı (askıda değil), işletme doğrulamalı, silinmemiş;
 * - fatura profili (IBAN, unvan, vergi dairesi, VKN/TCKN, adres) tam;
 * - etkinlik yayında, silinmemiş, harici değil, bitmemiş;
 * - bilet türü aktif, satışa açık (davetiye değil), ücretli, satış penceresi
 *   açık ve gerçek kalan kapasite yeterli.
 *
 * Tekli ve sepet ödemesi AYNI fonksiyonu (`assertPaidCheckoutReady`) çağırır.
 * Ödeme callback'i bu kontrolden geçmez: sağlayıcıda başlamış/tahsil edilmiş
 * ödemeyi reddetmek parası alınmış ama biletsiz müşteri yaratır.
 * Ücretsiz etkinlikler hiç kontrol edilmez.
 */

export const PAID_CHECKOUT_NOT_READY_MESSAGE =
  'Bu etkinlik için online bilet satışı şu anda yapılamıyor. Lütfen daha sonra tekrar deneyin.';

/** Müşteriye yalnız genel mesaj gösterilir; `reasons` iç kayıt içindir. */
export class PaidCheckoutNotReadyError extends Error {
  readonly reasons: string[];
  constructor(reasons: string[]) {
    super(PAID_CHECKOUT_NOT_READY_MESSAGE);
    this.name = 'PaidCheckoutNotReadyError';
    this.reasons = reasons;
  }
}

export type PaidCheckoutLine = {
  ticketTypeId: string;
  quantity: number;
  seatUnitIds?: string[];
};

export type PaidCheckoutEventInput = {
  eventId: string;
  lines: PaidCheckoutLine[];
};

type BillingSnapshot = {
  iban: string;
  companyLegalName: string;
  taxOffice: string;
  taxNumber: string;
  invoiceAddress: string;
};

export type PaidCheckoutTicketSnapshot = {
  id: string;
  eventId: string;
  name: string;
  type: string;
  status: string;
  deletedAt: Date | null;
  invitationOnly: boolean;
  price: number;
  capacity: number;
  quantity: number;
  sold: number;
  seatsPerUnit: number;
  saleStartDate: Date | null;
  saleEndDate: Date | null;
};

export type PaidCheckoutEventSnapshot = {
  id: string;
  status: string;
  deletedAt: Date | null;
  listingType: string;
  isFree: boolean;
  startDate: Date;
  endDate: Date | null;
  organizerId: string;
  organizer: {
    status: string;
    verified: boolean;
    deletedAt: Date | null;
    billingProfiles: BillingSnapshot[];
  } | null;
  ticketTypes: PaidCheckoutTicketSnapshot[];
};

/** Gerçek kalan kapasite: kapasite ve kontenjanın küçüğü eksi satılan. */
export function remainingTicketCapacity(t: Pick<PaidCheckoutTicketSnapshot, 'capacity' | 'quantity' | 'sold'>): number {
  const limit = t.quantity > 0 ? Math.min(t.capacity, t.quantity) : t.capacity;
  return Math.max(0, limit - t.sold);
}

/**
 * Saf değerlendirme: boş dizi = hazır. Dönen gerekçeler iç kayıt içindir,
 * müşteriye gösterilmez (organizatör verisi sızdırılmaz).
 */
export function evaluatePaidEventReadiness(
  event: PaidCheckoutEventSnapshot | null | undefined,
  lines: PaidCheckoutLine[],
  now: Date = new Date()
): string[] {
  if (!event) return ['etkinlik bulunamadı'];
  const reasons: string[] = [];

  const org = event.organizer;
  if (!org || org.deletedAt) {
    reasons.push('organizatör bulunamadı');
  } else {
    if (org.status === 'suspended') reasons.push('organizatör askıya alınmış');
    const readiness = evaluateOrganizerSalesReadiness({
      status: org.status,
      verified: org.verified,
      billingProfiles: org.billingProfiles
    });
    reasons.push(...readiness.missing);
  }

  if (event.deletedAt) reasons.push('etkinlik silinmiş');
  if (event.status !== 'published') reasons.push('etkinlik yayında değil');
  if (event.listingType !== 'internal') reasons.push('etkinlik harici listeleme');
  const end = event.endDate ?? event.startDate;
  if (end.getTime() < now.getTime()) reasons.push('etkinlik sona ermiş');

  if (lines.length === 0) reasons.push('satır yok');
  const requested = new Map<string, number>();
  for (const line of lines) {
    requested.set(line.ticketTypeId, (requested.get(line.ticketTypeId) ?? 0) + line.quantity);
  }

  for (const [ticketTypeId, qty] of requested) {
    const tt = event.ticketTypes.find((t) => t.id === ticketTypeId);
    if (!tt || tt.eventId !== event.id) {
      reasons.push(`bilet türü etkinliğe ait değil (${ticketTypeId})`);
      continue;
    }
    if (tt.deletedAt) reasons.push(`bilet türü silinmiş (${tt.id})`);
    if (tt.status !== 'active') reasons.push(`bilet türü aktif değil (${tt.id})`);
    if (isSalesClosedTicketType(tt)) reasons.push(`bilet türü satışa kapalı (${tt.id})`);
    if (!(tt.price > 0)) reasons.push(`bilet türü ücretli satışta değil (${tt.id})`);
    if (tt.saleStartDate && tt.saleStartDate.getTime() > now.getTime()) {
      reasons.push(`satış henüz başlamadı (${tt.id})`);
    }
    if (tt.saleEndDate && tt.saleEndDate.getTime() < now.getTime()) {
      reasons.push(`satış penceresi kapandı (${tt.id})`);
    }
    if (!Number.isInteger(qty) || qty < 1) reasons.push(`geçersiz adet (${tt.id})`);
    else if (qty > remainingTicketCapacity(tt)) reasons.push(`kapasite yetersiz (${tt.id})`);
  }

  return reasons;
}

const ticketSelect = {
  id: true,
  eventId: true,
  name: true,
  type: true,
  status: true,
  deletedAt: true,
  invitationOnly: true,
  price: true,
  capacity: true,
  quantity: true,
  sold: true,
  seatsPerUnit: true,
  saleStartDate: true,
  saleEndDate: true
} as const;

/** Taze DB okuması (önbellek yok); yalnız okur, yazmaz. */
export async function loadPaidCheckoutSnapshots(
  items: PaidCheckoutEventInput[]
): Promise<Map<string, PaidCheckoutEventSnapshot>> {
  const eventIds = [...new Set(items.map((i) => i.eventId))];
  const ticketTypeIds = [...new Set(items.flatMap((i) => i.lines.map((l) => l.ticketTypeId)))];
  const rows = await prisma.event.findMany({
    where: { id: { in: eventIds } },
    select: {
      id: true,
      status: true,
      deletedAt: true,
      listingType: true,
      isFree: true,
      startDate: true,
      endDate: true,
      organizerId: true,
      organizer: {
        select: {
          status: true,
          verified: true,
          deletedAt: true,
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
      },
      ticketTypes: { where: { id: { in: ticketTypeIds } }, select: ticketSelect }
    }
  });
  return new Map(rows.map((r) => [r.id, r as PaidCheckoutEventSnapshot]));
}

/**
 * Ücretli ödeme başlangıç kuralı — tekli ve sepet ödemesi aynı fonksiyonu
 * kullanır. Herhangi bir sipariş, koltuk tutma veya fatura yazımından önce çağrılır.
 */
export async function assertPaidCheckoutReady(items: PaidCheckoutEventInput[]): Promise<void> {
  const snapshots = await loadPaidCheckoutSnapshots(items);
  const now = new Date();
  const rejected: Array<{ eventId: string; reasons: string[] }> = [];
  for (const item of items) {
    const reasons = evaluatePaidEventReadiness(snapshots.get(item.eventId), item.lines, now);
    if (reasons.length > 0) rejected.push({ eventId: item.eventId, reasons });
  }
  if (rejected.length > 0) {
    // Gerekçeler organizatör durumunu anlatır, sır/IBAN içermez; yalnız sunucu kaydı.
    console.warn('[paid-checkout] hazırlık reddi', JSON.stringify(rejected));
    throw new PaidCheckoutNotReadyError(rejected.flatMap((r) => r.reasons));
  }
}
