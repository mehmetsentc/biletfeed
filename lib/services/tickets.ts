import { notificationCategory, notificationHref } from '@/lib/account/notification-view';
import { prisma, isDatabaseConfigured, ensureDbConnection } from '@/lib/db/prisma';
import { buildTicketQrPayload, verifyValidationToken } from '@/lib/tickets/sign';
import {
  mockPurchasedTickets,
  mockNotifications,
  getTicketById as getMockTicketById,
  type MockPurchasedTicket
} from '@/lib/data/mock-user';

function mapTicket(t: {
  id: string;
  ticketCode: string;
  validationToken: string;
  status: string;
  attendeeName: string | null;
  seatUnitId?: string | null;
  event: {
    slug: string;
    title: string;
    coverImage: string;
    startDate: Date;
    endDate: Date;
    venue: { name: string } | null;
    city: { name: string };
  };
  ticketType: { name: string; price: number };
  user: { displayName: string };
  invitation?: { id: string } | null;
  order?: { paymentProvider: string };
}): MockPurchasedTicket {
  return {
    id: t.id,
    code: t.ticketCode,
    validationToken: t.validationToken,
    eventSlug: t.event.slug,
    eventTitle: t.event.title,
    eventImage: t.event.coverImage,
    eventDate: t.event.startDate.toISOString(),
    eventEndDate: t.event.endDate.toISOString(),
    venue: t.event.venue?.name || 'Online',
    city: t.event.city.name,
    ticketType: t.ticketType.name,
    price: t.ticketType.price,
    status: t.status as MockPurchasedTicket['status'],
    attendeeName: t.attendeeName ?? undefined,
    seatUnitId: t.seatUnitId ?? undefined,
    isInvitation:
      !!t.invitation || t.order?.paymentProvider === 'invitation',
    qrData: buildTicketQrPayload({
      ticketId: t.id,
      ticketCode: t.ticketCode,
      validationToken: t.validationToken
    })
  };
}

export async function getPurchasedTicketsByUser(
  firebaseUid: string,
  email?: string | null
): Promise<MockPurchasedTicket[]> {
  if (!isDatabaseConfigured()) return mockPurchasedTickets;

  try {
    await ensureDbConnection();
    const normalizedEmail = email?.trim().toLowerCase() || undefined;

    const byUid = await prisma.user.findFirst({
      where: { firebaseUid, deletedAt: null },
      select: { id: true, displayName: true, firebaseUid: true }
    });
    const byEmail = normalizedEmail
      ? await prisma.user.findFirst({
          where: { email: normalizedEmail, deletedAt: null },
          select: { id: true, displayName: true, firebaseUid: true }
        })
      : null;

    // Gerçek hesap + aynı e-postadaki misafir hesap: biletleri birleştir
    if (
      byUid &&
      byEmail &&
      byUid.id !== byEmail.id &&
      byEmail.firebaseUid.startsWith('guest-')
    ) {
      await prisma.$transaction([
        prisma.purchasedTicket.updateMany({
          where: { userId: byEmail.id, deletedAt: null },
          data: { userId: byUid.id }
        }),
        prisma.order.updateMany({
          where: { userId: byEmail.id, deletedAt: null },
          data: { userId: byUid.id }
        }),
        prisma.user.update({
          where: { id: byEmail.id },
          data: {
            deletedAt: new Date(),
            email: `merged-guest-${byEmail.id}@biletfeed.local`,
            firebaseUid: `merged-${byEmail.id}`
          }
        })
      ]);
    } else if (
      byEmail &&
      !byUid &&
      byEmail.firebaseUid.startsWith('guest-') &&
      firebaseUid &&
      !firebaseUid.startsWith('guest-')
    ) {
      const conflict = await prisma.user.findFirst({
        where: {
          firebaseUid,
          deletedAt: null,
          NOT: { id: byEmail.id }
        },
        select: { id: true }
      });
      if (!conflict) {
        await prisma.user.update({
          where: { id: byEmail.id },
          data: { firebaseUid }
        });
      }
    }

    const user = byUid ?? byEmail;
    if (!user) return [];

    const userIds = Array.from(
      new Set(
        [byUid?.id, byEmail?.id, user.id].filter((id): id is string => Boolean(id))
      )
    );

    // Katılımcı e-postası ile kalan sipariş biletlerini de bağla
    if (normalizedEmail) {
      await prisma.purchasedTicket.updateMany({
        where: {
          deletedAt: null,
          userId: { notIn: userIds },
          attendeeEmail: normalizedEmail
        },
        data: { userId: user.id }
      });
    }

    const tickets = await prisma.purchasedTicket.findMany({
      where: {
        deletedAt: null,
        OR: [
          { userId: { in: userIds } },
          ...(normalizedEmail ? [{ attendeeEmail: normalizedEmail }] : [])
        ]
      },
      include: {
        event: { include: { city: true, venue: true } },
        ticketType: true,
        user: { select: { displayName: true } },
        invitation: { select: { id: true } },
        order: { select: { paymentProvider: true } }
      },
      orderBy: { createdAt: 'desc' }
    });

    return tickets.map(mapTicket);
  } catch {
    return [];
  }
}

