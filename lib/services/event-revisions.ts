/**
 * Onaylı etkinlik düzenlemelerinin moderasyonu (GÖREV 06.4).
 *
 * Veri modeli değişmedi: bekleyen revizyon ve denetim izi `events.seo` JSON alanında
 * (`pendingRevision`, `moderationLog`). Canlı satır yeni onaya kadar eski (onaylı) sürümü
 * gösterir. Kurallar saf modülde: `lib/events/edit-moderation.ts`.
 */
import type { Prisma } from '@prisma/client';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import {
  affectsTicketHolders,
  appendModerationLog,
  classifyEventEdit,
  editModerationMode,
  mergeRevision,
  readPendingRevision,
  SIGNIFICANT_FIELD_LABELS,
  splitEventPatch,
  type EventEditPatch,
  type EventEditSnapshot,
  type PendingRevision,
  type SignificantField
} from '@/lib/events/edit-moderation';
import { listingModeFromTags } from '@/lib/events/listing-mode';
import { parseEventSeriesMeta } from '@/lib/organizator/event-series-meta';
import { updateOrganizerEvent } from '@/lib/services/organizer-events';
import { setEventArtists } from '@/lib/services/artist';

type SeoObject = Record<string, unknown>;
const seoObject = (seo: unknown): SeoObject =>
  seo && typeof seo === 'object' && !Array.isArray(seo) ? { ...(seo as SeoObject) } : {};

const eventForModeration = {
  id: true,
  organizerId: true,
  status: true,
  approvedAt: true,
  title: true,
  description: true,
  venueId: true,
  startDate: true,
  endDate: true,
  externalUrl: true,
  tags: true,
  isFree: true,
  isOnline: true,
  onlineUrl: true,
  coverImage: true,
  gallery: true,
  mediaAssets: true,
  seo: true,
  city: { select: { slug: true } },
  category: { select: { slug: true } },
  venue: { select: { name: true, address: true } },
  artists: { select: { artist: { select: { id: true, name: true } } } }
} satisfies Prisma.EventSelect;

type ModerationEvent = Prisma.EventGetPayload<{ select: typeof eventForModeration }>;

async function seriesSessions(event: ModerationEvent) {
  const series = parseEventSeriesMeta(event.seo);
  if (!series?.seriesId) return undefined;
  const rows = await prisma.event.findMany({
    where: { organizerId: event.organizerId, deletedAt: null, seo: { path: ['seriesId'], equals: series.seriesId } },
    select: { id: true, startDate: true, endDate: true },
    orderBy: { startDate: 'asc' }
  });
  return rows.map((r) => ({ eventId: r.id, startDate: r.startDate, endDate: r.endDate }));
}

export async function buildEditSnapshot(event: ModerationEvent): Promise<EventEditSnapshot> {
  const seo = seoObject(event.seo);
  const seoPerformers = Array.isArray(seo.performers) ? (seo.performers as Array<{ name: string }>) : [];
  const performers = seoPerformers.length
    ? seoPerformers.map((p) => ({ name: p.name }))
    : event.artists.map((a) => ({ name: a.artist.name, artistId: a.artist.id }));
  return {
    title: event.title,
    description: event.description ?? '',
    performers,
    venueId: event.venueId,
    venueName: event.venue?.name ?? null,
    venueAddress: event.venue?.address ?? null,
    citySlug: event.city?.slug ?? null,
    categorySlug: event.category?.slug ?? null,
    startDate: event.startDate,
    endDate: event.endDate,
    sessions: await seriesSessions(event),
    externalLink: event.externalUrl ?? null,
    listingMode: listingModeFromTags(event.tags),
    isFree: event.isFree,
    isOnline: event.isOnline,
    onlineUrl: event.onlineUrl ?? null,
    coverImage: event.coverImage ?? null,
    gallery: event.gallery ?? [],
    mediaAssets: (event.mediaAssets as Record<string, unknown> | null) ?? null
  };
}

export interface OrganizerEditDecision {
  mode: 'revision' | 'reset_approval' | 'direct';
  significant: SignificantField[];
  /** Canlıya hemen uygulanacak alanlar (status hariç) */
  livePatch: EventEditPatch;
  revisionPending: boolean;
}

