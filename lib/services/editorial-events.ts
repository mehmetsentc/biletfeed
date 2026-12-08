import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { matchEvents, type MatchVerdict } from '@/lib/discovery/dedupe-match';
import { checkOrganizerLink, listingModeRequiresLink, ORGANIZER_LINK_MESSAGES } from '@/lib/events/listing-mode';
import { slugify } from '@/lib/utils/slug';
import { createOrganizerEvent, createOrganizerEventSeries } from '@/lib/services/organizer-events';

/**
 * Manuel editoryal etkinlik (GÖREV 06.3) — admin `events.manage`.
 *
 * - BiletFeed satışı (sell) bu akışta AÇILMAZ: yalnız ücretsiz / yetkili
 *   platform linki / rezervasyon / bilgi amaçlı listeleme.
 * - Kayıt mevcut organizatöre bağlanır (listingType 'internal'); onay kuyruğu
 *   ve kamu filtreleri değişmeden çalışır.
 * - Yinelenen kontrolü zorunlu: aynı il ± aynı gün etkinlikler eşleştirilir;
 *   "same"/"ambiguous" varsa admin açıkça onaylamadan kayıt oluşturulmaz.
 * - Görsel yalnız hak beyanıyla (owned/licensed) kullanılır.
 * - Kim/ne zaman bilgisi Event.seo.editorial altında saklanır (denetim izi).
 */

export const EDITORIAL_MODES = ['free_entry', 'external_ticket', 'reservation', 'info'] as const;

const sessionSchema = z.object({ startDate: z.string().datetime(), endDate: z.string().datetime() });

export const editorialEventSchema = z
  .object({
    title: z.string().trim().min(3).max(200),
    artist: z.string().trim().max(200).optional(),
    citySlug: z.string().min(1).max(80),
    district: z.string().trim().max(80).optional(),
    venueName: z.string().trim().max(200).optional(),
    venueAddress: z.string().trim().max(300).optional(),
    organizerSlug: z.string().min(1).max(120),
    categorySlug: z.string().min(1).max(80),
    startDate: z.string().datetime(),
    endDate: z.string().datetime(),
    sessions: z.array(sessionSchema).min(2).max(50).optional(),
    isFree: z.boolean().default(false),
    price: z.number().min(0).max(1_000_000).optional(),
    listingMode: z.enum(EDITORIAL_MODES),
    externalTicketUrl: z.string().max(2048).optional(),
    officialSourceUrl: z.string().max(2048).optional(),
    imageRights: z.enum(['owned', 'licensed', 'none']).default('none'),
    coverImage: z.string().url().max(2048).optional(),
    description: z.string().trim().min(10).max(10_000),
    status: z.enum(['draft', 'pending', 'published']).default('draft'),
    /** Olası yinelenen uyarısına rağmen oluştur (admin bilinçli onayı) */
    confirmDuplicate: z.boolean().default(false)
  })
  .superRefine((d, ctx) => {
    if (new Date(d.endDate).getTime() < new Date(d.startDate).getTime()) {
      ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'Bitiş başlangıçtan önce olamaz' });
    }
    if (d.listingMode === 'free_entry' && !d.isFree) {
      ctx.addIssue({ code: 'custom', path: ['isFree'], message: 'Ücretsiz etkinlik seçeneğinde etkinlik ücretsiz olmalı' });
    }
    if (listingModeRequiresLink(d.listingMode) && !d.externalTicketUrl) {
      ctx.addIssue({ code: 'custom', path: ['externalTicketUrl'], message: 'Bu listeleme türü için bağlantı gerekli' });
    }
    for (const key of ['externalTicketUrl', 'officialSourceUrl'] as const) {
      const v = d[key];
      if (!v) continue;
      const c = checkOrganizerLink(v);
      if (!c.ok) ctx.addIssue({ code: 'custom', path: [key], message: ORGANIZER_LINK_MESSAGES[c.problem] });
    }
    if (d.coverImage && d.imageRights === 'none') {
      ctx.addIssue({ code: 'custom', path: ['coverImage'], message: 'Görsel hakkı beyan edilmeden kapak görseli kullanılamaz' });
    }
  });
export type EditorialEventInput = z.infer<typeof editorialEventSchema>;

export interface DuplicateCandidate {
  id: string;
  slug: string;
  title: string;
  startDate: string;
  verdict: MatchVerdict;
  score: number;
  reasons: string[];
}

type ExistingRow = { id: string; slug: string; title: string; startDate: Date; city: { slug: string }; venue: { name: string } | null };

