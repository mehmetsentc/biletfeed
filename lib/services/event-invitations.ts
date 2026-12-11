import { randomBytes } from 'crypto';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import {
  buildTicketQrPayload,
  generateTicketCode,
  generateValidationToken,
  newTicketId
} from '@/lib/tickets/sign';
import { getSiteUrl } from '@/lib/config/domain';
import { queueEmail } from '@/lib/accounting/email';
import {
  buildInvitationCalendarUrl,
  buildInvitationEmail,
  buildInvitationPlainText
} from '@/lib/email/invitation-template';
import {
  buildPublicTicketPageUrl,
  buildTicketQrImageUrl
} from '@/lib/tickets/qr-image-url';
import { findOrCreateGuestUser } from '@/lib/services/guest-user';
import {
  formatTurkeyDateLong,
  formatTurkeyTime
} from '@/lib/datetime/istanbul';
import { extractSeatUnitId } from '@/lib/tickets/seat-label';
import {
  asSeatPlan,
  assertSeatAvailableForEvent,
  requiresSeatAssignment
} from '@/lib/tickets/seat-inventory';
import { isComboTicketName } from '@/lib/tickets/purchase-types';
import {
  comboDayAttendeeLabel,
  comboIssueTargets,
  loadSeriesSessionTargets
} from '@/lib/tickets/combo-sessions';
import { generateOrganizerInvitationPdfs } from '@/lib/services/invitation-pdf';

function createInviteToken(): string {
  return randomBytes(16).toString('hex');
}

export type InvitationRow = {
  id: string;
  guestName: string;
  guestEmail: string | null;
  guestPhone: string | null;
  inviteToken: string;
  personalMessage: string | null;
  status: string;
  createdAt: string;
  inviteUrl: string;
  qrData: string;
  ticketCode: string;
  ticketTypeName: string;
  eventTitle: string;
  pdfUrl: string;
  seatUnitId: string | null;
};

function mapInvitation(row: {
  id: string;
  guestName: string;
  guestEmail: string | null;
  guestPhone: string | null;
  inviteToken: string;
  personalMessage: string | null;
  status: string;
  createdAt: Date;
  purchasedTicket: {
    ticketCode: string;
    validationToken: string;
    id: string;
    seatUnitId?: string | null;
    attendeeName?: string | null;
  };
  ticketType: { name: string };
  event: { title: string };
}): InvitationRow {
  const seatUnitId = extractSeatUnitId({
    seatUnitId: row.purchasedTicket.seatUnitId,
    attendeeName: row.purchasedTicket.attendeeName
  });
  return {
    id: row.id,
    guestName: row.guestName,
    guestEmail: row.guestEmail,
    guestPhone: row.guestPhone,
    inviteToken: row.inviteToken,
    personalMessage: row.personalMessage,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    inviteUrl: getSiteUrl(`/davetiye/${row.inviteToken}`),
    qrData: buildTicketQrPayload({
      ticketId: row.purchasedTicket.id,
      ticketCode: row.purchasedTicket.ticketCode,
      validationToken: row.purchasedTicket.validationToken
    }),
    ticketCode: row.purchasedTicket.ticketCode,
    ticketTypeName: row.ticketType.name,
    eventTitle: row.event.title,
    pdfUrl: `/api/organizer/invitations/${row.id}/pdf`,
    seatUnitId
  };
}

const invitationInclude = {
  purchasedTicket: {
    select: {
      id: true,
      ticketCode: true,
      validationToken: true,
      seatUnitId: true,
      attendeeName: true
    }
  },
  ticketType: { select: { name: true } },
  event: { select: { title: true } }
} as const;

export type InvitationListResult = {
  invitations: InvitationRow[];
  /** İptal edilmemiş (gönderilmiş / görüntülenmiş) */
  sentCount: number;
  cancelledCount: number;
  totalCount: number;
};

export async function listEventInvitations(
  organizerId: string,
  eventId?: string
): Promise<InvitationListResult> {
  await ensureDbConnection();
  const where = {
    organizerId,
    deletedAt: null,
    ...(eventId ? { eventId } : {})
  };
  const [rows, sentCount, cancelledCount] = await Promise.all([
    prisma.eventInvitation.findMany({
      where,
      include: invitationInclude,
      orderBy: { createdAt: 'desc' },
      take: 2000
    }),
    prisma.eventInvitation.count({
      where: { ...where, status: { not: 'cancelled' } }
    }),
    prisma.eventInvitation.count({
      where: { ...where, status: 'cancelled' }
    })
  ]);
  return {
    invitations: rows.map(mapInvitation),
    sentCount,
    cancelledCount,
    totalCount: sentCount + cancelledCount
  };
}

