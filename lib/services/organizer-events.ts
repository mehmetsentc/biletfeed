import type { EventStatus, EventType } from '@prisma/client';
import { logAccountingAudit } from '@/lib/accounting/audit';
import {
  getOrganizerSalesReadiness,
  salesNotReadyMessage
} from '@/lib/services/organizer-sales-readiness';
import { randomUUID } from 'crypto';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { slugify, uniqueSlug } from '@/lib/utils/slug';
import {
  buildEventExtrasData,
  type OrganizerEventExtras
} from '@/lib/organizator/event-metadata';
import { parseEventSeriesMeta, sessionSlugDateSuffix } from '@/lib/organizator/event-series-meta';
import { inferTicketTypeEnum } from '@/lib/services/ticket-type-category';
import { isInvitationTicketName } from '@/lib/tickets/purchase-types';
import type { TicketTypeEnum } from '@prisma/client';

async function eventHasPriorApproval(eventId: string): Promise<boolean> {
  try {
    const rows = await prisma.$queryRaw<Array<{ approved_at: Date | null }>>`
      SELECT approved_at FROM events WHERE id = ${eventId}::uuid LIMIT 1
    `;
    return Boolean(rows[0]?.approved_at);
  } catch {
    return false;
  }
}

export interface TicketCategoryInput {
  id?: string;
  name: string;
  description?: string;
  price: number;
  capacity: number;
  /** Tek satın alımda QR / kişi sayısı (masa/loca) */
  seatsPerUnit?: number;
  showLowStockBadge?: boolean;
  /** Satışa kapalı davetiye kontenjanı */
  invitationOnly?: boolean;
}

function resolveTicketTypeCreateFields(cat: TicketCategoryInput): {
  type: TicketTypeEnum;
  invitationOnly: boolean;
  price: number;
} {
  const invitationOnly =
    Boolean(cat.invitationOnly) || isInvitationTicketName(cat.name);
  return {
    type: invitationOnly ? 'invitation' : inferTicketTypeEnum(cat.name),
    invitationOnly,
    price: invitationOnly ? 0 : cat.price
  };
}

/** Eski kayıtlarda `ad — açıklama` birleşik olabilir; alanları ayırır. */
function normalizeTicketCategoryFields(cat: TicketCategoryInput): {
  name: string;
  description: string;
} {
  const sep = ' — ';
  const rawName = cat.name.trim();
  const idx = rawName.indexOf(sep);
  const cleanName = (idx >= 0 ? rawName.slice(0, idx) : rawName).trim();
  const fromName = idx >= 0 ? rawName.slice(idx + sep.length).trim() : '';
  const fromField = cat.description?.trim() ?? '';
  return {
    name: cleanName || rawName,
    description: fromField || fromName
  };
}

export interface CreateOrganizerEventInput extends OrganizerEventExtras {
  organizerId: string;
  title: string;
  description: string;
  categorySlug: string;
  citySlug: string;
  /** Mevcut mekanı bağla — seatPlan korur */
  venueId?: string;
  venueName?: string;
  venueAddress?: string;
  startDate: Date;
  endDate: Date;
  isFree: boolean;
  price: number;
  capacity: number;
  coverImage?: string;
  gallery?: string[];
  mediaAssets?: import('@/lib/config/image-dimensions').EventMediaAssets;
  status?: EventStatus;
  eventType?: EventType;
  ticketCategories?: TicketCategoryInput[];
}

export interface EventSessionInput {
  startDate: Date;
  endDate: Date;
}

export type CreateOrganizerEventSeriesInput = Omit<
  CreateOrganizerEventInput,
  'startDate' | 'endDate' | 'seriesMeta'
> & {
  sessions: EventSessionInput[];
};

