/**
 * Biletlerim için aktarım görünümü — mevcut `getTransferredTicketsForUser`
 * sonucunu yönüne göre ayırır. Aktarım iş kuralları burada değişmez.
 *
 * - Giden + bekleyen: bilet hâlâ göndericide (kabul edilmedi).
 * - Giden + tamamlanan: bilet artık alıcıda; yalnız geçmiş bilgisi gösterilir.
 * - Gelen + tamamlanan: bilet artık kullanıcının; normal bilet gibi listelenir.
 */
import { isTransferExpired } from '@/lib/tickets/transfer-policy';

export type TransferRecord = {
  id: string;
  ticketId: string;
  fromUserId: string;
  toUserId: string | null;
  toEmail: string | null;
  status: string;
  createdAt: Date;
  completedAt: Date | null;
  ticket: { event: { title: string } | null } | null;
};

export type TransferSummary = {
  id: string;
  ticketId: string;
  eventTitle: string;
  counterpart: string;
  at: string;
};

export type TransferView = {
  pendingOutgoingIds: string[];
  pendingOutgoing: TransferSummary[];
  completedOutgoing: TransferSummary[];
  receivedIds: string[];
};

export function buildTransferView(userId: string, transfers: TransferRecord[]): TransferView {
  const view: TransferView = { pendingOutgoingIds: [], pendingOutgoing: [], completedOutgoing: [], receivedIds: [] };
  for (const tr of transfers) {
    const summary = (counterpart: string, at: Date): TransferSummary => ({
      id: tr.id,
      ticketId: tr.ticketId,
      eventTitle: tr.ticket?.event?.title ?? 'Etkinlik',
      counterpart,
      at: at.toISOString()
    });
    if (tr.fromUserId === userId) {
      if (tr.status === 'pending' && !isTransferExpired(new Date(tr.createdAt))) {
        view.pendingOutgoingIds.push(tr.ticketId);
        view.pendingOutgoing.push(summary(tr.toEmail ?? 'Alıcı', tr.createdAt));
      } else if (tr.status === 'completed') {
        view.completedOutgoing.push(summary(tr.toEmail ?? 'Alıcı', tr.completedAt ?? tr.createdAt));
      }
    } else if (tr.toUserId === userId && tr.status === 'completed') {
      view.receivedIds.push(tr.ticketId);
    }
  }
  return view;
}
