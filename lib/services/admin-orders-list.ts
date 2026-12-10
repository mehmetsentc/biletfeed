import type { Prisma } from '@prisma/client';
import { prisma, ensureDbConnection, isDatabaseConfigured } from '@/lib/db/prisma';
import { pageWindow } from '@/lib/admin/list-params';

/**
 * Admin sipariş merkezi için salt okunur, sunucu taraflı sayfalanmış liste.
 * Sipariş durumu, ödeme veya hesaplama mantığına dokunmaz; yalnız okur.
 */
export const ORDER_STATUS_VALUES = ['pending', 'paid', 'cancelled', 'refunded'] as const;
export const ORDER_KIND_VALUES = ['ucretli', 'ucretsiz', 'davetiye'] as const;
export const ORDER_SORT_VALUES = ['yeni', 'eski', 'tutar'] as const;
export const ORDER_TAB_VALUES = ['tumu', 'odemeler'] as const;

export type OrderListFilters = {
  tab: (typeof ORDER_TAB_VALUES)[number];
  q?: string;
  status?: (typeof ORDER_STATUS_VALUES)[number];
  kind?: (typeof ORDER_KIND_VALUES)[number];
  eventId?: string;
  sort?: (typeof ORDER_SORT_VALUES)[number];
  from?: string;
  to?: string;
  page: number;
};

function dayStart(v?: string): Date | undefined {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
  const d = new Date(`${v}T00:00:00+03:00`);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export function buildOrderWhere(f: OrderListFilters): Prisma.OrderWhereInput {
  const and: Prisma.OrderWhereInput[] = [{ deletedAt: null }];
  // "Ödeme işlemleri": sağlayıcıya giden ücretli siparişler (ödenmiş veya iade)
  if (f.tab === 'odemeler') and.push({ total: { gt: 0 }, status: { in: ['paid', 'refunded'] } });
  if (f.status) and.push({ status: f.status });
  if (f.kind === 'ucretli') and.push({ total: { gt: 0 } });
  if (f.kind === 'ucretsiz') and.push({ total: 0, purchasedTickets: { none: { invitation: { isNot: null } } } });
  if (f.kind === 'davetiye') and.push({ purchasedTickets: { some: { invitation: { isNot: null } } } });
  if (f.eventId && /^[0-9a-f-]{36}$/i.test(f.eventId)) and.push({ eventId: f.eventId });
  const from = dayStart(f.from);
  const toStart = dayStart(f.to);
  if (from) and.push({ createdAt: { gte: from } });
  if (toStart) and.push({ createdAt: { lt: new Date(toStart.getTime() + 86_400_000) } });
  if (f.q) {
    // Arama: tam sipariş no, etkinlik veya organizatör adı. Müşteri e-postası
    // ile arama yapılmaz (hesap varlığını ele verir).
    and.push({
      OR: [
        ...(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(f.q) ? [{ id: f.q.toLowerCase() }] : []),
        { event: { title: { contains: f.q, mode: 'insensitive' } } },
        { organizer: { name: { contains: f.q, mode: 'insensitive' } } }
      ]
    });
  }
  return { AND: and };
}

const ORDER_BY: Record<(typeof ORDER_SORT_VALUES)[number], Prisma.OrderOrderByWithRelationInput> = {
  yeni: { createdAt: 'desc' },
  eski: { createdAt: 'asc' },
  tutar: { total: 'desc' }
};

export async function listAdminOrders(f: OrderListFilters) {
  if (!isDatabaseConfigured()) return { ok: false as const };
  try {
    await ensureDbConnection();
    const where = buildOrderWhere(f);
    const [rows, total, events] = await Promise.all([
      prisma.order.findMany({
        where,
        orderBy: ORDER_BY[f.sort ?? 'yeni'],
        ...pageWindow(f.page),
        select: {
          id: true,
          status: true,
          total: true,
          paymentProvider: true,
          createdAt: true,
          paidAt: true,
          event: { select: { id: true, title: true } },
          organizer: { select: { name: true } },
          user: { select: { displayName: true, email: true } },
          items: { select: { quantity: true, ticketType: { select: { name: true } } } },
          purchasedTickets: { select: { seatUnitId: true, invitation: { select: { id: true } } } }
        }
      }),
      prisma.order.count({ where }),
      prisma.event.findMany({
        where: { deletedAt: null, orders: { some: { deletedAt: null } } },
        select: { id: true, title: true },
        orderBy: { startDate: 'desc' },
        take: 200
      })
    ]);
    return { ok: true as const, rows, total, events };
  } catch (error) {
    console.error('[admin] listAdminOrders failed:', error);
    return { ok: false as const };
  }
}

/** Gerçek özet: durum başına sipariş sayısı (filtreden bağımsız). */
export async function getAdminOrderStatusCounts() {
  if (!isDatabaseConfigured()) return null;
  try {
    await ensureDbConnection();
    const grouped = await prisma.order.groupBy({
      by: ['status'],
      where: { deletedAt: null },
      _count: { _all: true }
    });
    const out: Record<string, number> = {};
    for (const g of grouped) out[g.status] = g._count._all;
    return out;
  } catch (error) {
    console.error('[admin] getAdminOrderStatusCounts failed:', error);
    return null;
  }
}
