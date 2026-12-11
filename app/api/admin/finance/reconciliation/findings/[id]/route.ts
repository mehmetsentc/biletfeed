import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { guardAdminMutation } from '@/lib/auth/guard-admin-api';
import { requireAdminPermission } from '@/lib/auth/admin-api';
import { FindingActionError, repairFinding, updateFindingStatus } from '@/lib/payments/provider-recon/findings';

const bodySchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('status'),
    status: z.enum(['open', 'acknowledged', 'resolved', 'ignored']),
    note: z.string().trim().min(5).max(1000),
    /** "Çözüldü" için zorunlu: sağlayıcı işlem no veya yetkili finansal belge no */
    evidenceRef: z.string().trim().min(4).max(200).optional()
  }),
  z.object({ action: z.literal('repair'), note: z.string().trim().min(5).max(1000) })
]);

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * GÖREV 03 — bulgu durumu (accounting.manage) veya doğrulanmış düzeltme
 * (accounting.manage + orders.refund; RECONCILIATION_REPAIR_ENABLED gerekir).
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  const guard = await guardAdminMutation(request, 'accounting.manage');
  if ('error' in guard) return guard.error;
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: 'Geçersiz kayıt' }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Geçersiz istek' }, { status: 400 });
  const actorId = guard.ctx.access.userId;

  try {
    if (parsed.data.action === 'repair') {
      if (!(await requireAdminPermission('orders.refund'))) {
        return NextResponse.json({ error: 'Yetkisiz' }, { status: 403 });
      }
      const r = await repairFinding({ findingId: id, actorId, note: parsed.data.note });
      return NextResponse.json(r);
    }
    await updateFindingStatus({
      findingId: id,
      status: parsed.data.status,
      note: parsed.data.note,
      evidenceRef: parsed.data.evidenceRef ?? null,
      actorId
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof FindingActionError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 409 });
    }
    throw err;
  }
}
