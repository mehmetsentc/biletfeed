import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { extractSeatUnitId } from '@/lib/tickets/seat-label';
import { isComboTicketName } from '@/lib/tickets/purchase-types';
import { loadSeriesSessionTargets } from '@/lib/tickets/combo-sessions';
import { FulfillmentError } from '@/lib/payments/fulfillment-errors';

export function normalizeSeatUnitId(id: string): string {
  return id.trim().toUpperCase();
}

export function parseSeatsProviderRef(ref: string | null | undefined): string[] {
  if (!ref?.startsWith('seats:')) return [];
  return [
    ...new Set(
      ref
        .slice(6)
        .split(',')
        .map((s) => normalizeSeatUnitId(s))
        .filter(Boolean)
    )
  ];
}

export async function createSeatHoldsForOrder(
  tx: Prisma.TransactionClient,
  params: {
    eventId: string;
    orderId: string;
    seatUnitIds: string[];
    expiresAt: Date;
  }
): Promise<void> {
  const seats = [
    ...new Set(params.seatUnitIds.map(normalizeSeatUnitId).filter(Boolean))
  ];
  if (seats.length === 0) return;

  const now = new Date();
  // Unique (eventId, seatUnitId) süreye bakmaz — dolmuş kilitleri önce sil,
  // yoksa harita boş görünür ama checkout P2002 ile düşer.
  await tx.seatHold.deleteMany({
    where: {
      eventId: params.eventId,
      seatUnitId: { in: seats },
      expiresAt: { lte: now }
    }
  });

  try {
    await tx.seatHold.createMany({
      data: seats.map((seatUnitId) => ({
        id: randomUUID(),
        eventId: params.eventId,
        orderId: params.orderId,
        seatUnitId,
        expiresAt: params.expiresAt
      }))
    });
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === 'P2002'
    ) {
      throw new Error(
        'Seçilen koltuk(lar) az önce rezerve edildi. Lütfen başka koltuk seçin.'
      );
    }
    throw err;
  }
}

export async function releaseSeatHoldsForOrders(
  tx: Prisma.TransactionClient,
  orderIds: string[]
): Promise<void> {
  if (orderIds.length === 0) return;
  await tx.seatHold.deleteMany({ where: { orderId: { in: orderIds } } });
}

export async function getHeldSeatUnitIds(eventId: string): Promise<string[]> {
  await ensureDbConnection();
  const holds = await prisma.seatHold.findMany({
    where: { eventId, expiresAt: { gt: new Date() } },
    select: { seatUnitId: true },
    take: 20000
  });
  return holds.map((h) => normalizeSeatUnitId(h.seatUnitId));
}

export async function getSoldAndHeldSeatUnitIds(eventId: string): Promise<string[]> {
  await ensureDbConnection();
  const sessions = await loadSeriesSessionTargets(prisma, eventId);
  const sessionIds =
    sessions.length >= 2 ? sessions.map((session) => session.eventId) : [eventId];
  const [tickets, held] = await Promise.all([
    prisma.purchasedTicket.findMany({
      where: {
        eventId: { in: sessionIds },
        status: { in: ['VALID', 'USED'] },
        deletedAt: null
      },
      select: {
        eventId: true,
        attendeeName: true,
        seatUnitId: true,
        ticketType: { select: { name: true } }
      },
      take: 20000
    }),
    getHeldSeatUnitIds(eventId)
  ]);
  const ids = new Set<string>(held);
  for (const t of tickets) {
    if (t.eventId !== eventId && !isComboTicketName(t.ticketType.name)) {
      continue;
    }
    const id = extractSeatUnitId({
      seatUnitId: t.seatUnitId,
      attendeeName: t.attendeeName
    });
    if (id) ids.add(normalizeSeatUnitId(id));
  }
  return [...ids];
}

export async function assertSeatFreeInTx(
  tx: Prisma.TransactionClient,
  params: {
    eventId: string;
    seatUnitId: string;
    orderId?: string;
  }
): Promise<void> {
  const seatUnitId = normalizeSeatUnitId(params.seatUnitId);
  if (!seatUnitId) return;

  const clash = await tx.purchasedTicket.findFirst({
    where: {
      eventId: params.eventId,
      deletedAt: null,
      status: { in: ['VALID', 'USED'] },
      seatUnitId: { equals: seatUnitId, mode: 'insensitive' }
    },
    select: { id: true }
  });
  if (clash) {
    throw new FulfillmentError('seat_sold', `Koltuk ${seatUnitId} az önce satıldı`);
  }

  const hold = await tx.seatHold.findFirst({
    where: {
      eventId: params.eventId,
      seatUnitId,
      expiresAt: { gt: new Date() },
      ...(params.orderId ? { orderId: { not: params.orderId } } : {})
    },
    select: { id: true }
  });
  if (hold) {
    throw new FulfillmentError(
      'seat_held',
      `Koltuk ${seatUnitId} şu an başka bir siparişte rezerve`
    );
  }
}
