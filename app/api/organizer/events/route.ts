import {
  checkOrganizerLink,
  LISTING_MODES,
  listingModeRequiresLink,
  ORGANIZER_LINK_MESSAGES
} from '@/lib/events/listing-mode';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isSameOriginRequest } from '@/lib/auth/csrf';
import {
  resolveOrganizerSession,
  resolveScannerContext,
  type OrganizerSessionDenyReason
} from '@/lib/auth/organizer-api';
import {
  verifyScannerCapableSession,
  isScannerScopedSession
} from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import {
  isOrganizerProfileComplete,
  organizerProfileIncompleteError
} from '@/lib/services/organizer-profile-readiness';
import {
  optionalCoverImageSchema,
  optionalOnlineUrlSchema,
  zodErrorMessage
} from '@/lib/api/zod-validation';
import { createOrganizerEvent, createOrganizerEventSeries } from '@/lib/services/organizer-events';
import { listOrganizerEventsDetailed } from '@/lib/services/organizer-events';
import { setEventArtists } from '@/lib/services/artist';

const ticketCategorySchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1, 'Kategori adı zorunludur').max(200),
  description: z.string().max(2000).optional().default(''),
  price: z.number().min(0).default(0),
  capacity: z.number().int().min(1),
  seatsPerUnit: z.number().int().min(1).max(50).optional().default(1),
  showLowStockBadge: z.boolean().optional().default(false),
  invitationOnly: z.boolean().optional().default(false)
});

const performerSchema = z.object({
  name: z.string().min(1).max(200),
  type: z.enum(['person', 'group']),
  artistId: z.string().uuid().optional(),
  role: z.string().max(100).optional()
});

const attendeeQuestionSchema = z.object({
  question: z.string().min(1).max(300),
  required: z.boolean().default(true)
});

const eventExtrasSchema = {
  tags: z.array(z.string().max(50)).max(20).optional(),
  venueDetail: z.string().max(2000).optional(),
  venueMapUrl: z.string().url().max(1000).optional(),
  rules: z.string().max(10000).optional(),
  isOnline: z.boolean().optional(),
  onlineUrl: optionalOnlineUrlSchema,
  performers: z.array(performerSchema).max(50).optional(),
  attendeeQuestions: z.array(attendeeQuestionSchema).max(30).optional(),
  preventQuestionCopy: z.boolean().optional(),
  accessPassword: z.string().max(100).optional(),
  hiddenFromSearch: z.boolean().optional(),
  organizerTermsAccepted: z.boolean().optional()
};

const sessionDateSchema = z.object({
  startDate: z.string().datetime(),
  endDate: z.string().datetime()
});

const createSchema = z.object({
  title: z.string().min(3).max(200),
  description: z.string().min(10).max(10000),
  categorySlug: z.string().min(1),
  citySlug: z.string().min(1),
  venueName: z.string().max(200).optional(),
  venueId: z.string().uuid().optional(),
  venueAddress: z.string().max(300).optional(),
  startDate: z.string().datetime(),
  endDate: z.string().datetime(),
  isFree: z.boolean().default(false),
  price: z.number().min(0).default(0),
  // Satışsız listelemede kapasite bilinmeyebilir (0 = belirtilmedi)
  capacity: z.number().int().min(0).max(1000000).optional(),
  coverImage: optionalCoverImageSchema,
  gallery: z.array(z.string().url().max(2048)).max(4).optional(),
  mediaAssets: z
    .object({
      sponsorBandUrl: z.string().url().max(2048).optional(),
      popup: z.string().url().max(2048).optional(),
      igPost: z.string().url().max(2048).optional(),
      igStory: z.string().url().max(2048).optional(),
      metaAd: z.string().url().max(2048).optional(),
      push: z.string().url().max(2048).optional(),
      email: z.string().url().max(2048).optional()
    })
    .optional(),
  status: z.enum(['draft', 'published', 'pending']).optional(),
  ticketCategories: z.array(ticketCategorySchema).min(1).optional(),
  sessions: z.array(sessionDateSchema).min(2).max(50).optional(),
  // GÖREV 06.3: satışsız listeleme (ücretsiz / yetkili platform / rezervasyon / bilgi)
  listingMode: z.enum(LISTING_MODES).default('sell'),
  externalLink: z.string().max(2048).optional(),
  ...eventExtrasSchema
}).superRefine((d, ctx) => {
  if (d.listingMode === 'sell') {
    if (!d.capacity || d.capacity < 1) ctx.addIssue({ code: 'custom', path: ['capacity'], message: 'Kapasite en az 1 olmalı' });
    if (d.externalLink) ctx.addIssue({ code: 'custom', path: ['externalLink'], message: 'BiletFeed satışında dış bilet bağlantısı kullanılamaz' });
    return;
  }
  if (d.ticketCategories?.length) {
    ctx.addIssue({ code: 'custom', path: ['ticketCategories'], message: 'Satışsız listelemede bilet kategorisi tanımlanamaz' });
  }
  if (d.listingMode === 'free_entry' && !d.isFree) {
    ctx.addIssue({ code: 'custom', path: ['isFree'], message: 'Ücretsiz etkinlik seçeneğinde etkinlik ücretsiz olmalı' });
  }
  if (listingModeRequiresLink(d.listingMode) && !d.externalLink) {
    ctx.addIssue({ code: 'custom', path: ['externalLink'], message: 'Bu listeleme türü için bağlantı gerekli' });
  }
  if (d.externalLink) {
    const c = checkOrganizerLink(d.externalLink);
    if (!c.ok) ctx.addIssue({ code: 'custom', path: ['externalLink'], message: ORGANIZER_LINK_MESSAGES[c.problem] });
  }
});