export interface UpdateOrganizerEventInput extends OrganizerEventExtras {
  organizerId: string;
  eventId: string;
  /** İptal/erteleme audit kaydı için işlemi yapan kullanıcı */
  actorUserId?: string | null;
  title?: string;
  description?: string;
  categorySlug?: string;
  citySlug?: string;
  /** Mevcut mekanı koru / seç — seatPlan kaybolmasın */
  venueId?: string;
  venueName?: string;
  venueAddress?: string;
  startDate?: Date;
  endDate?: Date;
  isFree?: boolean;
  price?: number;
  capacity?: number;
  coverImage?: string;
  gallery?: string[];
  mediaAssets?: import('@/lib/config/image-dimensions').EventMediaAssets;
  status?: EventStatus;
  ticketCategories?: TicketCategoryInput[];
}

async function resolveCityId(citySlug: string): Promise<string> {
  const city = await prisma.city.findFirst({
    where: { slug: citySlug, deletedAt: null }
  });
  if (!city) throw new Error('Şehir bulunamadı');
  return city.id;
}

async function resolveCategoryId(categorySlug: string): Promise<string> {
  const category = await prisma.category.findFirst({
    where: { slug: categorySlug, deletedAt: null }
  });
  if (!category) throw new Error('Kategori bulunamadı');
  return category.id;
}

function normalizeVenueName(name: string): string {
  return name
    .trim()
    .toLocaleLowerCase('tr-TR')
    .replace(/\s+/g, ' ');
}

/**
 * Mekanı find-or-create. Aynı şehir+isimde mevcut satırı yeniden kullanır;
 * seatPlan'a asla dokunmaz. uniqueSlug ile her seferinde yeni boş venue açmaz.
 */
async function resolveVenueId(params: {
  cityId: string;
  name?: string;
  address?: string;
  venueId?: string | null;
  /** Güncellemede mevcut bağlantı — isim aynıysa koru */
  currentVenueId?: string | null;
}): Promise<string | null> {
  if (params.venueId) {
    const byId = await prisma.venue.findFirst({
      where: { id: params.venueId, deletedAt: null },
      select: { id: true, cityId: true }
    });
    if (byId && byId.cityId === params.cityId) return byId.id;
  }

  const name = params.name?.trim();
  if (!name) return params.currentVenueId ?? null;

  if (params.currentVenueId) {
    const current = await prisma.venue.findFirst({
      where: { id: params.currentVenueId, deletedAt: null },
      select: { id: true, name: true, cityId: true }
    });
    if (
      current &&
      current.cityId === params.cityId &&
      normalizeVenueName(current.name) === normalizeVenueName(name)
    ) {
      if (params.address?.trim()) {
        await prisma.venue.update({
          where: { id: current.id },
          data: { address: params.address.trim() }
        });
      }
      return current.id;
    }
  }

  const candidates = await prisma.venue.findMany({
    where: { cityId: params.cityId, deletedAt: null },
    select: { id: true, name: true, slug: true },
    take: 500
  });
  const normalized = normalizeVenueName(name);
  const byName = candidates.find(
    (v) => normalizeVenueName(v.name) === normalized
  );
  if (byName) {
    if (params.address?.trim()) {
      await prisma.venue.update({
        where: { id: byName.id },
        data: { address: params.address.trim() }
      });
    }
    return byName.id;
  }

  const baseSlug = slugify(name) || 'mekan';
  const existingSlug = await prisma.venue.findUnique({
    where: { slug: baseSlug },
    select: { id: true, cityId: true, deletedAt: true }
  });
  if (existingSlug && !existingSlug.deletedAt && existingSlug.cityId === params.cityId) {
    return existingSlug.id;
  }

  const slug = existingSlug
    ? await uniqueSlug(name, async (s) => {
        const row = await prisma.venue.findUnique({ where: { slug: s } });
        return Boolean(row);
      })
    : baseSlug;

  const created = await prisma.venue.create({
    data: {
      slug,
      name,
      address: params.address?.trim() || name,
      cityId: params.cityId
    }
  });
  return created.id;
}

