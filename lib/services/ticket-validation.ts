import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { verifyValidationToken, parseQrPayload, normalizeTicketCode, resolveManualScanInput } from '@/lib/tickets/sign';
import { canScannerAccessTicket } from '@/lib/auth/organizer-api';
import {
  entryCategoryLabel,
  resolveEntryCategory,
  resolveTicketKind,
  ticketTypeDisplayLabel,
  type EntryCategory,
  type EntryTicketKind
} from '@/lib/tickets/entry-display';
import { shouldRejectQrToken } from '@/lib/tickets/qr-token-policy';
import {
  comboAllowsGateEvent,
  comboTicketFullyUsed,
  isComboSeriesTicket,
  isLegacyPerDayComboTickets,
  loadSeriesSessionTargets,
  pickComboTicketForGate
} from '@/lib/tickets/combo-sessions';
import {
  EVENT_CANCELLED_MESSAGE,
  entryBlocked,
  isEventEntryClosed,
  resolveLostEntryClaim
} from '@/lib/tickets/entry-gate';
import { Prisma, type TicketTypeEnum } from '@prisma/client';
import type { UserRole } from '@/types';

/** Yetkisiz bilette gösterilen genel ret mesajı — başka organizatöre dair bilgi içermez. */
export const FOREIGN_TICKET_MESSAGE = 'Bu bilet seçili etkinlik için geçerli değil.';

export type TicketValidationStatus =
  | 'VALID'
  | 'USED'
  | 'REFUNDED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'INVALID';

export interface TicketSummary {
  id: string;
  code: string;
  eventTitle: string;
  ticketType: string;
  categoryLabel: string;
  entryCategory: EntryCategory;
  ticketKind: EntryTicketKind;
  holderName: string;
  scannedAt: string | null;
  entryCount: number;
  isInvitation?: boolean;
  guestEmail?: string | null;
  guestPhone?: string | null;
  inviteStatus?: string;
}

export type TicketValidationResult = {
  status: TicketValidationStatus;
  message: string;
  ticket?: TicketSummary;
};

function toSummary(ticket: {
  id: string;
  ticketCode: string;
  scannedAt: Date | null;
  entryCount: number;
  attendeeName: string | null;
  event: { title: string };
  ticketType: { name: string; type: TicketTypeEnum };
  user: { displayName: string };
  invitation?: {
    guestName: string;
    guestEmail: string | null;
    guestPhone: string | null;
    status: string;
  } | null;
}): TicketSummary {
  const isInvitation = Boolean(ticket.invitation);
  const entryCategory = resolveEntryCategory(ticket.ticketType.type, ticket.ticketType.name);
  const categoryLabel = entryCategoryLabel(entryCategory, ticket.ticketType.name);
  return {
    id: ticket.id,
    code: ticket.ticketCode,
    eventTitle: ticket.event.title,
    ticketType: ticketTypeDisplayLabel(ticket.ticketType.name),
    categoryLabel,
    entryCategory,
    ticketKind: resolveTicketKind(isInvitation),
    holderName:
      ticket.invitation?.guestName?.trim() ||
      ticket.attendeeName?.trim() ||
      ticket.user.displayName,
    scannedAt: ticket.scannedAt?.toISOString() ?? null,
    entryCount: ticket.entryCount,
    isInvitation,
    guestEmail: ticket.invitation?.guestEmail ?? null,
    guestPhone: ticket.invitation?.guestPhone ?? null,
    inviteStatus: ticket.invitation?.status
  };
}

async function logCheckIn(params: {
  ticketId: string;
  eventId: string;
  checkedBy: string;
  result: TicketValidationStatus;
  device?: string;
  ipAddress?: string;
  scannerId?: string;
}): Promise<void> {
  await prisma.ticketCheckIn.create({
    data: {
      ticketId: params.ticketId,
      eventId: params.eventId,
      checkedBy: params.checkedBy,
      device: params.device ?? null,
      ipAddress: params.ipAddress ?? null,
      scannerId: params.scannerId ?? null,
      result: params.result
    }
  });
}

