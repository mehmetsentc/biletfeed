/**
 * Kullanıcının kendi sipariş geçmişi — yalnız okuma.
 *
 * Güvenlik: sorgu oturumdaki Firebase UID'ye bağlı kullanıcıyla sınırlıdır;
 * DTO ödeme sağlayıcı referansı, ödeme oturumu, katılımcı TC kimlik/telefon,
 * komisyon gibi alanları HİÇ taşımaz. Durum etiketleri sipariş satırındaki
 * kayıtlı durumu anlatır; ödeme/iade mantığı burada değerlendirilmez.
 */
import { prisma, ensureDbConnection } from '@/lib/db/prisma';

export const ORDER_HISTORY_PAGE_SIZE = 20;

export type OrderHistoryStatusKey = 'paid' | 'pending' | 'expired' | 'cancelled' | 'refunded';

export type OrderHistoryItem = {
  name: string;
  quantity: number;
  unitPrice: number;
};

export type OrderHistoryRow = {
  id: string;
  shortId: string;
  createdAt: Date;
  paidAt: Date | null;
  status: OrderHistoryStatusKey;
  total: number;
  discount: number;
  ticketCount: number;
  items: OrderHistoryItem[];
  event: {
    title: string;
    slug: string;
    coverImage: string | null;
    startDate: Date;
    city: string | null;
  };
};

type RawOrder = {
  id: string;
  status: 'pending' | 'paid' | 'cancelled' | 'refunded';
  total: number;
  discount: number;
  createdAt: Date;
  paidAt: Date | null;
  expiresAt: Date | null;
  items: { quantity: number; unitPrice: number; ticketType: { name: string } | null }[];
  purchasedTickets: { id: string }[];
  event: { title: string; slug: string; coverImage: string | null; startDate: Date; city: { name: string } | null } | null;
};

export function orderHistoryStatus(
  order: Pick<RawOrder, 'status' | 'expiresAt'>,
  now: Date = new Date()
): OrderHistoryStatusKey {
  if (order.status === 'pending' && order.expiresAt && order.expiresAt.getTime() < now.getTime()) {
    return 'expired';
  }
  return order.status;
}

export function toOrderHistoryRow(order: RawOrder, now: Date = new Date()): OrderHistoryRow {
  return {
    id: order.id,
    shortId: order.id.slice(0, 8).toUpperCase(),
    createdAt: order.createdAt,
    paidAt: order.paidAt,
    status: orderHistoryStatus(order, now),
    total: order.total,
    discount: order.discount,
    ticketCount: order.purchasedTickets.length,
    items: order.items.map((i) => ({
      name: i.ticketType?.name ?? 'Bilet',
      quantity: i.quantity,
      unitPrice: i.unitPrice
    })),
    event: {
      title: order.event?.title ?? 'Etkinlik',
      slug: order.event?.slug ?? '',
      coverImage: order.event?.coverImage ?? null,
      startDate: order.event?.startDate ?? order.createdAt,
      city: order.event?.city?.name ?? null
    }
  };
}

export async function listOrderHistory(
  firebaseUid: string,
  page = 1
): Promise<{ rows: OrderHistoryRow[]; total: number } | null> {
  await ensureDbConnection();
  const user = await prisma.user.findFirst({
    where: { firebaseUid, deletedAt: null },
    select: { id: true }
  });
  if (!user) return null;

  const where = { userId: user.id, deletedAt: null };
  const [orders, total] = await Promise.all([
    prisma.order.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (Math.max(1, page) - 1) * ORDER_HISTORY_PAGE_SIZE,
      take: ORDER_HISTORY_PAGE_SIZE,
      select: {
        id: true,
        status: true,
        total: true,
        discount: true,
        createdAt: true,
        paidAt: true,
        expiresAt: true,
        items: { select: { quantity: true, unitPrice: true, ticketType: { select: { name: true } } } },
        purchasedTickets: { select: { id: true } },
        event: {
          select: { title: true, slug: true, coverImage: true, startDate: true, city: { select: { name: true } } }
        }
      }
    }),
    prisma.order.count({ where })
  ]);
  const now = new Date();
  return { rows: orders.map((o) => toOrderHistoryRow(o as RawOrder, now)), total };
}
