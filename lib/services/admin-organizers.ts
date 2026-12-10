import type { Prisma } from '@prisma/client';
import { prisma, ensureDbConnection, isDatabaseConfigured } from '@/lib/db/prisma';
import { pageWindow } from '@/lib/admin/list-params';

/**
 * Admin organizatör listesi ve detayı — salt okunur sorgular. Durum,
 * doğrulama ve komisyon yazmaları mevcut PATCH ucunda (organizers.manage).
 */
export const ORGANIZER_STATUS_VALUES = ['pending', 'approved', 'suspended'] as const;
export const ORGANIZER_VERIFIED_VALUES = ['evet', 'hayir'] as const;
export const ORGANIZER_SORT_VALUES = ['yeni', 'eski', 'ad', 'etkinlik'] as const;

export type OrganizerListFilters = {
  q?: string;
  status?: (typeof ORGANIZER_STATUS_VALUES)[number];
  verified?: (typeof ORGANIZER_VERIFIED_VALUES)[number];
  sort?: (typeof ORGANIZER_SORT_VALUES)[number];
  page: number;
  /** E-postayla arama yalnız hassas yetkide */
  searchEmail: boolean;
};

export function buildOrganizerWhere(f: OrganizerListFilters): Prisma.OrganizerWhereInput {
  const and: Prisma.OrganizerWhereInput[] = [{ deletedAt: null }];
  if (f.status) and.push({ status: f.status });
  if (f.verified) and.push({ verified: f.verified === 'evet' });
  if (f.q) {
    and.push({
      OR: [
        { name: { contains: f.q, mode: 'insensitive' } },
        { slug: { contains: f.q, mode: 'insensitive' } },
        ...(f.searchEmail ? [{ owner: { email: { contains: f.q, mode: 'insensitive' as const } } }] : [])
      ]
    });
  }
  return { AND: and };
}

const ORDER_BY: Record<(typeof ORGANIZER_SORT_VALUES)[number], Prisma.OrganizerOrderByWithRelationInput> = {
  yeni: { createdAt: 'desc' },
  eski: { createdAt: 'asc' },
  ad: { name: 'asc' },
  etkinlik: { events: { _count: 'desc' } }
};

export async function listAdminOrganizers(f: OrganizerListFilters) {
  if (!isDatabaseConfigured()) return { ok: false as const };
  try {
    await ensureDbConnection();
    const where = buildOrganizerWhere(f);
    const now = new Date();
    const [rows, total, grouped] = await Promise.all([
      prisma.organizer.findMany({
        where,
        orderBy: ORDER_BY[f.sort ?? 'yeni'],
        ...pageWindow(f.page),
        select: {
          id: true,
          slug: true,
          name: true,
          logo: true,
          status: true,
          verified: true,
          commissionRate: true,
          followerCount: true,
          createdAt: true,
          owner: { select: { email: true, displayName: true } },
          billingProfiles: { where: { deletedAt: null }, select: { id: true }, take: 1 },
          _count: {
            select: {
              events: { where: { deletedAt: null } }
            }
          }
        }
      }),
      prisma.organizer.count({ where }),
      prisma.organizer.groupBy({ by: ['status'], where: { deletedAt: null }, _count: { _all: true } })
    ]);
    const ids = rows.map((r) => r.id);
    const active = ids.length
      ? await prisma.event.groupBy({
          by: ['organizerId'],
          where: { organizerId: { in: ids }, deletedAt: null, status: 'published', endDate: { gte: now } },
          _count: { _all: true }
        })
      : [];
    const activeBy = new Map(active.map((a) => [a.organizerId, a._count._all]));
    const statusCounts: Record<string, number> = {};
    for (const g of grouped) statusCounts[g.status] = g._count._all;
    return {
      ok: true as const,
      total,
      statusCounts,
      rows: rows.map((r) => ({ ...r, activeEventCount: activeBy.get(r.id) ?? 0, hasCompanyProfile: r.billingProfiles.length > 0 }))
    };
  } catch (error) {
    console.error('[admin] listAdminOrganizers failed:', error);
    return { ok: false as const };
  }
}

export async function getAdminOrganizerDetail(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id) || !isDatabaseConfigured()) return null;
  await ensureDbConnection();
  const now = new Date();
  const organizer = await prisma.organizer.findFirst({
    where: { id, deletedAt: null },
    select: {
      id: true,
      slug: true,
      name: true,
      description: true,
      logo: true,
      coverImage: true,
      status: true,
      verified: true,
      commissionRate: true,
      followerCount: true,
      socialLinks: true,
      contactEmail: true,
      contactPhone: true,
      accountHolderName: true,
      createdAt: true,
      updatedAt: true,
      owner: { select: { id: true, email: true, displayName: true, role: true, createdAt: true } },
      billingProfiles: {
        where: { deletedAt: null },
        orderBy: { createdAt: 'asc' },
        select: { id: true, label: true, iban: true, currency: true, companyLegalName: true, taxOffice: true, taxNumber: true, invoiceAddress: true, createdAt: true }
      }
    }
  });
  if (!organizer) return null;

  const [eventCounts, activeEvents, events, gateCodes, payoutGroups, support] = await Promise.all([
    prisma.event.groupBy({ by: ['status'], where: { organizerId: id, deletedAt: null }, _count: { _all: true } }),
    prisma.event.count({ where: { organizerId: id, deletedAt: null, status: 'published', endDate: { gte: now } } }),
    prisma.event.findMany({
      where: { organizerId: id, deletedAt: null },
      orderBy: { startDate: 'desc' },
      take: 50,
      select: { id: true, title: true, slug: true, status: true, startDate: true, listingType: true, city: { select: { name: true } } }
    }),
    prisma.scannerGateCode.findMany({
      where: { organizerId: id, expiresAt: { gte: now } },
      orderBy: { expiresAt: 'desc' },
      take: 50,
      select: { id: true, email: true, role: true, expiresAt: true, createdAt: true, eventId: true }
    }),
    prisma.organizerPayout.groupBy({
      by: ['status'],
      where: { organizerId: id },
      _count: { _all: true },
      _sum: { grossAmount: true, commissionAmount: true, netAmount: true }
    }),
    prisma.organizerSupportTicket.findMany({
      where: { organizerId: id, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true, subject: true, status: true, createdAt: true, updatedAt: true }
    })
  ]);

  const statusCounts: Record<string, number> = {};
  for (const g of eventCounts) statusCounts[g.status] = g._count._all;
  return {
    organizer,
    eventStatusCounts: statusCounts,
    eventTotal: Object.values(statusCounts).reduce((a, b) => a + b, 0),
    activeEvents,
    events,
    gateCodes,
    payouts: payoutGroups.map((p) => ({
      status: p.status,
      count: p._count._all,
      gross: p._sum.grossAmount ?? 0,
      commission: p._sum.commissionAmount ?? 0,
      net: p._sum.netAmount ?? 0
    })),
    support
  };
}