const invitationEmailInclude = {
  purchasedTicket: {
    select: { id: true, ticketCode: true, validationToken: true, orderId: true }
  },
  ticketType: { select: { name: true } },
  event: {
    select: {
      title: true,
      coverImage: true,
      startDate: true,
      endDate: true,
      organizer: { select: { name: true } },
      venue: { select: { name: true, address: true } },
      city: { select: { name: true } }
    }
  }
} as const;

const invitationTicketSelect = {
  id: true,
  ticketCode: true,
  validationToken: true,
  status: true,
  seatUnitId: true,
  event: {
    select: {
      title: true,
      coverImage: true,
      startDate: true,
      endDate: true,
      slug: true,
      venue: { select: { name: true } },
      city: { select: { name: true } }
    }
  }
} as const;

async function loadOrderInvitationTickets(orderId: string) {
  return prisma.purchasedTicket.findMany({
    where: {
      orderId,
      deletedAt: null,
      status: { notIn: ['CANCELLED', 'REFUNDED'] }
    },
    select: invitationTicketSelect,
    orderBy: { event: { startDate: 'asc' } }
  });
}

/** Tek davetiye e-postası — PDF eki ile */
export async function sendEventInvitationEmail(
  invitationId: string,
  organizerId: string
): Promise<{ status: 'sent' | 'skipped' | 'failed'; error?: string }> {
  await ensureDbConnection();

  const row = await prisma.eventInvitation.findFirst({
    where: { id: invitationId, organizerId, deletedAt: null },
    include: invitationEmailInclude
  });

  if (!row?.guestEmail?.trim()) {
    return { status: 'skipped' };
  }

  const orderTickets = await loadOrderInvitationTickets(row.purchasedTicket.orderId);
  const tickets =
    orderTickets.length > 0
      ? orderTickets
      : [
          {
            id: row.purchasedTicket.id,
            ticketCode: row.purchasedTicket.ticketCode,
            validationToken: row.purchasedTicket.validationToken,
            status: 'VALID',
            seatUnitId: null,
            event: {
              title: row.event.title,
              coverImage: row.event.coverImage,
              startDate: row.event.startDate,
              endDate: row.event.endDate,
              slug: '',
              venue: row.event.venue ? { name: row.event.venue.name } : null,
              city: { name: row.event.city.name }
            }
          }
        ];

  const sessions = isComboTicketName(row.ticketType.name)
    ? await loadSeriesSessionTargets(prisma, row.eventId)
    : [];
  const eventDate = (
    sessions.length >= 2
      ? sessions.map((session) => formatTurkeyDateLong(session.startDate))
      : tickets.map((ticket) => formatTurkeyDateLong(ticket.event.startDate))
  )
    .filter((value, index, all) => all.indexOf(value) === index)
    .join(' · ');
  const eventTime = formatTurkeyTime(tickets[0]!.event.startDate);
  const venueName = row.event.venue?.name ?? 'Online';
  const cityName = row.event.city.name;
  const inviteUrl = getSiteUrl(`/davetiye/${row.inviteToken}`);
  const calendarUrl = buildInvitationCalendarUrl({
    title: row.event.title,
    startDate: tickets[0]!.event.startDate,
    endDate: tickets[tickets.length - 1]!.event.endDate,
    venue: venueName,
    city: cityName,
    address: row.event.venue?.address,
    inviteUrl
  });

  const ticketCards = tickets.map((ticket) => {
      const ids = {
        ticketId: ticket.id,
        ticketCode: ticket.ticketCode,
        validationToken: ticket.validationToken
      };
      return {
        eventTitle: ticket.event.title,
        eventDate: formatTurkeyDateLong(ticket.event.startDate),
        eventTime: formatTurkeyTime(ticket.event.startDate),
        eventVenue: ticket.event.venue?.name ?? venueName,
        eventCity: ticket.event.city.name,
        ticketTypeName: row.ticketType.name,
        ticketCode: ticket.ticketCode,
        qrDataUrl: buildTicketQrImageUrl(ids),
        qrHref: buildPublicTicketPageUrl(ids),
        holderName: row.guestName
      };
    });

  const pdfs = await generateOrganizerInvitationPdfs(invitationId, organizerId);

  const result = await queueEmail({
    to: row.guestEmail.trim(),
    subject:
      tickets.length > 1
        ? `${row.guestName}, ${row.event.title} — ${tickets.length} biletin hazır`
        : `${row.guestName}, ${row.event.title} davetin hazır`,
    template: 'event_invitation',
    sender: 'invitation',
    fromDisplayName: row.event.organizer.name,
    category: 'transactional',
    html: buildInvitationEmail({
      guestName: row.guestName,
      eventTitle: row.event.title,
      eventDate,
      eventTime,
      eventVenue: venueName,
      eventCity: cityName,
      coverImage: row.event.coverImage ?? '',
      ticketTypeName: row.ticketType.name,
      ticketCode: tickets[0]!.ticketCode,
      qrDataUrl: ticketCards[0]!.qrDataUrl,
      personalMessage: row.personalMessage ?? undefined,
      inviteUrl,
      calendarUrl,
      organizerName: row.event.organizer.name,
      ticketCards,
      isComboPass: isComboTicketName(row.ticketType.name) && sessions.length >= 2
    }),
    text: buildInvitationPlainText({
      guestName: row.guestName,
      eventTitle: row.event.title,
      eventDate,
      eventTime,
      eventVenue: venueName,
      eventCity: cityName,
      ticketCode: tickets.map((ticket) => ticket.ticketCode).join(', '),
      inviteUrl,
      organizerName: row.event.organizer.name,
      ticketLines: ticketCards.map((card) => ({
        date: card.eventDate,
        code: card.ticketCode
      })),
      isComboPass: isComboTicketName(row.ticketType.name) && sessions.length >= 2
    }),
    orderId: row.purchasedTicket.orderId,
    attachments: pdfs.map((pdf) => ({ filename: pdf.filename, content: pdf.buffer }))
  });

  if (result.status !== 'sent') {
    return {
      status: 'failed',
      error: result.error ?? 'E-posta gönderilemedi'
    };
  }

  return { status: 'sent' };
}

