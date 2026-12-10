import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { getSiteUrl } from '@/lib/config/domain';
import { queueEmail } from '@/lib/accounting/email';
import { createNotification } from '@/lib/services/notifications';
import { generateTicketCode, rotateValidationToken } from '@/lib/tickets/sign';
import {
  TransferError,
  assertTransferAcceptable,
  checkTransferCancellable,
  isTransferExpired
} from '@/lib/tickets/transfer-policy';

export async function initiateTicketTransfer(params: {
  ticketId: string;
  fromFirebaseUid: string;
  toEmail: string;
}): Promise<{ transferId: string }> {
  await ensureDbConnection();

  const fromUser = await prisma.user.findFirst({
    where: { firebaseUid: params.fromFirebaseUid, deletedAt: null }
  });
  if (!fromUser) throw new Error('Kullanıcı bulunamadı');

  const ticket = await prisma.purchasedTicket.findFirst({
    where: {
      id: params.ticketId,
      userId: fromUser.id,
      deletedAt: null,
      status: 'VALID'
    },
    include: {
      event: { select: { title: true, startDate: true } },
      invitation: { select: { id: true } }
    }
  });

  if (!ticket) throw new Error('Aktarılabilir bilet bulunamadı');
  if (ticket.invitation) throw new Error('Davetiye biletleri devredilemez');

  const toEmail = params.toEmail.trim().toLowerCase();
  if (toEmail === fromUser.email.toLowerCase()) {
    throw new Error('Bileti kendinize devredemezsiniz');
  }

  // Bilet satırı kilitlenir: aynı anda iki aktarım başlatılamaz. Süresi
  // dolmuş bekleyen aktarım `expired` olarak kapatılır ve yenisini engellemez.
  const transfer = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM purchased_tickets WHERE id = ${ticket.id}::uuid FOR UPDATE`;
    const pending = await tx.ticketTransfer.findMany({
      where: { ticketId: ticket.id, status: 'pending' },
      select: { id: true, createdAt: true }
    });
    const stale = pending.filter((p) => isTransferExpired(p.createdAt)).map((p) => p.id);
    if (pending.length > stale.length) {
      throw new Error('Bu bilet için bekleyen bir devir var');
    }
    if (stale.length > 0) {
      await tx.ticketTransfer.updateMany({
        where: { id: { in: stale }, status: 'pending' },
        data: { status: 'expired' }
      });
    }
    return tx.ticketTransfer.create({
      data: {
        ticketId: ticket.id,
        fromUserId: fromUser.id,
        toEmail,
        status: 'pending'
      }
    });
  });

  const acceptUrl = getSiteUrl(`/bilet/devir/${transfer.id}`);

  await queueEmail({
    to: toEmail,
    subject: `Bilet devri: ${ticket.event.title}`,
    template: 'ticket_transfer',
    html: `<p>${fromUser.displayName} size bir bilet devretti: <strong>${ticket.event.title}</strong>.</p><p><a href="${acceptUrl}">Bileti kabul et</a></p>`
  });

  await createNotification({
    userId: fromUser.id,
    title: 'Bilet devri başlatıldı',
    body: `${ticket.event.title} biletiniz ${toEmail} adresine gönderildi.`,
    type: 'ticket_transfer',
    data: { transferId: transfer.id, ticketId: ticket.id }
  });

  return { transferId: transfer.id };
}

/**
 * Aktarım kabulü — tek atomik işlem:
 *  1. Aktarım ve bilet satırları `FOR UPDATE` ile kilitlenir (eşzamanlı kabul,
 *     iptal, iade ve kapı okutması sıraya girer).
 *  2. Kurallar kilitli satırlar üzerinde yeniden doğrulanır
 *     (`assertTransferAcceptable`): sahip, alıcı, süre, durum, kullanım,
 *     iptal/iade, etkinlik durumu.
 *  3. Yalnız bu biletin `validationToken`/`tokenNonce` değeri ve bilet kodu
 *     yenilenir: önceden indirilmiş QR, PDF, SVG ve elle girilen eski kod
 *     kapıda reddedilir. İmza anahtarı (`TICKET_SECRET_KEY`) değişmez.
 *  4. Sahiplik ve aktarım durumu koşullu güncellenir; koşul tutmazsa işlem
 *     geri alınır. Sipariş, kapasite ve aktarım geçmişi değişmez.
 */
export async function acceptTicketTransfer(params: {
  transferId: string;
  firebaseUid: string;
}): Promise<{ ticketId: string }> {
  await ensureDbConnection();

  const toUser = await prisma.user.findFirst({
    where: { firebaseUid: params.firebaseUid, deletedAt: null },
    select: { id: true, email: true, displayName: true }
  });
  if (!toUser) throw new TransferError('FORBIDDEN', 'Giriş gerekli');

  const result = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string; ticket_id: string }>>`
      SELECT id, ticket_id FROM ticket_transfers WHERE id = ${params.transferId}::uuid FOR UPDATE`;
    if (locked.length === 0) throw new TransferError('NOT_FOUND', 'Aktarım bulunamadı');
    await tx.$queryRaw`SELECT id FROM purchased_tickets WHERE id = ${locked[0].ticket_id}::uuid FOR UPDATE`;

    const transfer = await tx.ticketTransfer.findUnique({
      where: { id: params.transferId },
      include: {
        ticket: {
          include: {
            event: { select: { id: true, title: true, status: true, endDate: true, deletedAt: true } },
            invitation: { select: { id: true } }
          }
        }
      }
    });
    if (!transfer) throw new TransferError('NOT_FOUND', 'Aktarım bulunamadı');
    const ticket = transfer.ticket;

    assertTransferAcceptable({
      transfer,
      ticket: {
        userId: ticket.userId,
        status: ticket.status,
        deletedAt: ticket.deletedAt,
        entryCount: ticket.entryCount,
        hasInvitation: Boolean(ticket.invitation)
      },
      event: ticket.event,
      recipient: { id: toUser.id, email: toUser.email }
    });

    const rotated = rotateValidationToken(ticket.id, ticket.eventId);
    const moved = await tx.purchasedTicket.updateMany({
      where: {
        id: ticket.id,
        userId: transfer.fromUserId,
        status: 'VALID',
        entryCount: 0,
        deletedAt: null,
        validationToken: ticket.validationToken
      },
      data: {
        userId: toUser.id,
        attendeeName: toUser.displayName,
        attendeeEmail: toUser.email,
        validationToken: rotated.token,
        tokenNonce: rotated.nonce,
        ticketCode: generateTicketCode()
      }
    });
    if (moved.count !== 1) {
      throw new TransferError('TICKET_NOT_TRANSFERABLE', 'Bilet durumu değişti; aktarım yapılamadı');
    }

    const closed = await tx.ticketTransfer.updateMany({
      where: { id: transfer.id, status: 'pending' },
      data: { status: 'completed', toUserId: toUser.id, completedAt: new Date() }
    });
    if (closed.count !== 1) {
      throw new TransferError('ALREADY_COMPLETED', 'Bu aktarım zaten işlenmiş');
    }

    return { ticketId: ticket.id, eventTitle: ticket.event.title, fromUserId: transfer.fromUserId };
  });

  // Bildirimler işlem sonrası; başarısızlıkları aktarımı geri almaz.
  await createNotification({
    userId: toUser.id,
    title: 'Bilet devralındı',
    body: `${result.eventTitle} biletiniz hesabınıza eklendi.`,
    type: 'ticket_transfer_accepted',
    data: { ticketId: result.ticketId }
  }).catch(() => {});
  await createNotification({
    userId: result.fromUserId,
    title: 'Bilet aktarımı tamamlandı',
    body: `${result.eventTitle} biletiniz alıcıya geçti; eski QR kodu artık geçersiz.`,
    type: 'ticket_transfer',
    data: {}
  }).catch(() => {});

  return { ticketId: result.ticketId };
}

/**
 * Bekleyen aktarımı gönderen iptal eder. Kabul ile aynı satır kilidini
 * kullandığından eşzamanlı iptal/kabul isteklerinden yalnız biri gerçekleşir.
 * Aynı kullanıcının tekrar eden iptal isteği kayıt değiştirmez.
 */
export async function cancelTicketTransfer(params: {
  transferId: string;
  firebaseUid: string;
}): Promise<{ status: 'cancelled' }> {
  await ensureDbConnection();
  const user = await prisma.user.findFirst({
    where: { firebaseUid: params.firebaseUid, deletedAt: null },
    select: { id: true }
  });
  if (!user) throw new TransferError('FORBIDDEN', 'Giriş gerekli');

  await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string; ticket_id: string }>>`
      SELECT id, ticket_id FROM ticket_transfers WHERE id = ${params.transferId}::uuid FOR UPDATE`;
    if (locked.length === 0) throw new TransferError('NOT_FOUND', 'Aktarım bulunamadı');

    const transfer = await tx.ticketTransfer.findUnique({
      where: { id: params.transferId },
      select: { id: true, status: true, fromUserId: true, ticket: { select: { userId: true } } }
    });
    if (!transfer) throw new TransferError('NOT_FOUND', 'Aktarım bulunamadı');

    const action = checkTransferCancellable({
      transfer,
      ticketOwnerId: transfer.ticket.userId,
      requesterId: user.id
    });
    if (action === 'noop') return;

    const updated = await tx.ticketTransfer.updateMany({
      where: { id: transfer.id, status: 'pending' },
      data: { status: 'cancelled', completedAt: new Date() }
    });
    if (updated.count !== 1) {
      throw new TransferError('ALREADY_COMPLETED', 'Bu aktarım zaten işlenmiş');
    }
  });

  return { status: 'cancelled' };
}

export async function getTransferredTicketsForUser(firebaseUid: string) {
  await ensureDbConnection();
  const user = await prisma.user.findFirst({
    where: { firebaseUid, deletedAt: null },
    select: { id: true }
  });
  if (!user) return [];

  const transfers = await prisma.ticketTransfer.findMany({
    where: {
      OR: [{ fromUserId: user.id }, { toUserId: user.id }],
      status: { in: ['pending', 'completed'] }
    },
    include: {
      ticket: {
        include: {
          event: { include: { city: true, venue: true } },
          ticketType: true,
          user: { select: { displayName: true } }
        }
      }
    },
    orderBy: { createdAt: 'desc' }
  });

  return transfers;
}

export async function getInvitationTicketsForUser(firebaseUid: string) {
  await ensureDbConnection();
  const user = await prisma.user.findFirst({
    where: { firebaseUid, deletedAt: null },
    select: { id: true }
  });
  if (!user) return [];

  return prisma.purchasedTicket.findMany({
    where: {
      userId: user.id,
      deletedAt: null,
      invitation: { isNot: null }
    },
    include: {
      event: { include: { city: true, venue: true } },
      ticketType: true,
      user: { select: { displayName: true } },
      invitation: { select: { status: true, guestName: true } }
    },
    orderBy: { createdAt: 'desc' }
  });
}
