import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { guardAdminMutation } from '@/lib/auth/guard-admin-api';
import { RefundRejectedError, refundCapture } from '@/lib/payments/refunds';
import { resolveCaptureManually, retryCaptureFulfillment } from '@/lib/services/admin-finance';

const bodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('retry') }),
  z.object({
    action: z.literal('refund'),
    reason: z.string().trim().max(500).optional(),
    /** manual_review tahsilatını iade etmek açık onay ister */
    confirmManualReview: z.boolean().optional()
  }),
  z.object({
    action: z.literal('resolve'),
    note: z.string().trim().min(5).max(1000),
    providerReference: z.string().trim().min(4).max(200).optional()
  })
]);

interface RouteParams {
  params: Promise<{ id: string }>;
}

/** GÖREV 02 — biletsiz tahsilat: yeniden dene / iade et / not ile kapat */
export async function POST(request: NextRequest, { params }: RouteParams) {
  const guard = await guardAdminMutation(request, 'orders.refund');
  if ('error' in guard) return guard.error;

  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: 'Geçersiz kayıt' }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Geçersiz istek' }, { status: 400 });

  const actorId = guard.ctx.access.userId;
  try {
    if (parsed.data.action === 'retry') {
      const r = await retryCaptureFulfillment(id);
      return NextResponse.json({ ok: r.outcome === 'fulfilled', outcome: r.outcome });
    }
    if (parsed.data.action === 'refund') {
      const r = await refundCapture({
        captureId: id,
        reason: parsed.data.reason,
        actorId,
        actorRole: 'admin',
        allowManualReview: parsed.data.confirmManualReview === true
      });
      return NextResponse.json(
        { ok: r.outcome === 'succeeded', outcome: r.outcome, refundId: r.refundId, error: r.error },
        { status: r.outcome === 'succeeded' ? 200 : 422 }
      );
    }
    await resolveCaptureManually({
      captureId: id,
      note: parsed.data.note,
      actorId,
      providerReference: parsed.data.providerReference
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof RefundRejectedError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 409 });
    }
    throw err;
  }
}