export async function createEventInvitation(params: {
  organizerId: string;
  eventId: string;
  ticketTypeId: string;
  guestName: string;
  guestEmail?: string;
  guestPhone?: string;
  personalMessage?: string;
  /** Sections/tables planında zorunlu koltuk */
  seatUnitId?: string;
  /** Toplu gönderimde e-posta toplu işlem sonunda gönderilir */
  skipEmail?: boolean;
}): Promise<InvitationRow & { emailStatus?: 'sent' | 'skipped' | 'failed'; emailError?: string }> {
  await ensureDbConnection();

  const event = await prisma.event.findFirst({
    where: {
      id: params.eventId,
      organizerId: params.organizerId,
      deletedAt: null
    },
    include: {
      organizer: { select: { name: true } },
      venue: { select: { name: true, address: true, seatPlan: true } },
      city: { select: { name: true } }
    }
  });

  if (!event) throw new Error('Etkinlik bulunamadı');

  const ticketType = await prisma.ticketType.findFirst({
    where: {
      id: params.ticketTypeId,
      deletedAt: null,
      event: { organizerId: params.organizerId, deletedAt: null }
    }
  });
  if (!ticketType) {
    throw new Error('Bilet türü bulunamadı');
  }
  if (ticketType.eventId !== params.eventId) {
    throw new Error(
      'Seçili bilet türü bu etkinlik gününe ait değil. Listeden bilet türünü yeniden seçin.'
    );
  }
  if (ticketType.status !== 'active') {
    throw new Error(
      'Bu bilet türü şu an kapalı (duraklatılmış veya tükendi). Aktif bir tür seçin.'
    );
  }

  const seatPlan = asSeatPlan(event.venue?.seatPlan);
  const needsSeat = requiresSeatAssignment(seatPlan);
  let resolvedSeatId: string | null = null;
  if (needsSeat) {
    if (!params.seatUnitId?.trim()) {
      throw new Error('Bu etkinlik için koltuk numarası seçmelisiniz');
    }
    resolvedSeatId = await assertSeatAvailableForEvent({
      eventId: params.eventId,
      seatUnitId: params.seatUnitId,
      ticketType: {
        id: ticketType.id,
        name: ticketType.name,
        description: ticketType.description
      },
      seatPlan: seatPlan!
    });
  }

  const guest = await findOrCreateGuestUser(params.guestName, params.guestEmail);
  const inviteToken = createInviteToken();
  const seatsPerUnit = Math.max(1, ticketType.seatsPerUnit || 1);
  const sessions = await loadSeriesSessionTargets(prisma, params.eventId);
  const fallback = {
    eventId: event.id,
    startDate: event.startDate,
    title: event.title
  };
  const targets = comboIssueTargets({
    ticketTypeName: ticketType.name,
    seatsPerUnit,
    sessions,
    fallback
  });
  const isComboSeries = isComboTicketName(ticketType.name) && sessions.length >= 2;
  const seatEventIds = isComboSeries
    ? targets.length > 0
      ? sessions.map((session) => session.eventId)
      : [event.id]
    : [];

  const { invitation } = await prisma.$transaction(async (tx) => {
    // Atomik rezervasyon — her oluşturmada full count yapmak timeout üretir
    // Ödeme bekleyen rezervasyonlar (held) da kapasiteden düşer
    const reserved = await tx.$executeRaw`
      UPDATE ticket_types
      SET sold = sold + 1
      WHERE id = ${params.ticketTypeId}::uuid
        AND deleted_at IS NULL
        AND status = 'active'
        AND sold + held + 1 <= ${ticketType.capacity}
    `;
    if (reserved === 0) {
      throw new Error('Bu bilet türü için kontenjan kalmadı');
    }

    if (resolvedSeatId) {
      const lockEventIds =
        seatEventIds.length > 0
          ? seatEventIds
          : targets.map((target) => target.eventId);
      for (const lockEventId of [...new Set(lockEventIds)]) {
        const clash = await tx.purchasedTicket.findFirst({
          where: {
            eventId: lockEventId,
            status: { in: ['VALID', 'USED'] },
            deletedAt: null,
            seatUnitId: resolvedSeatId
          },
          select: { id: true }
        });
        if (clash) {
          throw new Error(`Koltuk ${resolvedSeatId} az önce rezerve edildi`);
        }
      }
    }

    const order = await tx.order.create({
      data: {
        userId: guest.id,
        eventId: params.eventId,
        organizerId: params.organizerId,
        subtotal: 0,
        total: 0,
        status: 'paid',
        paymentProvider: 'invitation',
        paymentId: `invite_${inviteToken}`,
        paidAt: new Date(),
        items: {
          create: {
            ticketTypeId: params.ticketTypeId,
            quantity: 1,
            unitPrice: 0
          }
        }
      }
    });

    await tx.transaction.create({
      data: {
        orderId: order.id,
        organizerId: params.organizerId,
        amount: 0,
        status: 'completed',
        provider: 'invitation',
        providerRef: inviteToken
      }
    });

    let primaryTicketId = '';
    for (let i = 0; i < targets.length; i++) {
      const target = targets[i]!;
      const ticketId = newTicketId();
      if (i === 0) primaryTicketId = ticketId;
      const extra = resolvedSeatId
        ? `· ${resolvedSeatId}`
        : !isComboSeries && targets.length > 1
          ? `(${i + 1}/${targets.length})`
          : undefined;
      await tx.purchasedTicket.create({
        data: {
          id: ticketId,
          orderId: order.id,
          ticketTypeId: params.ticketTypeId,
          userId: guest.id,
          eventId: target.eventId,
          ticketCode: generateTicketCode(),
          validationToken: generateValidationToken(ticketId, target.eventId),
          status: 'VALID',
          attendeeName: comboDayAttendeeLabel(
            params.guestName,
            target,
            false,
            extra
          ),
          attendeeEmail: params.guestEmail?.trim().toLowerCase() || null,
          seatUnitId: resolvedSeatId
        }
      });
    }

    const createdInvitation = await tx.eventInvitation.create({
      data: {
        eventId: params.eventId,
        organizerId: params.organizerId,
        purchasedTicketId: primaryTicketId,
        ticketTypeId: params.ticketTypeId,
        guestName: params.guestName.trim(),
        guestEmail: params.guestEmail?.trim() || null,
        guestPhone: params.guestPhone?.trim() || null,
        inviteToken,
        personalMessage: params.personalMessage?.trim() || null
      },
      include: invitationInclude
    });

    return { invitation: createdInvitation };
  });

  const result = mapInvitation(invitation);
  let emailStatus: 'sent' | 'skipped' | 'failed' = 'skipped';
  let emailError: string | undefined;

  if (params.guestEmail && !params.skipEmail) {
    try {
      const emailed = await sendEventInvitationEmail(invitation.id, params.organizerId);
      emailStatus = emailed.status;
      emailError = emailed.error;
    } catch (err) {
      emailStatus = 'failed';
      emailError = err instanceof Error ? err.message : 'E-posta gönderilemedi';
      console.error('[email] invitation', invitation.id, err);
    }
  }

  return { ...result, emailStatus, emailError };
}