type CreateEventTxParams = {
  organizerId: string;
  title: string;
  description: string;
  categorySlug: string;
  citySlug: string;
  venueName?: string;
  venueAddress?: string;
  startDate: Date;
  endDate: Date;
  isFree: boolean;
  price: number;
  capacity: number;
  coverImage?: string;
  gallery?: string[];
  mediaAssets?: import('@/lib/config/image-dimensions').EventMediaAssets;
  status?: EventStatus;
  eventType?: EventType;
  ticketCategories?: TicketCategoryInput[];
  extras: ReturnType<typeof buildEventExtrasData>;
  cityId: string;
  categoryId: string;
  venueId: string | null;
  slugBase: string;
};

async function createEventRecord(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  params: CreateEventTxParams
) {
  const price = params.isFree ? 0 : params.price;
  const now = new Date();

  const slug = await uniqueSlug(params.slugBase, async (s) => {
    const row = await tx.event.findUnique({ where: { slug: s } });
    return Boolean(row);
  });

  return tx.event.create({
    data: {
      slug,
      title: params.title.trim(),
      description: params.description.trim(),
      shortDescription: params.description.trim().slice(0, 160),
      organizerId: params.organizerId,
      cityId: params.cityId,
      categoryId: params.categoryId,
      venueId: params.venueId,
      coverImage:
        params.coverImage?.trim() ||
        'https://images.unsplash.com/photo-1540039155733-5bb30b53aa14?w=1200',
      gallery: (params.gallery ?? []).filter((u) => u.startsWith('http')).slice(0, 4),
      mediaAssets: params.mediaAssets ?? {},
      startDate: params.startDate,
      endDate: params.endDate,
      status: params.status || 'draft',
      eventType: params.eventType || 'other',
      isFree: params.isFree,
      basePrice: price,
      capacity: params.capacity,
      listingType: 'internal',
      tags: params.extras.tags,
      rules: params.extras.rules,
      faqs: params.extras.faqs,
      seo: params.extras.seo,
      isOnline: params.extras.isOnline,
      onlineUrl: params.extras.onlineUrl,
      ticketTypes: {
        create: (params.ticketCategories && params.ticketCategories.length > 0
          ? params.ticketCategories.map((cat) => {
              const { name, description } = normalizeTicketCategoryFields(cat);
              const fields = resolveTicketTypeCreateFields({ ...cat, name });
              return {
                name,
                description,
                type: fields.type,
                invitationOnly: fields.invitationOnly,
                price: params.isFree || fields.invitationOnly ? 0 : fields.price,
                currency: 'TRY',
                quantity: cat.capacity,
                sold: 0,
                capacity: cat.capacity,
                seatsPerUnit: Math.max(1, cat.seatsPerUnit ?? 1),
                saleStartDate: now,
                saleEndDate: params.startDate,
                status: 'active' as const,
                showLowStockBadge: cat.showLowStockBadge ?? false
              };
            })
          : [
              {
                name: 'Genel Giriş',
                type: 'general' as const,
                price,
                currency: 'TRY',
                quantity: params.capacity,
                sold: 0,
                capacity: params.capacity,
                saleStartDate: now,
                saleEndDate: params.startDate,
                status: 'active' as const
              }
            ])
      }
    },
    include: {
      city: true,
      venue: true,
      category: true,
      ticketTypes: true
    }
  });
}