/** Saf: aday listesinden yinelenen/şüpheli olanları seç */
export function pickDuplicateCandidates(
  input: { title: string; citySlug: string; venueName?: string | null; starts: Date[] },
  rows: ExistingRow[]
): DuplicateCandidate[] {
  const out: DuplicateCandidate[] = [];
  for (const r of rows) {
    let best: { verdict: MatchVerdict; score: number; reasons: string[] } | null = null;
    for (const start of input.starts) {
      const m = matchEvents(
        { title: input.title, startDate: start, citySlug: input.citySlug, venue: input.venueName ?? null },
        { title: r.title, startDate: r.startDate, citySlug: r.city.slug, venue: r.venue?.name ?? null }
      );
      if (m.verdict === 'same' || m.verdict === 'ambiguous') {
        if (!best || m.score > best.score || (m.verdict === 'same' && best.verdict !== 'same')) best = m;
      }
    }
    if (best) out.push({ id: r.id, slug: r.slug, title: r.title, startDate: r.startDate.toISOString(), ...best });
  }
  return out.sort((a, b) => (a.verdict === b.verdict ? b.score - a.score : a.verdict === 'same' ? -1 : 1));
}

export async function findDuplicateCandidates(input: {
  title: string;
  citySlug: string;
  venueName?: string | null;
  starts: Date[];
}): Promise<DuplicateCandidate[]> {
  await ensureDbConnection();
  const DAY = 86400_000;
  const min = Math.min(...input.starts.map((d) => d.getTime())) - DAY;
  const max = Math.max(...input.starts.map((d) => d.getTime())) + DAY;
  const rows = await prisma.event.findMany({
    where: {
      deletedAt: null,
      status: { in: ['draft', 'pending', 'published'] },
      city: { slug: input.citySlug },
      startDate: { gte: new Date(min), lte: new Date(max) }
    },
    select: { id: true, slug: true, title: true, startDate: true, city: { select: { slug: true } }, venue: { select: { name: true } } },
    take: 500
  });
  return pickDuplicateCandidates(input, rows);
}

export type EditorialCreateResult =
  | { ok: true; eventIds: string[]; slugs: string[]; duplicates: DuplicateCandidate[] }
  | { ok: false; reason: 'duplicate'; duplicates: DuplicateCandidate[] }
  | { ok: false; reason: 'organizer_not_found' };

export async function createEditorialEvent(input: EditorialEventInput, actorId: string): Promise<EditorialCreateResult> {
  await ensureDbConnection();
  const organizer = await prisma.organizer.findFirst({
    where: { slug: input.organizerSlug, deletedAt: null },
    select: { id: true }
  });
  if (!organizer) return { ok: false, reason: 'organizer_not_found' };

  const sessions = (input.sessions ?? []).map((s) => ({ startDate: new Date(s.startDate), endDate: new Date(s.endDate) }));
  const starts = sessions.length ? sessions.map((s) => s.startDate) : [new Date(input.startDate)];
  const duplicates = await findDuplicateCandidates({ title: input.title, citySlug: input.citySlug, venueName: input.venueName, starts });
  if (duplicates.length > 0 && !input.confirmDuplicate) return { ok: false, reason: 'duplicate', duplicates };

  const externalLink = input.externalTicketUrl ? (checkOrganizerLink(input.externalTicketUrl) as { ok: true; url: string }).url : null;
  const officialSourceUrl = input.officialSourceUrl
    ? (checkOrganizerLink(input.officialSourceUrl) as { ok: true; url: string }).url
    : null;
  const district = input.district ? slugify(input.district) : '';
  const tags = ['editoryal', ...(district ? [`ilce-${district}`] : [])];

  const base = {
    organizerId: organizer.id,
    title: input.title,
    description: input.description,
    categorySlug: input.categorySlug,
    citySlug: input.citySlug,
    venueName: input.venueName,
    venueAddress: input.venueAddress,
    isFree: input.isFree,
    price: input.isFree ? 0 : input.price ?? 0,
    capacity: 0,
    coverImage: input.imageRights !== 'none' ? input.coverImage : undefined,
    // Kalıcı durum aşağıda ayarlanır; oluşturma yolu doğrudan yayına izin vermez
    status: input.status === 'draft' ? ('draft' as const) : ('pending' as const),
    listingMode: input.listingMode,
    externalLink,
    tags,
    performers: input.artist ? [{ name: input.artist, type: 'person' as const }] : undefined
  };

  const created = sessions.length >= 2
    ? await createOrganizerEventSeries({ ...base, sessions })
    : [await createOrganizerEvent({ ...base, startDate: new Date(input.startDate), endDate: new Date(input.endDate) })];

  const now = new Date();
  const editorial = {
    createdBy: actorId,
    createdAt: now.toISOString(),
    imageRights: input.imageRights,
    officialSourceUrl,
    duplicateOverride: duplicates.length > 0 ? duplicates.map((d) => d.id) : []
  };
  for (const ev of created) {
    const seo = (ev as { seo?: unknown }).seo;
    const seoObj = seo && typeof seo === 'object' && !Array.isArray(seo) ? (seo as Record<string, unknown>) : {};
    await prisma.event.update({
      where: { id: ev.id },
      data: {
        seo: { ...seoObj, editorial } as Prisma.InputJsonValue,
        ...(input.status === 'published' ? { status: 'published', approvedAt: now } : {})
      }
    });
  }

  return { ok: true, eventIds: created.map((e) => e.id), slugs: created.map((e) => e.slug), duplicates };
}
