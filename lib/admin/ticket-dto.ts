import { maskDisplayName, maskEmail } from '@/lib/admin/pii';

/**
 * Admin bilet aramasının istemciye giden biçimi. Ham kayıt istemciye
 * gönderilmez: QR doğrulama anahtarı (validationToken) ve iç alanlar düşer.
 * Tam e-posta yalnız süper admin görür; diğerleri maskeli görür.
 */
export type AdminTicketDto = {
  id: string;
  ticketCode: string;
  status: string;
  entryCount: number;
  holderName: string;
  holderEmail: string;
  eventTitle: string;
  ticketTypeName: string;
};

type RawTicket = {
  id: string;
  ticketCode: string;
  status: string;
  entryCount: number;
  attendeeName: string | null;
  attendeeEmail: string | null;
  event: { title: string } | null;
  ticketType: { name: string } | null;
  user: { displayName: string | null; email: string | null } | null;
};

export function toAdminTicketDto(t: RawTicket, opts: { fullPii: boolean }): AdminTicketDto {
  const email = t.attendeeEmail || t.user?.email || '';
  const name = t.attendeeName || t.user?.displayName || '';
  return {
    id: t.id,
    ticketCode: t.ticketCode,
    status: t.status,
    entryCount: t.entryCount,
    holderName: opts.fullPii ? name || '—' : maskDisplayName(name, email),
    holderEmail: opts.fullPii ? email || '—' : maskEmail(email),
    eventTitle: t.event?.title ?? '—',
    ticketTypeName: t.ticketType?.name ?? '—'
  };
}

/**
 * Arama kapsamı: e-posta ve QR anahtarıyla arama hesap/bilet varlığını ele
 * verebileceği için yalnız hassas yetkide (süper admin veya tickets.manage).
 */
export function ticketSearchScope(opts: { sensitive: boolean }) {
  return opts.sensitive ? ('full' as const) : ('basic' as const);
}