/** Koşullu giriş yazımı işlem içinde kaybedildi: işlem geri alınır. */
class EntryClaimLostError extends Error {
  constructor() {
    super('entry claim lost');
    this.name = 'EntryClaimLostError';
  }
}

/**
 * Giriş yazımından ÖNCE, aynı işlem içinde kapı etkinliği satırını paylaşımlı
 * kilitler (FOR SHARE) ve güncel durumunu döner. Etkinlik iptali
 * (`UPDATE events SET status`) bu kilitle çakışır: iptal önce commit olduysa
 * okutma güncel `cancelled` durumunu görür ve reddedilir; okutma önce
 * kilitlediyse iptal okutmanın commit'ini bekler. Böylece iptal commit olduktan
 * sonra hiçbir giriş yazılamaz. (Eşzamanlı okutmalar FOR SHARE ile birbirini
 * engellemez.)
 */
async function lockGateEventStatus(
  tx: Prisma.TransactionClient,
  eventId: string
): Promise<string | null> {
  const rows = await tx.$queryRaw<Array<{ status: string }>>`
    SELECT status::text AS status FROM events
    WHERE id = ${eventId}::uuid AND deleted_at IS NULL
    FOR SHARE`;
  return rows[0]?.status ?? null;
}

function isEventExpired(endDate: Date): boolean {
  return endDate.getTime() < Date.now();
}