export async function createOrganizerEvent(input: CreateOrganizerEventInput) {
  await ensureDbConnection();

  if (input.status === 'published') {
    throw new Error('Etkinlikleri doğrudan yayınlayamazsınız. Onaya gönderin.');
  }

  const [cityId, categoryId] = await Promise.all([
    resolveCityId(input.citySlug),
    resolveCategoryId(input.categorySlug)
  ]);

  const venueId = await resolveVenueId({
    cityId,
    name: input.venueName,
    address: input.venueAddress,
    venueId: input.venueId
  });

  const price = input.isFree ? 0 : input.price;
  const extras = buildEventExtrasData(input);

  return prisma.$transaction(async (tx) => {
    return createEventRecord(tx, {
      organizerId: input.organizerId,
      title: input.title,
      description: input.description,
      categorySlug: input.categorySlug,
      citySlug: input.citySlug,
      venueName: input.venueName,
      venueAddress: input.venueAddress,
      startDate: input.startDate,
      endDate: input.endDate,
      isFree: input.isFree,
      price,
      capacity: input.capacity,
      coverImage: input.coverImage,
      gallery: input.gallery,
      mediaAssets: input.mediaAssets,
      status: input.status,
      eventType: input.eventType,
      ticketCategories: input.ticketCategories,
      extras,
      cityId,
      categoryId,
      venueId,
      slugBase: input.title
    });
  });
}

export async function createOrganizerEventSeries(input: CreateOrganizerEventSeriesInput) {
  await ensureDbConnection();

  if (input.status === 'published') {
    throw new Error('Etkinlikleri doğrudan yayınlayamazsınız. Onaya gönderin.');
  }

  if (input.sessions.length < 2) {
    throw new Error('Tekrarlayan etkinlik için en az iki seans gerekli.');
  }

  const [cityId, categoryId] = await Promise.all([
    resolveCityId(input.citySlug),
    resolveCategoryId(input.categorySlug)
  ]);

  const venueId = await resolveVenueId({
    cityId,
    name: input.venueName,
    address: input.venueAddress,
    venueId: input.venueId
  });

  const price = input.isFree ? 0 : input.price;
  const seriesId = randomUUID();
  const sessionCount = input.sessions.length;

  return prisma.$transaction(async (tx) => {
    const events = [];

    for (let i = 0; i < input.sessions.length; i++) {
      const session = input.sessions[i];
      const extras = buildEventExtrasData({
        ...input,
        seriesMeta: {
          seriesId,
          sessionIndex: i + 1,
          sessionCount
        }
      });

      const event = await createEventRecord(tx, {
        organizerId: input.organizerId,
        title: input.title,
        description: input.description,
        categorySlug: input.categorySlug,
        citySlug: input.citySlug,
        venueName: input.venueName,
        venueAddress: input.venueAddress,
        startDate: session.startDate,
        endDate: session.endDate,
        isFree: input.isFree,
        price,
        capacity: input.capacity,
        coverImage: input.coverImage,
        gallery: input.gallery,
        mediaAssets: input.mediaAssets,
        status: input.status,
        eventType: input.eventType,
        ticketCategories: input.ticketCategories,
        extras,
        cityId,
        categoryId,
        venueId,
        slugBase: `${input.title} ${sessionSlugDateSuffix(session.startDate)}`
      });

      events.push(event);
    }

    return events;
  });
}

