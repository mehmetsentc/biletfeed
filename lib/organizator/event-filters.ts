import type { EventStatus } from '@prisma/client';

/**
 * Organizer Studio — "Etkinliklerim" durum filtreleri.
 * Backend değerleriyle eşleşir: draft, pending, published, cancelled, completed
 * + tarih (geçmiş) + kapasite (tükendi). "Ertelendi" ve "satışa kapalı"
 * için şemada alan olmadığından filtre yoktur.
 */
export const ORGANIZER_EVENT_FILTERS = [
  { id: 'tumu', label: 'Tümü' },
  { id: 'yayinda', label: 'Yayında' },
  { id: 'onay', label: 'Onay bekliyor' },
  { id: 'taslak', label: 'Taslak' },
  { id: 'tukendi', label: 'Tükendi' },
  { id: 'gecmis', label: 'Geçmiş' },
  { id: 'iptal', label: 'İptal' }
] as const;

export type OrganizerEventFilterId = (typeof ORGANIZER_EVENT_FILTERS)[number]['id'];

export type FilterableEvent = {
  status: EventStatus;
  endDate: string;
  ticketSold: number;
  ticketCapacity: number;
};

export function parseOrganizerEventFilter(value: string | null | undefined): OrganizerEventFilterId {
  return ORGANIZER_EVENT_FILTERS.some((f) => f.id === value)
    ? (value as OrganizerEventFilterId)
    : 'tumu';
}

export function matchesOrganizerEventFilter(
  event: FilterableEvent,
  filter: OrganizerEventFilterId,
  now: Date = new Date()
): boolean {
  const ended = new Date(event.endDate).getTime() < now.getTime();
  switch (filter) {
    case 'tumu':
      return true;
    case 'yayinda':
      return event.status === 'published' && !ended;
    case 'onay':
      return event.status === 'pending';
    case 'taslak':
      return event.status === 'draft';
    case 'tukendi':
      return (
        event.status === 'published' &&
        !ended &&
        event.ticketCapacity > 0 &&
        event.ticketSold >= event.ticketCapacity
      );
    case 'gecmis':
      return event.status !== 'cancelled' && event.status !== 'draft' && (ended || event.status === 'completed');
    case 'iptal':
      return event.status === 'cancelled';
  }
}

export function countOrganizerEventFilters(
  events: FilterableEvent[],
  now: Date = new Date()
): Record<OrganizerEventFilterId, number> {
  const out = Object.fromEntries(ORGANIZER_EVENT_FILTERS.map((f) => [f.id, 0])) as Record<
    OrganizerEventFilterId,
    number
  >;
  for (const e of events) {
    for (const f of ORGANIZER_EVENT_FILTERS) {
      if (matchesOrganizerEventFilter(e, f.id, now)) out[f.id] += 1;
    }
  }
  return out;
}
