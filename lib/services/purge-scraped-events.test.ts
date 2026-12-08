import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => [] as string[]);
const data = vi.hoisted(() => ({
  events: [] as Array<{ id: string; externalPlatform: string | null }>,
  orderEvents: [] as string[],
  ticketEvents: [] as string[],
  checkInEvents: [] as string[],
  itemEvents: [] as string[],
  lastFindWhere: null as unknown
}));

function model(name: string, extra: Record<string, unknown> = {}) {
  const rec = (op: string) => vi.fn(async (...args: unknown[]) => {
    calls.push(`${name}.${op}`);
    return (extra[op] as ((...a: unknown[]) => unknown) | undefined)?.(...args) ?? { count: 0 };
  });
  return {
    deleteMany: rec('deleteMany'),
    delete: rec('delete'),
    updateMany: rec('updateMany'),
    count: vi.fn(async () => 0),
    groupBy: vi.fn(async () => (extra.groupBy as () => unknown)?.() ?? []),
    findMany: vi.fn(async (a: unknown) => (extra.findMany as (a: unknown) => unknown)?.(a) ?? [])
  };
}

vi.mock('@/lib/db/prisma', () => {
  const db: Record<string, unknown> = {
    event: model('event', { findMany: (a: unknown) => { data.lastFindWhere = a; return data.events; } }),
    order: model('order', { groupBy: () => data.orderEvents.map((eventId) => ({ eventId })) }),
    purchasedTicket: model('purchasedTicket', { groupBy: () => data.ticketEvents.map((eventId) => ({ eventId })) }),
    ticketCheckIn: model('ticketCheckIn', { groupBy: () => data.checkInEvents.map((eventId) => ({ eventId })) }),
    ticketType: model('ticketType', { findMany: () => data.itemEvents.map((eventId) => ({ eventId })) }),
    feedPost: model('feedPost'),
    review: model('review'),
    favorite: model('favorite'),
    coupon: model('coupon'),
    transaction: model('transaction'),
    invoice: model('invoice'),
    invoiceLine: model('invoiceLine'),
    revenueRecognition: model('revenueRecognition'),
    paymentReconciliation: model('paymentReconciliation'),
    organizerPayout: model('organizerPayout'),
    orderItem: model('orderItem'),
    eventInvitation: model('eventInvitation'),
    accountingAuditLog: model('accountingAuditLog')
  };
  db.$transaction = vi.fn(async (fn: (tx: unknown) => unknown) => fn(db));
  return { prisma: db, ensureDbConnection: vi.fn(async () => undefined) };
});
vi.mock('@/lib/services/event-counts', () => ({ syncCityAndCategoryEventCounts: vi.fn(async () => undefined) }));

import { partitionEventsForPurge, purgeScrapedEvents } from '@/lib/services/purge-scraped-events';

const FINANCIAL = [
  'order', 'purchasedTicket', 'transaction', 'invoice', 'invoiceLine', 'revenueRecognition',
  'paymentReconciliation', 'organizerPayout', 'orderItem', 'ticketCheckIn', 'eventInvitation',
  'accountingAuditLog'
];

beforeEach(() => {
  calls.length = 0;
  data.events = [
    { id: 'clean', externalPlatform: 'BILETIX' },
    { id: 'sold', externalPlatform: 'BILETIX' },
    { id: 'scanned', externalPlatform: 'BUBILET' },
    { id: 'item', externalPlatform: null }
  ];
  data.orderEvents = ['sold'];
  data.ticketEvents = ['sold'];
  data.checkInEvents = ['scanned'];
  data.itemEvents = ['item'];
});

describe('purgeScrapedEvents — finansal veri korunur', () => {
  it('partition: korunanlar arşive, diğerleri silmeye', () => {
    expect(partitionEventsForPurge(['a', 'b', 'c'], ['b'])).toEqual({ deletable: ['a', 'c'], archive: ['b'] });
  });

  it('sipariş/bilet/kapı kaydı/sipariş kalemi olan etkinlik silinmez, arşivlenir', async () => {
    const r = await purgeScrapedEvents();
    expect(r).toMatchObject({ deleted: 1, archived: 3, ordersRemoved: 0 });
    const { prisma } = await import('@/lib/db/prisma');
    const ev = prisma.event as unknown as { deleteMany: { mock: { calls: Array<[{ where: { id: { in: string[] } } }]> } }; updateMany: { mock: { calls: Array<[{ where: { id: { in: string[] } } }]> } } };
    expect(ev.deleteMany.mock.calls[0]![0].where.id.in).toEqual(['clean']);
    expect(ev.updateMany.mock.calls[0]![0].where.id.in.sort()).toEqual(['item', 'scanned', 'sold']);
  });

  it('sipariş, bilet, ödeme, fatura, gelir, kapı ve audit tablolarına hiçbir silme yapılmaz', async () => {
    await purgeScrapedEvents();
    const forbidden = calls.filter((c) => FINANCIAL.some((m) => c === `${m}.deleteMany` || c === `${m}.delete`));
    expect(forbidden).toEqual([]);
  });

  it('yalnızca harici etkinlikler hedeflenir (BUBILET filtresi dahil)', async () => {
    await purgeScrapedEvents({ externalPlatform: 'BUBILET' });
    expect(data.lastFindWhere).toMatchObject({ where: { externalPlatform: 'BUBILET', listingType: 'external' } });
  });
});
