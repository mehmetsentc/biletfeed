import type { Prisma } from '@prisma/client';
import { prisma, ensureDbConnection, isDatabaseConfigured } from '@/lib/db/prisma';
import {
  firstParam,
  pageWindow,
  parseEnum,
  parsePage,
  parseQuery,
  type RawSearchParams
} from '@/lib/admin/list-params';

/**
 * Admin Etkinlik Yönetim Merkezi — sunucu taraflı filtre + sayfalama (yalnız okuma).
 * Filtre değerleri beyaz listeyle doğrulanır; serbest metin yalnız `contains`
 * (parametreli) aramada kullanılır.
 */

export const EVENT_STATUSES = ['draft', 'pending', 'published', 'cancelled', 'completed'] as const;
export const EVENT_SOURCES = ['internal', 'external'] as const;
export const EVENT_TIMES = ['upcoming', 'past'] as const;
export const EVENT_SALES = ['acik', 'kapali'] as const;

export const EVENT_STATUS_LABELS: Record<(typeof EVENT_STATUSES)[number], string> = {
  draft: 'Taslak',
  pending: 'Onay bekliyor',
  published: 'Yayında',
  cancelled: 'İptal',
  completed: 'Tamamlandı'
};

export interface EventCenterFilters {
  q?: string;
  durum?: (typeof EVENT_STATUSES)[number];
  kaynak?: (typeof EVENT_SOURCES)[number];
  zaman?: (typeof EVENT_TIMES)[number];
  satis?: (typeof EVENT_SALES)[number];
  sehir?: string;
  kategori?: string;
  organizator?: string;
  baslangic?: string;
  bitis?: string;
  page: number;
}

const SLUG = /^[a-z0-9-]{1,80}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function matchOr(v: string | undefined, re: RegExp) {
  return v && re.test(v) ? v : undefined;
}

export function parseEventCenterFilters(sp: RawSearchParams): EventCenterFilters {
  return {
    q: parseQuery(sp),
    durum: parseEnum(sp, 'durum', EVENT_STATUSES),
    kaynak: parseEnum(sp, 'kaynak', EVENT_SOURCES),
    zaman: parseEnum(sp, 'zaman', EVENT_TIMES),
    satis: parseEnum(sp, 'satis', EVENT_SALES),
    sehir: matchOr(firstParam(sp, 'sehir'), SLUG),
    kategori: matchOr(firstParam(sp, 'kategori'), SLUG),
    organizator: matchOr(firstParam(sp, 'organizator'), UUID),
    baslangic: matchOr(firstParam(sp, 'baslangic'), DAY),
    bitis: matchOr(firstParam(sp, 'bitis'), DAY),
    page: parsePage(sp)
  };
}

/** URL'ye geri yazılacak filtreler (sayfa hariç değil; buildListHref yönetir). */
export function eventCenterQuery(f: EventCenterFilters): Record<string, string | undefined> {
  return {
    q: f.q,
    durum: f.durum,
    kaynak: f.kaynak,
    zaman: f.zaman,
    satis: f.satis,
    sehir: f.sehir,
    kategori: f.kategori,
    organizator: f.organizator,
    baslangic: f.baslangic,
    bitis: f.bitis,
    sayfa: f.page > 1 ? String(f.page) : undefined
  };
}

export function hasEventCenterFilter(f: EventCenterFilters): boolean {
  const { page: _page, ...rest } = f;
  return Object.values(rest).some(Boolean);
}

/** İstanbul gün başlangıcı (UTC+3, yaz saati yok). */
function istanbulDay(day: string, endOfDay = false): Date {
  return new Date(`${day}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}+03:00`);
}

export function buildEventCenterWhere(f: EventCenterFilters, now = new Date()): Prisma.EventWhereInput {
  const and: Prisma.EventWhereInput[] = [{ deletedAt: null }];
  if (f.durum) and.push({ status: f.durum });
  if (f.kaynak) and.push({ listingType: f.kaynak });
  if (f.zaman === 'upcoming') and.push({ startDate: { gte: now } });
  if (f.zaman === 'past') and.push({ startDate: { lt: now } });
  if (f.sehir) and.push({ city: { slug: f.sehir } });
  if (f.kategori) and.push({ category: { slug: f.kategori } });
  if (f.organizator) and.push({ organizerId: f.organizator });
  if (f.baslangic) and.push({ startDate: { gte: istanbulDay(f.baslangic) } });
  if (f.bitis) and.push({ startDate: { lte: istanbulDay(f.bitis, true) } });
  if (f.satis === 'acik') {
    and.push({
      listingType: 'internal',
      status: 'published',
      startDate: { gte: now },
      ticketTypes: { some: { status: 'active' } }
    });
  }
  if (f.satis === 'kapali') {
    and.push({
      OR: [
        { listingType: 'external' },
        { status: { not: 'published' } },
        { startDate: { lt: now } },
        { ticketTypes: { none: { status: 'active' } } }
      ]
    });
  }
  if (f.q) {
    and.push({
      OR: [
        { title: { contains: f.q, mode: 'insensitive' } },
        { slug: { contains: f.q.toLowerCase() } },
        { organizer: { name: { contains: f.q, mode: 'insensitive' } } }
      ]
    });
  }
  return { AND: and };
}

export type EventCenterRow = Awaited<ReturnType<typeof fetchRows>>[number];

function fetchRows(where: Prisma.EventWhereInput, page: number) {
  return prisma.event.findMany({
    where,
    orderBy: [{ startDate: 'desc' }, { id: 'asc' }],
    ...pageWindow(page),
    select: {
      id: true,
      slug: true,
      title: true,
      status: true,
      startDate: true,
      listingType: true,
      externalPlatform: true,
      coverImage: true,
      approvedAt: true,
      city: { select: { name: true } },
      category: { select: { name: true } },
      organizer: { select: { id: true, name: true } },
      _count: { select: { ticketTypes: { where: { status: 'active' } } } }
    }
  });
}

export async function listEventCenter(f: EventCenterFilters) {
  if (!isDatabaseConfigured()) return { ok: false as const };
  try {
    await ensureDbConnection();
    const where = buildEventCenterWhere(f);
    const [total, rows, cities, categories, organizers] = await Promise.all([
      prisma.event.count({ where }),
      fetchRows(where, f.page),
      prisma.city.findMany({ where: { deletedAt: null }, orderBy: { name: 'asc' }, select: { slug: true, name: true } }),
      prisma.category.findMany({ where: { deletedAt: null }, orderBy: { name: 'asc' }, select: { slug: true, name: true } }),
      prisma.organizer.findMany({
        where: { deletedAt: null, status: 'approved' },
        orderBy: { name: 'asc' },
        take: 300,
        select: { id: true, name: true }
      })
    ]);
    return { ok: true as const, total, rows, cities, categories, organizers };
  } catch (error) {
    console.error('[admin-event-center] liste okunamadı', error instanceof Error ? error.message : 'unknown');
    return { ok: false as const };
  }
}
