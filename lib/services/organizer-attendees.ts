import type { Prisma } from '@prisma/client';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { excludeNonSaleProviders } from '@/lib/tickets/print/constants';
import type { OrganizerTicketsFilter } from '@/lib/services/organizer-ticket-filters';
import type { SalesCategoryFilter } from '@/lib/services/ticket-type-category';

/**
 * Organizatör katılımcı listesi — sunucu tarafı sayfalama.
 *
 * Güvenlik: her sorgu `event.organizerId` ile sınırlıdır; e-posta, telefon,
 * TC kimlik, doğrulama token'ı / nonce gibi alanlar SEÇİLMEZ.
 */

export const ATTENDEE_PAGE_SIZE = 25;

export const ATTENDEE_STATUS_FILTERS = [
  'all',
  'valid',
  'used',
  'not_entered',
  'cancelled',
  'refunded'
] as const;
export type AttendeeStatusFilter = (typeof ATTENDEE_STATUS_FILTERS)[number];

export const ATTENDEE_SORTS = ['created_desc', 'created_asc', 'name_asc', 'checkin_desc'] as const;
export type AttendeeSort = (typeof ATTENDEE_SORTS)[number];

export type AttendeeQuery = {
  status: AttendeeStatusFilter;
  sort: AttendeeSort;
  q: string;
  page: number;
};

export const ATTENDEE_STATUS_LABELS: Record<AttendeeStatusFilter, string> = {
  all: 'Tümü',
  valid: 'Geçerli',
  used: 'Kullanılmış',
  not_entered: 'Giriş yapmamış',
  cancelled: 'İptal edilmiş',
  refunded: 'İade edilmiş'
};

export const ATTENDEE_SORT_LABELS: Record<AttendeeSort, string> = {
  created_desc: 'En yeni satın alma',
  created_asc: 'En eski satın alma',
  name_asc: 'Ada göre (A–Z)',
  checkin_desc: 'Son giriş'
};

function pick<T extends string>(raw: string | undefined, allowed: readonly T[], fallback: T): T {
  return raw && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
}

export function parseAttendeeQuery(params: {
  durum?: string;
  sirala?: string;
  q?: string;
  sayfa?: string;
}): AttendeeQuery {
  const page = Number.parseInt(params.sayfa ?? '1', 10);
  return {
    status: pick(params.durum, ATTENDEE_STATUS_FILTERS, 'all'),
    sort: pick(params.sirala, ATTENDEE_SORTS, 'created_desc'),
    // Arama terimi kısa tutulur; kontrol karakterleri atılır
    q: (params.q ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80),
    page: Number.isFinite(page) && page > 0 ? Math.min(page, 10_000) : 1
  };
}

const LOCA_TOKENS = ['loca', 'loge', 'löge', 'loğe', 'lodge', 'loja', 'skybox'];

function locaNameWhere(): Prisma.TicketTypeWhereInput {
  return {
    OR: LOCA_TOKENS.map((t) => ({ name: { contains: t, mode: 'insensitive' as const } }))
  };
}

export function buildAttendeeWhere(input: {
  organizerId: string;
  eventId?: string;
  filter?: OrganizerTicketsFilter | SalesCategoryFilter;
  query: Pick<AttendeeQuery, 'status' | 'q'>;
}): Prisma.PurchasedTicketWhereInput {
  const { organizerId, eventId, filter = { kind: 'all' }, query } = input;
  if (!organizerId) throw new Error('organizerId zorunlu');

  const and: Prisma.PurchasedTicketWhereInput[] = [];

  if (typeof filter === 'string') {
    if (filter !== 'all') {
      and.push({ order: { paymentProvider: excludeNonSaleProviders() } });
      and.push(
        filter === 'loca'
          ? { ticketType: locaNameWhere() }
          : { NOT: { ticketType: locaNameWhere() } }
      );
    }
  } else if (filter.kind === 'invitation') {
    and.push({ order: { paymentProvider: 'invitation' } });
  } else if (filter.kind === 'ticketTypes') {
    and.push({ ticketTypeId: { in: filter.ticketTypeIds } });
  }

  switch (query.status) {
    case 'valid':
      and.push({ status: 'VALID' });
      break;
    case 'used':
      and.push({ status: 'USED' });
      break;
    case 'not_entered':
      and.push({ status: 'VALID', scannedAt: null, entryCount: 0 });
      break;
    case 'cancelled':
      and.push({ status: 'CANCELLED' });
      break;
    case 'refunded':
      and.push({ status: 'REFUNDED' });
      break;
  }

  if (query.q) {
    and.push({
      OR: [
        { attendeeName: { contains: query.q, mode: 'insensitive' } },
        { ticketCode: { contains: query.q, mode: 'insensitive' } },
        { user: { displayName: { contains: query.q, mode: 'insensitive' } } },
        { ticketType: { name: { contains: query.q, mode: 'insensitive' } } }
      ]
    });
  }

  return {
    deletedAt: null,
    // Organizatör kapsamı — her zaman en dışta, filtrelerle gevşetilemez
    event: { organizerId, ...(eventId ? { id: eventId } : {}) },
    ...(and.length ? { AND: and } : {})
  };
}