/**
 * Organizatör düzenlemesini sınıflandırır ve gerekiyorsa revizyonu / onay düşürmeyi yazar.
 * Çağıran yalnızca `livePatch`'i uygulamalıdır.
 */
export async function moderateOrganizerEdit(params: {
  organizerId: string;
  eventId: string;
  patch: EventEditPatch;
  actorUid: string;
}): Promise<OrganizerEditDecision> {
  await ensureDbConnection();
  const event = await prisma.event.findFirst({
    where: { id: params.eventId, organizerId: params.organizerId, deletedAt: null },
    select: eventForModeration
  });
  if (!event) throw new Error('Etkinlik bulunamadı');

  const { status: _ignored, ...patch } = params.patch;
  const mode = editModerationMode(event);
  const significant = mode === 'direct' ? [] : classifyEventEdit(await buildEditSnapshot(event), patch);
  if (significant.length === 0) {
    return { mode, significant, livePatch: patch, revisionPending: Boolean(readPendingRevision(event.seo)) };
  }

  const soldTickets = await prisma.purchasedTicket.count({ where: { eventId: event.id } });
  // Satılmış bilet varken satış şekli / ücret modeli değişmez (alıcı hakları) → destek süreci
  if (soldTickets > 0 && significant.some((f) => f === 'isFree' || f === 'listingMode' || f === 'externalLink')) {
    throw new Error(
      'Satılmış bilet bulunan etkinlikte satış şekli veya ücret modeli değiştirilemez. Lütfen BiletFeed destek ile iletişime geçin.'
    );
  }

  const now = new Date().toISOString();
  const seo = seoObject(event.seo);

  if (mode === 'reset_approval') {
    // Yayında olmayan onaylı etkinlik: değişiklik uygulanır, onay düşer → yeniden onay şart
    seo.previousApprovedAt = event.approvedAt?.toISOString() ?? null;
    seo.moderationLog = appendModerationLog(seo.moderationLog, {
      at: now,
      by: params.actorUid,
      action: 'approval_reset',
      fields: significant
    });
    await prisma.event.update({
      where: { id: event.id },
      data: { approvedAt: null, seo: seo as Prisma.InputJsonValue }
    });
    return { mode, significant, livePatch: patch, revisionPending: false };
  }

  const { livePatch, revisionPatch } = splitEventPatch(patch, significant);
  const revision = mergeRevision(readPendingRevision(event.seo), {
    patch: revisionPatch,
    fields: significant,
    submittedAt: now,
    submittedBy: params.actorUid,
    holderImpact: soldTickets > 0 && affectsTicketHolders(significant)
  });
  seo.pendingRevision = revision;
  seo.moderationLog = appendModerationLog(seo.moderationLog, {
    at: now,
    by: params.actorUid,
    action: 'revision_submitted',
    fields: significant
  });
  await prisma.event.update({ where: { id: event.id }, data: { seo: seo as Prisma.InputJsonValue } });
  return { mode, significant, livePatch, revisionPending: true };
}

