/**
 * Kişisel hesap merkezi verisi — yalnız oturum sahibinin kayıtları; her
 * bölüm bağımsız yüklenir, biri hata verirse diğerleri gösterilir (hata,
 * "0" gibi sahte bir değere dönüştürülmez: null döner).
 */
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { getPurchasedTicketsByUser } from '@/lib/services/tickets';
import { getFavoriteEventsByFirebaseUid } from '@/lib/services/favorites';
import { getFollowedOrganizersByFirebaseUid } from '@/lib/services/follows';
import { getTicketTransferView } from '@/lib/account/ticket-transfer-view.server';
import { listOrderHistory, type OrderHistoryRow } from '@/lib/account/order-history';
import { countTicketsByTab, nextUpcomingTicket } from '@/lib/account/ticket-tabs';
import type { MockPurchasedTicket } from '@/lib/data/mock-user';

export type AccountOverview = {
  profile: { displayName: string; email: string; photoURL: string | null } | null;
  nextTicket: Omit<MockPurchasedTicket, 'validationToken' | 'qrData'> | null;
  activeTicketCount: number | null;
  favoriteCount: number | null;
  followedCount: number | null;
  unreadCount: number | null;
  recentOrders: OrderHistoryRow[] | null;
};

const safe = <T,>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

export async function getAccountOverview(firebaseUid: string, email?: string | null): Promise<AccountOverview> {
  await ensureDbConnection();
  const user = await safe(
    prisma.user.findFirst({
      where: { firebaseUid, deletedAt: null },
      select: { id: true, displayName: true, email: true, photoURL: true }
    })
  );

  const [tickets, transfers, favorites, followed, unread, orders] = await Promise.all([
    safe(getPurchasedTicketsByUser(firebaseUid, email)),
    safe(getTicketTransferView(firebaseUid)),
    safe(getFavoriteEventsByFirebaseUid(firebaseUid)),
    safe(getFollowedOrganizersByFirebaseUid(firebaseUid)),
    user ? safe(prisma.notification.count({ where: { userId: user.id, deletedAt: null, read: false } })) : Promise.resolve(null),
    safe(listOrderHistory(firebaseUid, 1))
  ]);

  const pending = new Set(transfers?.pendingOutgoingIds ?? []);
  const next = tickets ? nextUpcomingTicket(tickets, pending) : null;
  let nextTicket: AccountOverview['nextTicket'] = null;
  if (next) {
    const { validationToken: _t, qrData: _q, ...rest } = next;
    nextTicket = rest;
  }

  return {
    profile: user ? { displayName: user.displayName, email: user.email, photoURL: user.photoURL ?? null } : null,
    nextTicket,
    activeTicketCount: tickets ? countTicketsByTab(tickets, pending).active : null,
    favoriteCount: favorites ? favorites.length : null,
    followedCount: followed ? followed.length : null,
    unreadCount: unread,
    recentOrders: orders ? orders.rows.slice(0, 3) : null
  };
}