export function attendeeOrderBy(sort: AttendeeSort): Prisma.PurchasedTicketOrderByWithRelationInput[] {
  switch (sort) {
    case 'created_asc':
      return [{ createdAt: 'asc' }, { id: 'asc' }];
    case 'name_asc':
      return [{ attendeeName: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }, { id: 'asc' }];
    case 'checkin_desc':
      return [{ scannedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }, { id: 'asc' }];
    default:
      return [{ createdAt: 'desc' }, { id: 'asc' }];
  }
}

export type AttendeeRow = {
  id: string;
  ticketCode: string;
  name: string;
  ticketTypeName: string;
  seatUnitId: string | null;
  attendeeNameRaw: string | null;
  isInvitation: boolean;
  /** Matbaa (baskı) bileti — e-posta alıcısı yoktur */
  isPrint: boolean;
  orderRef: string;
  status: 'VALID' | 'USED' | 'CANCELLED' | 'REFUNDED';
  entryCount: number;
  purchasedAt: Date;
  checkedInAt: Date | null;
  event: { id: string; title: string };
};

export function formatOrderRef(orderId: string): string {
  return `#${orderId.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

export async function getOrganizerAttendeesPage(input: {
  organizerId: string;
  eventId?: string;
  filter?: OrganizerTicketsFilter | SalesCategoryFilter;
  query: AttendeeQuery;
}): Promise<{
  rows: AttendeeRow[];
  total: number;
  page: number;
  pageCount: number;
  pageSize: number;
}> {
  await ensureDbConnection();
  const where = buildAttendeeWhere(input);
  const total = await prisma.purchasedTicket.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / ATTENDEE_PAGE_SIZE));
  const page = Math.min(input.query.page, pageCount);

  const tickets = await prisma.purchasedTicket.findMany({
    where,
    orderBy: attendeeOrderBy(input.query.sort),
    skip: (page - 1) * ATTENDEE_PAGE_SIZE,
    take: ATTENDEE_PAGE_SIZE,
    select: {
      id: true,
      ticketCode: true,
      attendeeName: true,
      seatUnitId: true,
      status: true,
      entryCount: true,
      scannedAt: true,
      createdAt: true,
      event: { select: { id: true, title: true } },
      ticketType: { select: { name: true } },
      user: { select: { displayName: true } },
      order: { select: { id: true, paymentProvider: true } }
    }
  });

  return {
    rows: tickets.map((t) => ({
      id: t.id,
      ticketCode: t.ticketCode,
      name: t.attendeeName?.split(' · ')[0]?.trim() || t.user.displayName || '—',
      ticketTypeName: t.ticketType.name,
      seatUnitId: t.seatUnitId,
      attendeeNameRaw: t.attendeeName,
      isInvitation: t.order.paymentProvider === 'invitation',
      isPrint: t.order.paymentProvider === 'print',
      orderRef: formatOrderRef(t.order.id),
      status: t.status,
      entryCount: t.entryCount,
      purchasedAt: t.createdAt,
      checkedInAt: t.scannedAt,
      event: t.event
    })),
    total,
    page,
    pageCount,
    pageSize: ATTENDEE_PAGE_SIZE
  };
}