export async function updateOrganizerEvent(input: UpdateOrganizerEventInput) {
  await ensureDbConnection();

  const event = await prisma.event.findFirst({
    where: {
      id: input.eventId,
      organizerId: input.organizerId,
      deletedAt: null
    },
    include: {
      ticketTypes: { where: { deletedAt: null } }
    }
  });

  if (!event) throw new Error('Etkinlik bulunamadı');

  if (input.status === 'published') {
    if (!(await eventHasPriorApproval(input.eventId))) {
      throw new Error('Etkinlikleri doğrudan yayınlayamazsınız. Onaya gönderin.');
    }
  }

  const cityId = input.citySlug
    ? await resolveCityId(input.citySlug)
    : event.cityId;
  const categoryId = input.categorySlug
    ? await resolveCategoryId(input.categorySlug)
    : event.categoryId;

  let venueId = event.venueId;
  if (input.venueId !== undefined || input.venueName !== undefined) {
    venueId = await resolveVenueId({
      cityId,
      name: input.venueName,
      address: input.venueAddress,
      venueId: input.venueId,
      currentVenueId: event.venueId
    });
  }

  const now = new Date();

  const extrasData: Record<string, unknown> = {};
  if (input.tags !== undefined) extrasData.tags = input.tags;
  if (input.rules !== undefined) extrasData.rules = input.rules.trim();
  if (input.isOnline !== undefined) extrasData.isOnline = input.isOnline;
  if (input.onlineUrl !== undefined) extrasData.onlineUrl = input.onlineUrl?.trim() || null;
  if (input.attendeeQuestions !== undefined) extrasData.faqs = input.attendeeQuestions;

  const hasSeoUpdate =
    input.performers !== undefined ||
    input.preventQuestionCopy !== undefined ||
    input.accessPassword !== undefined ||
    input.hiddenFromSearch !== undefined ||
    input.venueMapUrl !== undefined ||
    input.organizerTermsAccepted;

  if (hasSeoUpdate) {
    const built = buildEventExtrasData({
      performers: input.performers,
      preventQuestionCopy: input.preventQuestionCopy,
      accessPassword: input.accessPassword,
      hiddenFromSearch: input.hiddenFromSearch,
      venueDetail: input.venueDetail,
      venueMapUrl: input.venueMapUrl,
      rules: input.rules,
      organizerTermsAccepted: input.organizerTermsAccepted
    });
    const existingSeo =
      typeof event.seo === 'object' && event.seo !== null && !Array.isArray(event.seo)
        ? (event.seo as Record<string, unknown>)
        : {};
    extrasData.seo = { ...existingSeo, ...built.seo };
  }

  // Ücretsiz/ücretli geçiş: yayında veya onaylı bir etkinliğe sonradan ücretli bilet
  // eklenmesi onay adımını atlamasın — organizatör satışa hazır değilse reddedilir.
  const hadPaidTickets = event.ticketTypes.some((t) => t.price > 0 && !t.invitationOnly);
  const willHavePaidTickets =
    input.ticketCategories !== undefined
      ? !(input.isFree ?? event.isFree) &&
        input.ticketCategories.some((cat) => {
          const fields = resolveTicketTypeCreateFields({ ...cat, name: cat.name ?? '' });
          return !fields.invitationOnly && fields.price > 0;
        })
      : hadPaidTickets;
  const targetStatus = input.status ?? event.status;
  if (!hadPaidTickets && willHavePaidTickets && targetStatus === 'published') {
    const readiness = await getOrganizerSalesReadiness(input.organizerId);
    if (!readiness.ready) throw new Error(salesNotReadyMessage(readiness.missing));
  }

  const dateChanged =
    (input.startDate && input.startDate.getTime() !== event.startDate.getTime()) ||
    (input.endDate && input.endDate.getTime() !== event.endDate.getTime());

  const result = await prisma.$transaction(async (tx) => {
    const updated = await tx.event.update({
      where: { id: input.eventId },
      data: {
        ...(input.title && { title: input.title.trim() }),
        ...(input.description && {
          description: input.description.trim(),
          shortDescription: input.description.trim().slice(0, 160)
        }),
        ...(input.startDate && { startDate: input.startDate }),
        ...(input.endDate && { endDate: input.endDate }),
        ...(input.isFree !== undefined && { isFree: input.isFree }),
        ...(input.price !== undefined && { basePrice: input.isFree ? 0 : input.price }),
        ...(input.capacity !== undefined && { capacity: input.capacity }),
        ...(input.coverImage && { coverImage: input.coverImage }),
        ...(input.gallery !== undefined && {
          gallery: input.gallery.filter((u) => u.startsWith('http')).slice(0, 4)
        }),
        ...(input.mediaAssets !== undefined && { mediaAssets: input.mediaAssets }),
        ...(input.status && { status: input.status }),
        ...extrasData,
        cityId,
        categoryId,
        venueId
      }
    });

    if (input.ticketCategories) {
      const keptIds = new Set<string>();

      for (const cat of input.ticketCategories) {
        const { name: ticketName, description: ticketDescription } =
          normalizeTicketCategoryFields(cat);
        const fields = resolveTicketTypeCreateFields({ ...cat, name: ticketName });
        const price =
          (input.isFree ?? event.isFree) || fields.invitationOnly ? 0 : fields.price;

        if (cat.id) {
          const existing = event.ticketTypes.find((t) => t.id === cat.id);
          if (!existing) continue;

          if (cat.capacity < existing.sold) {
            throw new Error(
              `"${ticketName}" kontenjanı satılan bilet sayısından (${existing.sold}) az olamaz`
            );
          }

          await tx.ticketType.update({
            where: { id: cat.id },
            data: {
              name: ticketName,
              description: ticketDescription,
              price,
              capacity: cat.capacity,
              quantity: cat.capacity,
              seatsPerUnit: Math.max(1, cat.seatsPerUnit ?? 1),
              type: fields.type,
              invitationOnly: fields.invitationOnly,
              showLowStockBadge: cat.showLowStockBadge ?? false
            }
          });
          keptIds.add(cat.id);
        } else {
          const created = await tx.ticketType.create({
            data: {
              eventId: input.eventId,
              name: ticketName,
              description: ticketDescription,
              type: fields.type,
              invitationOnly: fields.invitationOnly,
              price,
              currency: 'TRY',
              quantity: cat.capacity,
              sold: 0,
              capacity: cat.capacity,
              seatsPerUnit: Math.max(1, cat.seatsPerUnit ?? 1),
              saleStartDate: now,
              saleEndDate: input.endDate ?? event.endDate,
              status: 'active',
              showLowStockBadge: cat.showLowStockBadge ?? false
            }
          });
          keptIds.add(created.id);
        }
      }

      for (const ticket of event.ticketTypes) {
        if (keptIds.has(ticket.id) || ticket.sold > 0) continue;
        await tx.ticketType.update({
          where: { id: ticket.id },
          data: { deletedAt: now, status: 'paused' }
        });
      }
    }

    return tx.event.findUniqueOrThrow({
      where: { id: updated.id },
      include: {
        city: true,
        venue: true,
        category: true,
        ticketTypes: { where: { deletedAt: null } }
      }
    });
  });

  await recordEventScheduleChange({
    eventId: input.eventId,
    actorUserId: input.actorUserId ?? null,
    before: { status: event.status, startDate: event.startDate, endDate: event.endDate },
    after: { status: result.status, startDate: result.startDate, endDate: result.endDate },
    dateChanged: Boolean(dateChanged)
  });

  return result;
}