/**
 * Yanlış oluşturulan davetiyeyi iptal eder.
 * Bilet(ler) CANCELLED + soft-delete → kontenjan geri açılır.
 * Kapıda kullanılmış (USED) bilet varsa iptal edilmez.
 */
export async function cancelEventInvitation(
  invitationId: string,
  organizerId: string
): Promise<InvitationRow> {
  await ensureDbConnection();

  const row = await prisma.eventInvitation.findFirst({
    where: { id: invitationId, organizerId, deletedAt: null },
    include: {
      purchasedTicket: {
        select: { id: true, orderId: true, status: true }
      }
    }
  });

  if (!row) throw new Error('Davetiye bulunamadı');
  if (row.status === 'cancelled') {
    throw new Error('Davetiye zaten iptal edilmiş');
  }

  const usedTicket = await prisma.purchasedTicket.findFirst({
    where: {
      orderId: row.purchasedTicket.orderId,
      status: 'USED',
      deletedAt: null
    },
    select: { id: true }
  });
  if (usedTicket) {
    throw new Error('Giriş yapılmış davetiye iptal edilemez');
  }

  await prisma.$transaction(async (tx) => {
    await tx.eventInvitation.update({
      where: { id: invitationId },
      data: { status: 'cancelled' }
    });

    await tx.purchasedTicket.updateMany({
      where: {
        orderId: row.purchasedTicket.orderId,
        deletedAt: null,
        status: { not: 'CANCELLED' }
      },
      data: {
        status: 'CANCELLED',
        deletedAt: new Date()
      }
    });

    await tx.order.update({
      where: { id: row.purchasedTicket.orderId },
      data: { status: 'cancelled' }
    });

    await tx.ticketType.updateMany({
      where: { id: row.ticketTypeId, sold: { gt: 0 } },
      data: { sold: { decrement: 1 } }
    });
  });

  const updated = await prisma.eventInvitation.findFirst({
    where: { id: invitationId, organizerId },
    include: invitationInclude
  });
  if (!updated) throw new Error('Davetiye bulunamadı');
  return mapInvitation(updated);
}

