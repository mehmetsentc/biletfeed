import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { guardAdminMutation } from '@/lib/auth/guard-admin-api';
import { ensureDbConnection, prisma } from '@/lib/db/prisma';

export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  id: z.string().uuid(),
  action: z.enum(['resolve', 'dismiss', 'reopen']),
  note: z.string().trim().max(500).optional()
});

/**
 * POST /api/admin/discovery/review — keşif inceleme kaydını kapat / yok say / yeniden aç.
 * Yetki: events.scrape (+ CSRF). Her işlem kaydın kendi denetim geçmişine
 * (payload.audit) kim / ne zaman / ne yaptı olarak eklenir. Etkinliği
 * otomatik yayınlamaz veya silmez: düzeltme etkinlik editöründen yapılır.
 */
export async function POST(request: NextRequest) {
  const guard = await guardAdminMutation(request, 'events.scrape');
  if ('error' in guard) return guard.error;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Geçersiz istek' }, { status: 400 });
  }
  const { id, action, note } = parsed.data;
  const actor = guard.ctx.session.email ?? guard.ctx.session.uid;

  await ensureDbConnection();
  const item = await prisma.discoveryReviewItem.findUnique({ where: { id } });
  if (!item) return NextResponse.json({ error: 'Kayıt bulunamadı' }, { status: 404 });

  const now = new Date();
  const payload = (item.payload ?? {}) as Record<string, unknown>;
  const audit = Array.isArray(payload.audit) ? payload.audit : [];
  audit.push({ at: now.toISOString(), by: actor, action, note: note ?? null, from: item.status });

  const status = action === 'resolve' ? 'resolved' : action === 'dismiss' ? 'dismissed' : 'open';
  const updated = await prisma.discoveryReviewItem.update({
    where: { id },
    data: {
      status,
      resolvedBy: action === 'reopen' ? null : actor,
      resolvedAt: action === 'reopen' ? null : now,
      resolution: action === 'reopen' ? null : note ?? action,
      payload: JSON.parse(JSON.stringify({ ...payload, audit })) as Prisma.InputJsonValue
    },
    select: { id: true, status: true }
  });

  console.info(
    JSON.stringify({ level: 'info', event: 'discovery_review_action', id, action, actor, reason: item.reason })
  );
  return NextResponse.json({ ok: true, item: updated });
}