export async function getTicketById(
  id: string,
  firebaseUid?: string
): Promise<MockPurchasedTicket | undefined> {
  if (!isDatabaseConfigured()) return getMockTicketById(id);

  await ensureDbConnection();
  const ticket = await prisma.purchasedTicket.findFirst({
    where: { id, deletedAt: null },
    include: {
      event: { include: { city: true, venue: true } },
      ticketType: true,
      user: { select: { firebaseUid: true, displayName: true } },
      invitation: { select: { id: true } },
      order: { select: { paymentProvider: true } }
    }
  });

  if (!ticket) return undefined;
  if (firebaseUid && ticket.user.firebaseUid !== firebaseUid) return undefined;

  return mapTicket({
    ...ticket,
    user: { displayName: ticket.user.displayName }
  });
}

export { incrementTicketDownload } from '@/lib/services/ticket-validation';

export async function getNotificationsByUser(firebaseUid: string) {
  if (!isDatabaseConfigured()) {
    return mockNotifications.map((n) => ({
      ...n,
      category: notificationCategory(n.type),
      href: null as string | null,
      createdAt: null as string | null
    }));
  }

  const user = await prisma.user.findFirst({
    where: { firebaseUid, deletedAt: null },
    select: { id: true }
  });
  if (!user) return [];

  const rows = await prisma.notification.findMany({
    where: { userId: user.id, deletedAt: null },
    orderBy: { createdAt: 'desc' },
    take: 50
  });

  return rows.map((n) => ({
    id: n.id,
    title: n.title,
    body: n.body,
    time: formatRelativeTime(n.createdAt),
    read: n.read,
    type: n.type,
    category: notificationCategory(n.type),
    href: notificationHref(n.type, n.data),
    createdAt: n.createdAt.toISOString()
  }));
}

/** Public ticket info — shown when guest scans their own QR code. No auth required but token must verify. */
export type PublicTicketInfo = {
  ticketCode: string;
  holderName: string;
  ticketTypeName: string;
  status: string;
  isInvitation: boolean;
  inviteToken: string | null;
  event: {
    title: string;
    coverImage: string;
    startDate: string;
    endDate: string;
    venue: string;
    city: string;
    slug: string;
  };
  qrData: string;
  seatUnitId: string | null;
};

export async function getPublicTicketByCode(
  ticketCode: string,
  validationToken: string,
  ticketId: string
): Promise<PublicTicketInfo | null> {
  await ensureDbConnection();

  const ticket = await prisma.purchasedTicket.findFirst({
    where: { ticketCode, deletedAt: null, ...(ticketId ? { id: ticketId } : {}) },
    include: {
      event: {
        include: {
          city: { select: { name: true } },
          venue: { select: { name: true } }
        }
      },
      ticketType: { select: { name: true } },
      user: { select: { displayName: true } },
      invitation: {
        select: { inviteToken: true }
      },
      order: { select: { paymentProvider: true } }
    }
  });

  if (!ticket) return null;
  if (!verifyValidationToken(ticket.id, ticket.eventId, validationToken, ticket.tokenNonce)) return null;

  return {
    ticketCode: ticket.ticketCode,
    holderName: ticket.attendeeName?.trim() || ticket.user.displayName,
    ticketTypeName: ticket.ticketType.name,
    status: ticket.status,
    isInvitation: !!ticket.invitation || ticket.order?.paymentProvider === 'invitation',
    inviteToken: ticket.invitation?.inviteToken ?? null,
    event: {
      title: ticket.event.title,
      coverImage: ticket.event.coverImage,
      startDate: ticket.event.startDate.toISOString(),
      endDate: ticket.event.endDate.toISOString(),
      venue: ticket.event.venue?.name ?? 'Online',
      city: ticket.event.city.name,
      slug: ticket.event.slug
    },
    qrData: buildTicketQrPayload({
      ticketId: ticket.id,
      ticketCode: ticket.ticketCode,
      validationToken: ticket.validationToken
    }),
    seatUnitId: ticket.seatUnitId ?? null
  };
}

function formatRelativeTime(date: Date): string {
  const diff = Date.now() - date.getTime();
  const hours = Math.floor(diff / (1000 * 60 * 60));
  if (hours < 1) return 'Az önce';
  if (hours < 24) return `${hours} saat önce`;
  const days = Math.floor(hours / 24);
  return `${days} gün önce`;
}