function organizerSessionError(reason: OrganizerSessionDenyReason): NextResponse {
  switch (reason) {
    case 'no_session':
      return NextResponse.json({ error: 'Panel girişi gerekli' }, { status: 401 });
    case 'no_user':
      return NextResponse.json({ error: 'Kullanıcı bulunamadı' }, { status: 401 });
    case 'no_organizer':
      return NextResponse.json(
        { error: 'Organizatör profili bulunamadı. Kurulumu tamamlayın.' },
        { status: 403 }
      );
    case 'suspended':
      return NextResponse.json({ error: 'Hesabınız askıya alındı.' }, { status: 403 });
  }
}

export async function GET() {
  // Kapı kodu oturumu: yalnızca kapsamdaki yayında etkinlik(ler), asgari alanlar
  const scannerSession = await verifyScannerCapableSession();
  if (scannerSession && isScannerScopedSession(scannerSession)) {
    const ctx = await resolveScannerContext();
    if (!ctx?.scannerOrganizerId) {
      return NextResponse.json({ error: 'Panel girişi gerekli' }, { status: 401 });
    }
    const events = await prisma.event.findMany({
      where: {
        organizerId: ctx.scannerOrganizerId,
        deletedAt: null,
        status: 'published',
        ...(ctx.gateEventId ? { id: ctx.gateEventId } : {})
      },
      select: { id: true, title: true, status: true, startDate: true },
      orderBy: { startDate: 'asc' },
      take: 100
    });
    return NextResponse.json({ events });
  }

  const resolved = await resolveOrganizerSession();
  if (!resolved.ok) {
    return organizerSessionError(resolved.reason);
  }

  const events = await listOrganizerEventsDetailed(resolved.ctx.organizer.id);
  return NextResponse.json({ events });
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Geçersiz istek' }, { status: 403 });
  }

  const resolved = await resolveOrganizerSession();
  if (!resolved.ok) {
    return organizerSessionError(resolved.reason);
  }
  const { organizer } = resolved.ctx;

  const json = await request.json();
  const parsed = createSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: zodErrorMessage(parsed.error) }, { status: 400 });
  }

  if (!isOrganizerProfileComplete(organizer, resolved.ctx.user.email)) {
    return NextResponse.json({ error: organizerProfileIncompleteError() }, { status: 403 });
  }

  if (parsed.data.status === 'published') {
    return NextResponse.json(
      { error: 'Etkinlikleri doğrudan yayınlayamazsınız. Onaya gönderin.' },
      { status: 403 }
    );
  }

  if (
    parsed.data.status === 'pending' &&
    parsed.data.organizerTermsAccepted !== true
  ) {
    return NextResponse.json(
      { error: 'Onaya göndermek için organizatör sözleşmesini kabul etmelisiniz.' },
      { status: 400 }
    );
  }

  try {
    const baseInput = {
      organizerId: organizer.id,
      title: parsed.data.title,
      description: parsed.data.description,
      categorySlug: parsed.data.categorySlug,
      citySlug: parsed.data.citySlug,
      venueName: parsed.data.venueName,
      venueId: parsed.data.venueId,
      venueAddress: parsed.data.venueAddress,
      isFree: parsed.data.isFree,
      price: parsed.data.price,
      capacity: parsed.data.capacity ?? 0,
      listingMode: parsed.data.listingMode,
      externalLink: parsed.data.listingMode === 'sell' ? null : parsed.data.externalLink ?? null,
      coverImage: parsed.data.coverImage,
      gallery: parsed.data.gallery,
      mediaAssets: parsed.data.mediaAssets,
      status: parsed.data.status,
      ticketCategories: parsed.data.ticketCategories,
      tags: parsed.data.tags,
      venueDetail: parsed.data.venueDetail,
      venueMapUrl: parsed.data.venueMapUrl,
      isOnline: parsed.data.isOnline,
      onlineUrl: parsed.data.onlineUrl || undefined,
      performers: parsed.data.performers,
      attendeeQuestions: parsed.data.attendeeQuestions,
      preventQuestionCopy: parsed.data.preventQuestionCopy,
      accessPassword: parsed.data.accessPassword,
      hiddenFromSearch: parsed.data.hiddenFromSearch,
      organizerTermsAccepted: parsed.data.organizerTermsAccepted
    };

    const artistLinks = (parsed.data.performers ?? [])
      .filter((p) => p.artistId)
      .map((p, i) => ({ artistId: p.artistId!, role: p.role ?? '', sortOrder: i }));

    if (parsed.data.sessions && parsed.data.sessions.length >= 2) {
      const events = await createOrganizerEventSeries({
        ...baseInput,
        sessions: parsed.data.sessions.map((s) => ({
          startDate: new Date(s.startDate),
          endDate: new Date(s.endDate)
        }))
      });

      // Link artists to each session event
      if (artistLinks.length > 0) {
        await Promise.all(events.map((ev) => setEventArtists(ev.id, artistLinks)));
      }

      return NextResponse.json({ success: true, events, event: events[0] });
    }

    const event = await createOrganizerEvent({
      ...baseInput,
      startDate: new Date(parsed.data.startDate),
      endDate: new Date(parsed.data.endDate)
    });

    if (artistLinks.length > 0) {
      await setEventArtists(event.id, artistLinks);
    }

    return NextResponse.json({ success: true, event });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Kayıt başarısız';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