/** Organizatör PATCH alanlarını etkinliğe uygular (route ve revizyon onayı ortak yolu) */
export async function applyOrganizerEventPatch(organizerId: string, eventId: string, data: EventEditPatch) {
  const d = data as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const event = await updateOrganizerEvent({
    organizerId,
    eventId,
    ...(d.title && { title: d.title }),
    ...(d.description && { description: d.description }),
    ...(d.categorySlug && { categorySlug: d.categorySlug }),
    ...(d.citySlug && { citySlug: d.citySlug }),
    ...(d.venueName !== undefined && { venueName: d.venueName }),
    ...(d.venueId !== undefined && { venueId: d.venueId }),
    ...(d.venueAddress !== undefined && { venueAddress: d.venueAddress }),
    // Seri düzenlemesinde sessions[0] ana etkinliğin tarihleridir
    ...(d.sessions?.length
      ? { startDate: new Date(d.sessions[0].startDate), endDate: new Date(d.sessions[0].endDate) }
      : {
          ...(d.startDate && { startDate: new Date(d.startDate) }),
          ...(d.endDate && { endDate: new Date(d.endDate) })
        }),
    ...(d.isFree !== undefined && { isFree: d.isFree }),
    ...(d.price !== undefined && { price: d.price }),
    ...(d.capacity !== undefined && { capacity: d.capacity }),
    ...(d.coverImage && { coverImage: d.coverImage }),
    ...(d.gallery !== undefined && { gallery: d.gallery }),
    ...(d.mediaAssets !== undefined && { mediaAssets: d.mediaAssets }),
    ...(d.status && { status: d.status }),
    ...(d.ticketCategories && { ticketCategories: d.ticketCategories }),
    ...(d.tags !== undefined && { tags: d.tags }),
    ...(d.venueDetail !== undefined && { venueDetail: d.venueDetail }),
    ...(d.isOnline !== undefined && { isOnline: d.isOnline }),
    ...(d.onlineUrl !== undefined && { onlineUrl: d.onlineUrl || undefined }),
    ...(d.performers !== undefined && { performers: d.performers }),
    ...(d.attendeeQuestions !== undefined && { attendeeQuestions: d.attendeeQuestions }),
    ...(d.preventQuestionCopy !== undefined && { preventQuestionCopy: d.preventQuestionCopy }),
    ...(d.accessPassword !== undefined && { accessPassword: d.accessPassword }),
    ...(d.venueMapUrl !== undefined && { venueMapUrl: d.venueMapUrl }),
    ...(d.hiddenFromSearch !== undefined && { hiddenFromSearch: d.hiddenFromSearch }),
    ...(d.organizerTermsAccepted !== undefined && { organizerTermsAccepted: d.organizerTermsAccepted })
  });

  if (d.performers !== undefined) {
    const links = (d.performers as Array<{ artistId?: string; role?: string }>)
      .filter((p) => p.artistId)
      .map((p, i) => ({ artistId: p.artistId!, role: p.role ?? '', sortOrder: i }));
    await setEventArtists(eventId, links);
  }

  if (Array.isArray(d.sessions) && d.sessions.length >= 2) {
    for (const s of d.sessions as Array<{ eventId?: string; startDate: string; endDate: string }>) {
      if (!s.eventId || s.eventId === eventId) continue;
      await prisma.event.updateMany({
        where: { id: s.eventId, organizerId, deletedAt: null },
        data: { startDate: new Date(s.startDate), endDate: new Date(s.endDate) }
      });
    }
  }
  return event;
}

/** Admin: bekleyen revizyonu canlıya uygular */
export async function approveEventRevision(eventId: string, adminUid: string, note?: string) {
  await ensureDbConnection();
  const event = await prisma.event.findFirst({
    where: { id: eventId, deletedAt: null },
    select: { id: true, organizerId: true, seo: true, title: true }
  });
  if (!event) throw new Error('Etkinlik bulunamadı');
  const revision = readPendingRevision(event.seo);
  if (!revision) throw new Error('Bekleyen değişiklik yok');

  await applyOrganizerEventPatch(event.organizerId, event.id, revision.patch);

  // Uygulama seo'yu güncellemiş olabilir → güncel halini oku
  const fresh = await prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { seo: true } });
  const seo = seoObject(fresh.seo);
  delete seo.pendingRevision;
  const now = new Date();
  seo.moderationLog = appendModerationLog(seo.moderationLog, {
    at: now.toISOString(),
    by: adminUid,
    action: 'revision_approved',
    fields: revision.fields,
    ...(note ? { note: note.slice(0, 500) } : {})
  });

  // Bilet sahiplerini etkileyen değişiklik + satılmış bilet → etkinlik sayfasında duyuru
  const sold = await prisma.purchasedTicket.count({ where: { eventId: event.id } });
  const needsNotice = sold > 0 && affectsTicketHolders(revision.fields);
  await prisma.$transaction(async (tx) => {
    await tx.event.update({ where: { id: event.id }, data: { seo: seo as Prisma.InputJsonValue, approvedAt: now } });
    if (needsNotice) {
      const labels = revision.fields
        .filter((f) => affectsTicketHolders([f]))
        .map((f) => SIGNIFICANT_FIELD_LABELS[f].toLocaleLowerCase('tr'));
      await tx.eventAnnouncement.create({
        data: {
          eventId: event.id,
          titleTr: 'Etkinlik bilgileri güncellendi',
          contentTr: `Bu etkinliğin şu bilgileri organizatör tarafından güncellendi ve BiletFeed editörlerince onaylandı: ${labels.join(', ')}. Güncel bilgiler bu sayfadadır. Biletinizle ilgili sorularınız için destek ekibimize yazabilirsiniz.`,
          sortOrder: -1
        }
      });
    }
  });
  return { applied: revision.fields, holderNotice: needsNotice };
}