export type BulkCancelResult = {
  cancelled: InvitationRow[];
  errors: Array<{ invitationId: string; error: string }>;
};

/**
 * Aynı anda birden fazla davetiyeyi iptal eder (örn. bir koltuk aralığındaki
 * tüm davetiyeler). Her davetiye ayrı bir kayıt olduğundan tek tek iptal
 * edilir; bir tanesi başarısız olursa diğerleri etkilenmez.
 */
export async function cancelEventInvitationsBulk(
  invitationIds: string[],
  organizerId: string
): Promise<BulkCancelResult> {
  const cancelled: InvitationRow[] = [];
  const errors: Array<{ invitationId: string; error: string }> = [];

  for (const invitationId of invitationIds) {
    try {
      const invitation = await cancelEventInvitation(invitationId, organizerId);
      cancelled.push(invitation);
    } catch (err) {
      errors.push({
        invitationId,
        error: err instanceof Error ? err.message : 'Davetiye iptal edilemedi'
      });
    }
  }

  return { cancelled, errors };
}

export type PublicInvitationTicket = {
  ticketCode: string;
  ticketStatus: string;
  event: {
    title: string;
    coverImage: string;
    startDate: string;
    endDate: string;
    slug: string;
    venue: string;
    city: string;
  };
  qrData: string;
};