type ScheduleSnapshot = { status: string; startDate: Date; endDate: Date };

/**
 * İptal ve erteleme izlenebilirliği (migration yok): satılmış bileti olan
 * etkinlikte iptal ya da tarih değişikliği denetim kaydına yazılır; tarih
 * değişikliğinde önceki tarih etkinlik `seo.scheduleHistory` alanında saklanır ve
 * etkinlik sayfasında müşteriye eski/yeni tarih olarak gösterilir.
 * Müşteri bildirimi ve iade otomatik başlatılmaz (manuel prosedür).
 */
export async function recordEventScheduleChange(params: {
  eventId: string;
  actorUserId: string | null;
  before: ScheduleSnapshot;
  after: ScheduleSnapshot;
  dateChanged: boolean;
}) {
  const cancelled = params.before.status !== 'cancelled' && params.after.status === 'cancelled';
  if (!cancelled && !params.dateChanged) return;

  const [paidOrders, activeTickets] = await Promise.all([
    prisma.order.count({ where: { eventId: params.eventId, status: 'paid' } }),
    prisma.purchasedTicket.count({
      where: { eventId: params.eventId, deletedAt: null, status: { in: ['VALID', 'USED'] } }
    })
  ]);
  if (paidOrders === 0 && activeTickets === 0) return;

  if (params.dateChanged) {
    const row = await prisma.event.findUnique({ where: { id: params.eventId }, select: { seo: true } });
    const seo =
      row?.seo && typeof row.seo === 'object' && !Array.isArray(row.seo)
        ? (row.seo as Record<string, unknown>)
        : {};
    const history = Array.isArray(seo.scheduleHistory) ? seo.scheduleHistory : [];
    await prisma.event.update({
      where: { id: params.eventId },
      data: {
        seo: {
          ...seo,
          scheduleHistory: [
            ...history,
            {
              fromStart: params.before.startDate.toISOString(),
              fromEnd: params.before.endDate.toISOString(),
              toStart: params.after.startDate.toISOString(),
              toEnd: params.after.endDate.toISOString(),
              changedAt: new Date().toISOString()
            }
          ].slice(-10)
        }
      }
    });
  }

  await logAccountingAudit({
    action: cancelled ? 'event.cancelled' : 'event.rescheduled',
    entityType: 'event',
    entityId: params.eventId,
    actorId: params.actorUserId,
    before: { ...params.before, paidOrders, activeTickets },
    after: params.after
  });
}

