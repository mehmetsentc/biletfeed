import type { ExternalPlatform, Prisma } from '@prisma/client';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { syncCityAndCategoryEventCounts } from '@/lib/services/event-counts';

export type PurgeScrapedEventsResult = {
  /** Kalıcı silinen (hiç sipariş/bilet/kapı kaydı olmayan) etkinlikler */
  deleted: number;
  /** Siparişi/bileti/kapı kaydı olduğu için silinmeyip arşivlenen etkinlikler */
  archived: number;
  breakdown: Record<string, number>;
  feedPostsUnlinked: number;
  /** Geriye uyumluluk: artık hiçbir sipariş silinmez (her zaman 0) */
  ordersRemoved: 0;
  /** Arşivlenen etkinliklere bağlı, KORUNAN sipariş sayısı */
  ordersProtected: number;
};

/**
 * Veri güvenliği kuralı (2026-12-08, kullanıcı kararı): hiçbir temizlik işlemi
 * sipariş, ödeme/transaction, tahsilat, iade, satın alınmış bilet, QR/kapı
 * doğrulama geçmişi, fatura veya finansal denetim kaydını silemez.
 * Bu tür kayıtları olan etkinlik arşivlenir (deletedAt = soft-delete; durum ve
 * ilişkili kayıtlar değişmez). Yalnızca hiç böyle kaydı olmayan etkinlik silinir.
 */
export function partitionEventsForPurge(
  ids: string[],
  protectedIds: Iterable<string>
): { deletable: string[]; archive: string[] } {
  const prot = new Set(protectedIds);
  return {
    deletable: ids.filter((id) => !prot.has(id)),
    archive: ids.filter((id) => prot.has(id))
  };
}

/** Sipariş, satın alınmış bilet, kapı kaydı veya sipariş kalemi olan etkinlikler */
async function findProtectedEventIds(ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const [orders, tickets, checkIns, ticketTypesWithItems] = await Promise.all([
    prisma.order.groupBy({ by: ['eventId'], where: { eventId: { in: ids } } }),
    prisma.purchasedTicket.groupBy({ by: ['eventId'], where: { eventId: { in: ids } } }),
    prisma.ticketCheckIn.groupBy({ by: ['eventId'], where: { eventId: { in: ids } } }),
    prisma.ticketType.findMany({
      where: { eventId: { in: ids }, orderItems: { some: {} } },
      select: { eventId: true }
    })
  ]);
  return new Set([
    ...orders.map((r) => r.eventId),
    ...tickets.map((r) => r.eventId),
    ...checkIns.map((r) => r.eventId),
    ...ticketTypesWithItems.map((r) => r.eventId)
  ]);
}

/**
 * Yalnızca sipariş/bilet/kapı kaydı OLMAYAN etkinlikleri siler. Sipariş, bilet,
 * transaction, fatura, ödeme, gelir ve audit tablolarına hiçbir silme yapılmaz;
 * gözden kaçan bir bağ varsa FK (RESTRICT) silmeyi tümüyle geri aldırır.
 */
async function deleteCleanEvents(tx: Prisma.TransactionClient, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await tx.feedPost.updateMany({ where: { eventId: { in: ids } }, data: { eventId: null } });
  await tx.review.deleteMany({ where: { eventId: { in: ids } } });
  await tx.favorite.deleteMany({ where: { eventId: { in: ids } } });
  await tx.coupon.deleteMany({ where: { eventId: { in: ids } } });
  await tx.event.deleteMany({ where: { id: { in: ids } } });
}

/**
 * Harici (scraper) etkinlikleri temizler; internal etkinliklere dokunmaz.
 * Siparişi/bileti/kapı kaydı olan etkinlik silinmez, arşivlenir.
 */
export async function purgeScrapedEvents(
  where: Prisma.EventWhereInput = {}
): Promise<PurgeScrapedEventsResult> {
  await ensureDbConnection();

  const events = await prisma.event.findMany({
    where: { ...where, listingType: 'external' },
    select: { id: true, externalPlatform: true }
  });

  if (events.length === 0) {
    return { deleted: 0, archived: 0, breakdown: {}, feedPostsUnlinked: 0, ordersRemoved: 0, ordersProtected: 0 };
  }

  const ids = events.map((event) => event.id);
  const breakdown = events.reduce<Record<string, number>>((acc, event) => {
    const key = event.externalPlatform ?? 'unknown';
    acc[key] = (acc[key] ?? 0) + 1;
    return acc;
  }, {});

  const { deletable, archive } = partitionEventsForPurge(ids, await findProtectedEventIds(ids));

  const [feedPostsUnlinked, ordersProtected] = await Promise.all([
    prisma.feedPost.count({ where: { eventId: { in: deletable } } }),
    prisma.order.count({ where: { eventId: { in: archive } } })
  ]);

  await prisma.$transaction(async (tx) => {
    if (archive.length > 0) {
      await tx.event.updateMany({
        where: { id: { in: archive }, deletedAt: null },
        data: { deletedAt: new Date() }
      });
    }
    await deleteCleanEvents(tx, deletable);
  });

  await syncCityAndCategoryEventCounts();

  return {
    deleted: deletable.length,
    archived: archive.length,
    breakdown,
    feedPostsUnlinked,
    ordersRemoved: 0,
    ordersProtected
  };
}

export type ScrapedEventsSummary = {
  external: number;
  internal: number;
  publishedInternal: number;
  breakdown: Record<string, number>;
};

export async function getScrapedEventsSummary(): Promise<ScrapedEventsSummary> {
  await ensureDbConnection();

  const [external, internal, publishedInternal, platformCounts] = await Promise.all([
    prisma.event.count({ where: { listingType: 'external' } }),
    prisma.event.count({ where: { listingType: 'internal', deletedAt: null } }),
    prisma.event.count({
      where: { listingType: 'internal', status: 'published', deletedAt: null }
    }),
    prisma.event.groupBy({
      by: ['externalPlatform'],
      where: { listingType: 'external' },
      _count: { id: true }
    })
  ]);

  const breakdown = Object.fromEntries(
    platformCounts.map((row) => [
      (row.externalPlatform as ExternalPlatform | null) ?? 'unknown',
      row._count.id
    ])
  );

  return { external, internal, publishedInternal, breakdown };
}