export type PublicInvitation = {
  guestName: string;
  personalMessage: string | null;
  ticketCode: string;
  ticketStatus: string;
  ticketTypeName: string;
  event: PublicInvitationTicket['event'];
  qrData: string;
  inviteUrl: string;
  tickets: PublicInvitationTicket[];
};

export async function getPublicInvitation(token: string): Promise<PublicInvitation | null> {
  await ensureDbConnection();
  const row = await prisma.eventInvitation.findFirst({
    where: { inviteToken: token, deletedAt: null, status: { not: 'cancelled' } },
    include: {
      purchasedTicket: {
        select: {
          id: true,
          ticketCode: true,
          validationToken: true,
          status: true,
          orderId: true
        }
      },
      ticketType: { select: { name: true } },
      event: {
        select: {
          title: true,
          coverImage: true,
          startDate: true,
          endDate: true,
          slug: true,
          venue: { select: { name: true } },
          city: { select: { name: true } }
        }
      }
    }
  });

  if (!row) return null;

  if (row.status === 'sent') {
    await prisma.eventInvitation.update({
      where: { id: row.id },
      data: { status: 'viewed', viewedAt: new Date() }
    });
  }

  const orderTickets = await loadOrderInvitationTickets(row.purchasedTicket.orderId);
  const sourceTickets =
    orderTickets.length > 0
      ? orderTickets
      : [
          {
            id: row.purchasedTicket.id,
            ticketCode: row.purchasedTicket.ticketCode,
            validationToken: row.purchasedTicket.validationToken,
            status: row.purchasedTicket.status,
            seatUnitId: null,
            event: row.event
          }
        ];

  const tickets: PublicInvitationTicket[] = sourceTickets.map((ticket) => ({
    ticketCode: ticket.ticketCode,
    ticketStatus: ticket.status,
    event: {
      title: ticket.event.title,
      coverImage: ticket.event.coverImage,
      startDate: ticket.event.startDate.toISOString(),
      endDate: ticket.event.endDate.toISOString(),
      slug: ticket.event.slug,
      venue: ticket.event.venue?.name || 'Online',
      city: ticket.event.city.name
    },
    qrData: buildTicketQrPayload({
      ticketId: ticket.id,
      ticketCode: ticket.ticketCode,
      validationToken: ticket.validationToken
    })
  }));

  const primary = tickets[0]!;

  return {
    guestName: row.guestName,
    personalMessage: row.personalMessage,
    ticketCode: primary.ticketCode,
    ticketStatus: primary.ticketStatus,
    ticketTypeName: row.ticketType.name,
    event: primary.event,
    qrData: primary.qrData,
    inviteUrl: getSiteUrl(`/davetiye/${row.inviteToken}`),
    tickets
  };
}

export async function listPendingOrdersForEvent(
  organizerId: string,
  eventId: string
) {
  await ensureDbConnection();
  return prisma.order.findMany({
    where: {
      organizerId,
      eventId,
      status: 'pending',
      deletedAt: null
    },
    include: {
      user: { select: { displayName: true, email: true } },
      items: { include: { ticketType: { select: { name: true } } } }
    },
    orderBy: { createdAt: 'desc' },
    take: 50
  });
}

export async function getEventTicketTypes(eventId: string, organizerId: string) {
  await ensureDbConnection();
  const rows = await prisma.ticketType.findMany({
    where: {
      eventId,
      deletedAt: null,
      status: 'active',
      event: { organizerId, deletedAt: null }
    },
    select: {
      id: true,
      name: true,
      price: true,
      capacity: true,
      sold: true,
      invitationOnly: true,
      type: true,
      _count: {
        select: {
          purchasedTickets: {
            where: { deletedAt: null, status: { in: ['VALID', 'USED'] } }
          }
        }
      }
    },
    orderBy: [{ invitationOnly: 'desc' }, { price: 'asc' }]
  });

  // UI'da gerçek satılan sayıyı göster; kaymış sayaç varsa düzelt
  await Promise.all(
    rows
      .filter((row) => row.sold !== row._count.purchasedTickets)
      .map((row) =>
        prisma.ticketType.update({
          where: { id: row.id },
          data: { sold: row._count.purchasedTickets }
        })
      )
  );

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    price: row.price,
    capacity: row.capacity,
    sold: row._count.purchasedTickets,
    invitationOnly: row.invitationOnly,
    type: row.type
  }));
}