export async function validateTicketInput(input: {
  ticketCode?: string;
  validationToken?: string;
  ticketId?: string;
  qrRaw?: string;
  eventId?: string;
  gateEventId?: string;
  scannerUid: string;
  scannerEmail?: string;
  scannerRole?: UserRole;
  scannerUserId?: string;
  scannerOrganizerId?: string;
  markUsed?: boolean;
  device?: string;
  ipAddress?: string;
  scannerId?: string;
}): Promise<TicketValidationResult> {
  await ensureDbConnection();

  const parsed = input.qrRaw
    ? parseQrPayload(input.qrRaw)
    : input.ticketCode
      ? resolveManualScanInput(input.ticketCode)
      : {};
  let ticketCode = normalizeTicketCode(input.ticketCode || parsed.ticketCode);
  let validationToken = input.validationToken || parsed.validationToken;
  let ticketId = input.ticketId || parsed.ticketId;

  if (!ticketCode && !ticketId && parsed.inviteToken) {
    const invitation = await prisma.eventInvitation.findFirst({
      where: {
        inviteToken: parsed.inviteToken,
        deletedAt: null,
        status: { not: 'cancelled' }
      },
      select: {
        status: true,
        purchasedTicket: {
          select: {
            id: true,
            ticketCode: true,
            validationToken: true,
            status: true,
            orderId: true,
            eventId: true
          }
        }
      }
    });
    if (!invitation?.purchasedTicket) {
      return { status: 'INVALID', message: 'Davetiye bulunamadı veya iptal edilmiş' };
    }

    const orderTickets = await prisma.purchasedTicket.findMany({
      where: {
        orderId: invitation.purchasedTicket.orderId,
        deletedAt: null
      },
      select: {
        id: true,
        ticketCode: true,
        validationToken: true,
        status: true,
        eventId: true
      },
      orderBy: { createdAt: 'asc' }
    });
    const scopedEventId = input.gateEventId || input.eventId;
    const chosen = pickComboTicketForGate(
      orderTickets.length > 0 ? orderTickets : [invitation.purchasedTicket],
      scopedEventId
    );
    if (!chosen) {
      return {
        status: 'INVALID',
        message: scopedEventId
          ? 'Bu davetiye seçili günün kapısı için geçerli değil'
          : 'Davetiye bileti bulunamadı'
      };
    }
    if (chosen.status === 'CANCELLED' || chosen.status === 'REFUNDED') {
      return {
        status: chosen.status,
        message:
          chosen.status === 'REFUNDED'
            ? 'Bilet iade edilmiş'
            : 'Bilet iptal edilmiş'
      };
    }
    ticketId = chosen.id;
    ticketCode = chosen.ticketCode;
    validationToken = chosen.validationToken;
  }

  if (!ticketCode && !ticketId) {
    return { status: 'INVALID', message: 'Geçersiz QR kodu' };
  }

  const ticket = await prisma.purchasedTicket.findFirst({
    where: {
      deletedAt: null,
      ...(ticketId ? { id: ticketId } : { ticketCode: ticketCode! })
    },
    include: {
      event: {
        select: {
          id: true,
          organizerId: true,
          title: true,
          listingType: true,
          endDate: true,
          entryPolicy: true,
          status: true
        }
      },
      ticketType: { select: { name: true, type: true } },
      user: { select: { displayName: true } },
      invitation: {
        select: {
          organizerId: true,
          guestName: true,
          guestEmail: true,
          guestPhone: true,
          status: true
        }
      },
      order: { select: { organizerId: true } }
    }
  });

  if (!ticket) {
    return { status: 'INVALID', message: 'Bilet bulunamadı' };
  }

  const canScan = await canScannerAccessTicket({
    ticketId: ticket.id,
    eventId: ticket.eventId,
    firebaseUid: input.scannerUid,
    email: input.scannerEmail,
    role: input.scannerRole,
    scannerUserId: input.scannerUserId,
    scannerOrganizerId: input.scannerOrganizerId,
    eventOrganizerId: ticket.event.organizerId,
    invitationOrganizerId: ticket.invitation?.organizerId,
    orderOrganizerId: ticket.order.organizerId
  });

  // Yetki, etkinlik eşleşmesinden ÖNCE: başka organizatörün biletinde
  // organizatör adı, etkinlik adı, bilet sahibi veya bilet özeti dönmez.
  if (!canScan) {
    return { status: 'INVALID', message: FOREIGN_TICKET_MESSAGE };
  }

  const sessions = await loadSeriesSessionTargets(prisma, ticket.eventId);
  const isComboSeries = isComboSeriesTicket(ticket.ticketType.name, sessions.length);
  const sessionEventIds = sessions.map((session) => session.eventId);
  const orderSiblings = isComboSeries
    ? await prisma.purchasedTicket.findMany({
        where: {
          orderId: ticket.orderId,
          ticketTypeId: ticket.ticketTypeId,
          deletedAt: null
        },
        select: { eventId: true }
      })
    : [{ eventId: ticket.eventId }];
  const isLegacyPerDayTickets = isLegacyPerDayComboTickets(orderSiblings);
  const checkInEventId = input.gateEventId || input.eventId || ticket.eventId;

  if (
    input.gateEventId &&
    !comboAllowsGateEvent({
      ticketEventId: ticket.eventId,
      gateEventId: input.gateEventId,
      sessionEventIds,
      isComboSeries,
      isLegacyPerDayTickets
    })
  ) {
    return {
      status: 'INVALID',
      message: 'Bu kapı kodu yalnızca tanımlı etkinlik için geçerlidir',
      ticket: toSummary(ticket)
    };
  }

  if (
    input.eventId &&
    !comboAllowsGateEvent({
      ticketEventId: ticket.eventId,
      gateEventId: input.eventId,
      sessionEventIds,
      isComboSeries,
      isLegacyPerDayTickets
    })
  ) {
    return {
      status: 'INVALID',
      message: 'Bu bilet seçili etkinliğe ait değil',
      ticket: toSummary(ticket),
    };
  }

  if (validationToken) {
    const tokenValid = verifyValidationToken(
      ticket.id,
      ticket.eventId,
      validationToken,
      ticket.tokenNonce
    );
    if (shouldRejectQrToken({ hasValidationToken: true, tokenValid })) {
      return { status: 'INVALID', message: 'Bilet doğrulanamadı' };
    }
  } else if (!ticketCode) {
    return { status: 'INVALID', message: 'Geçersiz QR kodu' };
  }
  // Manuel BF kodu (token yok) veya HMAC doğrulanmış QR

  const summary = toSummary(ticket);
  const policy = ticket.event.entryPolicy;
  const useDayScopedCombo =
    isComboSeries && !isLegacyPerDayTickets && policy === 'single';

  const gateEvent =
    checkInEventId === ticket.eventId
      ? ticket.event
      : await prisma.event.findFirst({
          where: { id: checkInEventId, deletedAt: null },
          select: { endDate: true, title: true, status: true }
        });
  if (!gateEvent) {
    return { status: 'INVALID', message: 'Kapı etkinliği bulunamadı', ticket: summary };
  }

  if (ticket.status === 'REFUNDED') {
    await logCheckIn({
      ticketId: ticket.id,
      eventId: checkInEventId,
      checkedBy: input.scannerUid,
      result: 'REFUNDED',
      device: input.device,
      ipAddress: input.ipAddress,
      scannerId: input.scannerId
    });
    return { status: 'REFUNDED', message: 'Bilet iade edilmiş', ticket: summary };
  }

  if (ticket.status === 'CANCELLED') {
    await logCheckIn({
      ticketId: ticket.id,
      eventId: checkInEventId,
      checkedBy: input.scannerUid,
      result: 'CANCELLED',
      device: input.device,
      ipAddress: input.ipAddress,
      scannerId: input.scannerId
    });
    return { status: 'CANCELLED', message: 'Bilet iptal edilmiş', ticket: summary };
  }

  const rejectEventCancelled = async (): Promise<TicketValidationResult> => {
    await logCheckIn({
      ticketId: ticket.id,
      eventId: checkInEventId,
      checkedBy: input.scannerUid,
      result: 'CANCELLED',
      device: input.device,
      ipAddress: input.ipAddress,
      scannerId: input.scannerId
    });
    return { status: 'CANCELLED', message: EVENT_CANCELLED_MESSAGE, ticket: summary };
  };

  // İptal edilmiş etkinlik / okutulan seans: mevcut bilet sahipleri dahil kimse
  // girmez (yalnız kontrol modunda da). Yazım yolları aşağıda kilit altında
  // yeniden doğrular.
  if (isEventEntryClosed(gateEvent.status)) {
    return rejectEventCancelled();
  }

  if (isEventExpired(gateEvent.endDate) && policy !== 'unlimited') {
    await logCheckIn({
      ticketId: ticket.id,
      eventId: checkInEventId,
      checkedBy: input.scannerUid,
      result: 'EXPIRED',
      device: input.device,
      ipAddress: input.ipAddress,
      scannerId: input.scannerId
    });
    return { status: 'EXPIRED', message: 'Etkinlik süresi dolmuş', ticket: summary };
  }

  /** Koşullu yazım kaybedildi: taze durumla tutarlı tek sonuç döner. */
  const rejectLostClaim = async (): Promise<TicketValidationResult> => {
    const fresh = await prisma.purchasedTicket.findFirst({
      where: { id: ticket.id },
      select: { status: true, entryCount: true, scannedAt: true, deletedAt: true }
    });
    const outcome = resolveLostEntryClaim(fresh, policy);
    if (outcome === 'INVALID') {
      return { status: 'INVALID', message: 'Bilet doğrulanamadı', ticket: summary };
    }
    await logCheckIn({
      ticketId: ticket.id,
      eventId: checkInEventId,
      checkedBy: input.scannerUid,
      result: outcome,
      device: input.device,
      ipAddress: input.ipAddress,
      scannerId: input.scannerId
    });
    const message =
      outcome === 'REFUNDED'
        ? 'Bilet iade edilmiş'
        : outcome === 'CANCELLED'
          ? 'Bilet iptal edilmiş'
          : useDayScopedCombo
            ? 'Bu kombine bilet bu gün için zaten kullanılmış'
            : 'Bilet daha önce kullanılmış';
    return {
      status: outcome,
      message,
      ticket: {
        ...summary,
        entryCount: fresh?.entryCount ?? summary.entryCount,
        scannedAt: fresh?.scannedAt?.toISOString() ?? summary.scannedAt
      }
    };
  };

  const dayAlreadyUsed = useDayScopedCombo
    ? Boolean(
        await prisma.ticketCheckIn.findFirst({
          where: {
            ticketId: ticket.id,
            eventId: checkInEventId,
            result: 'VALID'
          },
          select: { id: true }
        })
      )
    : entryBlocked(policy, ticket.entryCount, ticket.status);

  if (dayAlreadyUsed) {
    await logCheckIn({
      ticketId: ticket.id,
      eventId: checkInEventId,
      checkedBy: input.scannerUid,
      result: 'USED',
      device: input.device,
      ipAddress: input.ipAddress,
      scannerId: input.scannerId
    });
    return {
      status: 'USED',
      message: useDayScopedCombo
        ? 'Bu kombine bilet bu gün için zaten kullanılmış'
        : 'Bilet daha önce kullanılmış',
      ticket: summary
    };
  }

  if (input.markUsed === false) {
    return {
      status: 'VALID',
      message: 'Bilet geçerli',
      ticket: summary
    };
  }

  const now = new Date();

  if (useDayScopedCombo) {
    try {
      const claimed = await prisma.$transaction(async (tx) => {
        // Okutulan seans kilit altında yeniden okunur: iptal commit olduysa giriş yok.
        const gateStatus = await lockGateEventStatus(tx, checkInEventId);
        if (gateStatus === null) return { gateMissing: true as const };
        if (isEventEntryClosed(gateStatus)) return { eventCancelled: true as const };

        // Koşullu atomik sahiplenme: yalnız VALID ve silinmemiş bilet. Token
        // okutmadan sonra değiştiyse (eşzamanlı aktarım) ya da bilet iade/iptal
        // edildiyse giriş verilmez; REFUNDED → USED üzerine yazma olmaz. Bu
        // UPDATE satırı kilitler: eşzamanlı iade sahiplenmesi (status VALID →
        // REFUNDED) bu işlem bitene kadar bekler ve sonra koşulu yeniden dener.
        const touched = await tx.purchasedTicket.updateMany({
          where: {
            id: ticket.id,
            deletedAt: null,
            status: 'VALID',
            validationToken: ticket.validationToken
          },
          data: {
            scannedAt: ticket.scannedAt ?? now,
            scannedBy: input.scannerUid
          }
        });
        if (touched.count !== 1) {
          return { stale: true as const };
        }

        const existingDay = await tx.ticketCheckIn.findFirst({
          where: {
            ticketId: ticket.id,
            eventId: checkInEventId,
            result: 'VALID'
          },
          select: { id: true }
        });
        if (existingDay) {
          return { duplicate: true as const, nextEntryCount: ticket.entryCount };
        }

        await tx.ticketCheckIn.create({
          data: {
            ticketId: ticket.id,
            eventId: checkInEventId,
            checkedBy: input.scannerUid,
            device: input.device ?? null,
            ipAddress: input.ipAddress ?? null,
            scannerId: input.scannerId ?? null,
            result: 'VALID'
          }
        });

        const validDays = await tx.ticketCheckIn.findMany({
          where: { ticketId: ticket.id, result: 'VALID' },
          select: { eventId: true }
        });
        const allDaysUsed = comboTicketFullyUsed({
          sessionEventIds,
          validCheckInEventIds: validDays.map((row) => row.eventId)
        });

        const counted = await tx.purchasedTicket.updateMany({
          where: { id: ticket.id, deletedAt: null, status: 'VALID' },
          data: {
            entryCount: { increment: 1 },
            ...(allDaysUsed ? { status: 'USED' } : {})
          }
        });
        // Satır yukarıda kilitlendi; yine de koşul tutmazsa tüm giriş geri alınır.
        if (counted.count !== 1) throw new EntryClaimLostError();

        return {
          duplicate: false as const,
          nextEntryCount: ticket.entryCount + 1,
          allDaysUsed
        };
      });

      if ('gateMissing' in claimed) {
        return { status: 'INVALID', message: 'Kapı etkinliği bulunamadı', ticket: summary };
      }
      if ('eventCancelled' in claimed) {
        return rejectEventCancelled();
      }
      if ('stale' in claimed) {
        return rejectLostClaim();
      }

      if (claimed.duplicate) {
        return {
          status: 'USED',
          message: 'Bu kombine bilet bu gün için zaten kullanılmış',
          ticket: summary
        };
      }

      const remaining = sessionEventIds.length - claimed.nextEntryCount;
      const entryLabel = claimed.allDaysUsed
        ? 'Giriş onaylandı'
        : remaining > 0
          ? `Giriş onaylandı (${claimed.nextEntryCount}. gün). Kalan konser günü: ${remaining}`
          : 'Giriş onaylandı';

      return {
        status: 'VALID',
        ticket: {
          ...summary,
          entryCount: claimed.nextEntryCount,
          scannedAt: now.toISOString()
        },
        message: entryLabel
      };
    } catch (err) {
      if (err instanceof EntryClaimLostError) {
        return rejectLostClaim();
      }
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        return {
          status: 'USED',
          message: 'Bu kombine bilet bu gün için zaten kullanılmış',
          ticket: summary
        };
      }
      throw err;
    }
  }

  const markAsUsed = policy === 'single';

  const claim = await prisma.$transaction(async (tx) => {
    // Etkinlik kilit altında yeniden okunur: iptal commit olduysa giriş yok.
    const gateStatus = await lockGateEventStatus(tx, checkInEventId);
    if (gateStatus === null) return 'gate_missing' as const;
    if (isEventEntryClosed(gateStatus)) return 'event_cancelled' as const;

    const claimed = await tx.purchasedTicket.updateMany({
      where: {
        id: ticket.id,
        deletedAt: null,
        status: 'VALID',
        // Doğrulanan token hâlâ geçerli olmalı: okutma ile aktarım aynı anda
        // gelirse aktarım token'ı yenilediği için okutma başarısız olur.
        validationToken: ticket.validationToken,
        ...(markAsUsed ? { entryCount: 0 } : {})
      },
      data: {
        entryCount: { increment: 1 },
        scannedAt: ticket.scannedAt ?? now,
        scannedBy: input.scannerUid,
        ...(markAsUsed ? { status: 'USED' } : {})
      }
    });
    return claimed.count === 1 ? ('claimed' as const) : ('lost' as const);
  });

  if (claim === 'gate_missing') {
    return { status: 'INVALID', message: 'Kapı etkinliği bulunamadı', ticket: summary };
  }
  if (claim === 'event_cancelled') {
    return rejectEventCancelled();
  }
  if (claim === 'lost') {
    return rejectLostClaim();
  }

  const nextEntryCount = ticket.entryCount + 1;

  await logCheckIn({
    ticketId: ticket.id,
    eventId: checkInEventId,
    checkedBy: input.scannerUid,
    result: 'VALID',
    device: input.device,
    ipAddress: input.ipAddress,
    scannerId: input.scannerId
  });

  const entryLabel =
    policy === 'single'
      ? 'Giriş onaylandı'
      : `Giriş onaylandı (${nextEntryCount}. giriş)`;

  return {
    status: 'VALID',
    ticket: { ...summary, entryCount: nextEntryCount, scannedAt: now.toISOString() },
    message: entryLabel
  };
}

export async function incrementTicketDownload(ticketId: string): Promise<void> {
  await ensureDbConnection();
  await prisma.purchasedTicket.update({
    where: { id: ticketId },
    data: { downloadCount: { increment: 1 } }
  });
}
