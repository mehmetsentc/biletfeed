import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isSameOriginRequest } from '@/lib/auth/csrf';
import {
  verifyOrganizerPanelSession,
  verifyScannerCapableSession,
  isScannerScopedSession,
  type SessionUser,
  buildSessionCookie,
  sessionContinuityOf,
  PANEL_SESSION_COOKIE_NAME,
  SESSION_EXPIRES_MS
} from '@/lib/auth/session';
import { getSessionCookieOptions } from '@/lib/auth/session-cookie';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { ensureOrganizerProfile } from '@/lib/services/organizer-onboarding';
import { updateOrganizerSettings } from '@/lib/services/organizer-panel';
import { requireOrganizerApi } from '@/lib/auth/organizer-route';
import { resolveScannerUser } from '@/lib/auth/organizer-api';
import { readGateScopeFromCookies } from '@/lib/auth/scanner-gate-scope';

const patchSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  description: z.string().max(500).optional(),
  contactEmail: z.string().email().nullable().optional(),
  contactPhone: z.string().max(20).nullable().optional(),
  notifyEmail: z.boolean().optional(),
  notifySms: z.boolean().optional(),
  socialLinks: z.record(z.string(), z.string()).optional()
});

const bodySchema = z.object({
  organizationName: z.string().min(2).max(120),
  description: z.string().max(500).optional()
});

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Geçersiz istek' }, { status: 403 });
  }

  const session = await verifyOrganizerPanelSession();
  if (!session) {
    return NextResponse.json({ error: 'Panel girişi gerekli' }, { status: 401 });
  }

  await ensureDbConnection();
  const user = await resolveScannerUser(session.uid, session.email);
  if (!user) {
    return NextResponse.json({ error: 'Kullanıcı bulunamadı' }, { status: 404 });
  }

  const json = await request.json();
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Geçersiz veri' }, { status: 400 });
  }

  try {
    const organizer = await ensureOrganizerProfile({
      userId: user.id,
      firebaseUid: session.uid,
      organizationName: parsed.data.organizationName,
      description: parsed.data.description
    });

    const response = NextResponse.json({ success: true, organizer });
    const refreshed = buildSessionCookie(
      session.uid,
      session.email ?? user.email,
      'ROLE_ORGANIZER',
      SESSION_EXPIRES_MS,
      sessionContinuityOf(session)
    );
    response.cookies.set(
      PANEL_SESSION_COOKIE_NAME,
      refreshed,
      getSessionCookieOptions(SESSION_EXPIRES_MS / 1000)
    );

    return response;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Kurulum başarısız';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function PATCH(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Geçersiz istek' }, { status: 403 });
  }

  const { error, ctx } = await requireOrganizerApi();
  if (error) return error;

  const json = await request.json();
  const parsed = patchSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Geçersiz veri' }, { status: 400 });
  }

  try {
    await updateOrganizerSettings(ctx.organizer.id, parsed.data);
    return NextResponse.json({ success: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Kaydedilemedi';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

async function scannerScopedProfileResponse(session: SessionUser) {
  await ensureDbConnection();
  const user = await resolveScannerUser(session.uid, session.email);
  if (!user) {
    return NextResponse.json({ error: 'Kullanıcı bulunamadı' }, { status: 404 });
  }
  const organizer = await prisma.organizer.findFirst({
    where: { id: session.scannerOrganizerId, ownerId: user.id, deletedAt: null },
    select: { id: true, name: true }
  });
  if (!organizer) {
    return NextResponse.json({ error: 'Panel girişi gerekli' }, { status: 401 });
  }
  let gateScope: { eventId: string; eventTitle: string } | null = null;
  if (session.scannerEventId) {
    const event = await prisma.event.findFirst({
      where: { id: session.scannerEventId, organizerId: organizer.id, deletedAt: null },
      select: { id: true, title: true }
    });
    if (event) gateScope = { eventId: event.id, eventTitle: event.title };
  }
  return NextResponse.json({
    organizer: { id: organizer.id, name: organizer.name },
    user: { email: user.email, displayName: user.displayName },
    gateScope,
    scannerOnly: true
  });
}

export async function GET() {
  const scannerSession = await verifyScannerCapableSession();
  // Kapı kodu oturumu: yalnızca tarayıcının ihtiyaç duyduğu asgari bilgi
  if (scannerSession && isScannerScopedSession(scannerSession)) {
    return scannerScopedProfileResponse(scannerSession);
  }

  const session = await verifyOrganizerPanelSession();
  if (!session) {
    return NextResponse.json({ error: 'Panel girişi gerekli' }, { status: 401 });
  }

  await ensureDbConnection();
  const user = await resolveScannerUser(session.uid, session.email);
  if (!user) {
    return NextResponse.json({ error: 'Kullanıcı bulunamadı' }, { status: 404 });
  }

  const organizer = await prisma.organizer.findFirst({
    where: { ownerId: user.id, deletedAt: null }
  });

  const gateScope = await readGateScopeFromCookies();
  let gateScopeResponse: { eventId: string; eventTitle: string } | null = null;

  if (gateScope && organizer && gateScope.organizerId === organizer.id) {
    const event = await prisma.event.findFirst({
      where: {
        id: gateScope.eventId,
        organizerId: organizer.id,
        deletedAt: null
      },
      select: { id: true, title: true }
    });
    if (event) {
      gateScopeResponse = { eventId: event.id, eventTitle: event.title };
    }
  }

  return NextResponse.json({
    organizer,
    user: { email: user.email, displayName: user.displayName },
    gateScope: gateScopeResponse
  });
}
