import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isSameOriginRequest } from '@/lib/auth/csrf';
import { adminForbidden, requireAdminPermission } from '@/lib/auth/admin-api';
import { approveEventRevision, rejectEventRevision } from '@/lib/services/event-revisions';

interface RouteParams {
  params: Promise<{ id: string }>;
}

const bodySchema = z.object({
  action: z.enum(['approve', 'reject']),
  note: z.string().trim().max(500).optional()
});

/** Onaylı etkinlikteki bekleyen önemli değişikliği onayla / reddet (GÖREV 06.4) */
export async function POST(request: NextRequest, { params }: RouteParams) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Geçersiz istek' }, { status: 403 });
  }
  const ctx = await requireAdminPermission('events.approve');
  if (!ctx) return adminForbidden();

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Geçersiz istek gövdesi' }, { status: 400 });

  const { id } = await params;
  try {
    const result =
      parsed.data.action === 'approve'
        ? await approveEventRevision(id, ctx.session.uid, parsed.data.note)
        : await rejectEventRevision(id, ctx.session.uid, parsed.data.note);
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'İşlem başarısız' }, { status: 400 });
  }
}