/** Admin: bekleyen revizyonu reddeder (canlı sürüm aynen kalır) */
export async function rejectEventRevision(eventId: string, adminUid: string, note?: string) {
  await ensureDbConnection();
  const event = await prisma.event.findFirst({ where: { id: eventId, deletedAt: null }, select: { id: true, seo: true } });
  if (!event) throw new Error('Etkinlik bulunamadı');
  const revision = readPendingRevision(event.seo);
  if (!revision) throw new Error('Bekleyen değişiklik yok');
  const seo = seoObject(event.seo);
  delete seo.pendingRevision;
  seo.moderationLog = appendModerationLog(seo.moderationLog, {
    at: new Date().toISOString(),
    by: adminUid,
    action: 'revision_rejected',
    fields: revision.fields,
    ...(note ? { note: note.slice(0, 500) } : {})
  });
  await prisma.event.update({ where: { id: event.id }, data: { seo: seo as Prisma.InputJsonValue } });
  return { rejected: revision.fields };
}

/** Admin onay ekranı: bekleyen revizyonu olan etkinlikler */
export async function listPendingEventRevisions() {
  await ensureDbConnection();
  const rows = await prisma.event.findMany({
    where: { deletedAt: null, seo: { path: ['pendingRevision', 'submittedAt'], string_starts_with: '2' } },
    select: { id: true, slug: true, title: true, status: true, seo: true, organizer: { select: { name: true } } },
    orderBy: { updatedAt: 'asc' },
    take: 200
  });
  return rows
    .map((r) => ({ ...r, revision: readPendingRevision(r.seo) as PendingRevision }))
    .filter((r) => r.revision)
    .map(({ seo: _seo, ...rest }) => rest);
}

export type UrgentKind = 'cancel' | 'postpone';

/**
 * İptal / erteleme bildirimi: moderasyon beklemeden anında görünür, denetim izine yazılır.
 * İptal: durum `cancelled`. Erteleme: yeni tarih onay bekler; etkinlik sayfasında hemen
 * "ertelendi" duyurusu çıkar ve `ertelendi` etiketi eklenir. Para iadesi tetiklenmez.
 */
export async function postUrgentEventNotice(params: {
  eventId: string;
  organizerId: string | null; // null → admin
  actorUid: string;
  kind: UrgentKind;
  message: string;
}) {
  await ensureDbConnection();
  const message = params.message.trim().slice(0, 1000);
  if (message.length < 10) throw new Error('Açıklama en az 10 karakter olmalı');
  const event = await prisma.event.findFirst({
    where: { id: params.eventId, deletedAt: null, ...(params.organizerId ? { organizerId: params.organizerId } : {}) },
    select: { id: true, status: true, tags: true, seo: true, endDate: true }
  });
  if (!event) throw new Error('Etkinlik bulunamadı');
  if (event.status === 'cancelled') throw new Error('Etkinlik zaten iptal edilmiş');
  if (event.endDate < new Date()) throw new Error('Geçmiş etkinlik için bildirim yapılamaz');

  const now = new Date();
  const seo = seoObject(event.seo);
  seo.urgentNotice = { kind: params.kind, message, at: now.toISOString() };
  seo.moderationLog = appendModerationLog(seo.moderationLog, {
    at: now.toISOString(),
    by: params.actorUid,
    action: params.kind === 'cancel' ? 'urgent_cancel' : 'urgent_postpone',
    note: message.slice(0, 500)
  });

  await prisma.$transaction(async (tx) => {
    await tx.event.update({
      where: { id: event.id },
      data: {
        seo: seo as Prisma.InputJsonValue,
        ...(params.kind === 'cancel'
          ? { status: 'cancelled' }
          : { tags: [...new Set([...event.tags, 'ertelendi'])] })
      }
    });
    await tx.eventAnnouncement.create({
      data: {
        eventId: event.id,
        titleTr: params.kind === 'cancel' ? 'Etkinlik iptal edildi' : 'Etkinlik ertelendi',
        contentTr: message,
        sortOrder: -2
      }
    });
  });
  return { kind: params.kind };
}