export async function updateOrganizerEventStatus(
  organizerId: string,
  eventId: string,
  status: EventStatus,
  actorUserId?: string | null
) {
  await ensureDbConnection();
  const event = await prisma.event.findFirst({
    where: { id: eventId, organizerId, deletedAt: null }
  });
  if (!event) throw new Error('Etkinlik bulunamadı');

  if (status === 'published') {
    if (!(await eventHasPriorApproval(eventId))) {
      throw new Error('Etkinlikleri doğrudan yayınlayamazsınız. Onaya gönderin.');
    }
  }

  const series = parseEventSeriesMeta(event.seo);
  if (
    series?.seriesId &&
    (status === 'pending' ||
      status === 'draft' ||
      status === 'cancelled' ||
      status === 'published')
  ) {
    const siblings = await prisma.event.findMany({
      where: {
        organizerId,
        deletedAt: null,
        seo: { path: ['seriesId'], equals: series.seriesId }
      },
      select: { id: true, status: true, startDate: true, endDate: true }
    });
    await prisma.event.updateMany({
      where: { id: { in: siblings.map((e) => e.id) } },
      data: { status }
    });
    for (const sibling of siblings) {
      await recordEventScheduleChange({
        eventId: sibling.id,
        actorUserId: actorUserId ?? null,
        before: sibling,
        after: { ...sibling, status },
        dateChanged: false
      });
    }
    return prisma.event.findFirstOrThrow({
      where: { id: eventId, organizerId, deletedAt: null }
    });
  }

  const updated = await prisma.event.update({
    where: { id: eventId },
    data: { status }
  });
  await recordEventScheduleChange({
    eventId,
    actorUserId: actorUserId ?? null,
    before: event,
    after: updated,
    dateChanged: false
  });
  return updated;
}

export async function listOrganizerEventsDetailed(organizerId: string) {
  await ensureDbConnection();

  const events = await prisma.event.findMany({
    where: { organizerId, deletedAt: null },
    include: {
      city: true,
      venue: true,
      category: true,
      ticketTypes: {
        where: { deletedAt: null },
        select: { sold: true, capacity: true, quantity: true }
      },
      _count: { select: { purchasedTickets: true, orders: true } }
    },
    orderBy: { startDate: 'desc' }
  });

  return events.map((event) => {
    const ticketCapacity = event.ticketTypes.reduce(
      (sum, t) => sum + (t.capacity || t.quantity),
      0
    );
    const ticketSold = event.ticketTypes.reduce((sum, t) => sum + t.sold, 0);

    return {
      ...event,
      ticketCapacity,
      ticketSold,
      displayId: event.id.replace(/-/g, '').slice(0, 5).toUpperCase()
    };
  });
}

