import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isSameOriginRequest } from '@/lib/auth/csrf';
import { resolveOrganizerSession } from '@/lib/auth/organizer-api';
import { postUrgentEventNotice } from '@/lib/services/event-revisions';

interface RouteParams {
  params: Promise<{ id: string }>;
}

const bodySchema = z.object({
  kind: z.enum(['cancel', 'postpone']),
  message: z.string().trim().min(10, 'Açıklama en az 10 karakter olmalı').max(1000),
  confirm: z.literal(true, { message: 'Onay kutusu işaretlenmeli' })
});

/**
 * Acil iptal / erteleme bildirimi: editoryal onay beklemeden yayınlanır, denetim izine
 * yazılır (GÖREV 06.4). İade başlatmaz; iade süreçleri ayrı ve kapalıdır.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Geçersiz istek' }, { status: 403 });
  }
  const resolved = await resolveOrganizerSession();
  if (!resolved.ok) return NextResponse.json({ error: 'Panel girişi gerekli' }, { status: 401 });

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Geçersiz istek' }, { status: 400 });
  }
  const { id } = await params;
  try {
    const result = await postUrgentEventNotice({
      eventId: id,
      organizerId: resolved.ctx.organizer.id,
      actorUid: resolved.ctx.user.id,
      kind: parsed.data.kind,
      message: parsed.data.message
    });
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'İşlem başarısız' }, { status: 400 });
  }
}
