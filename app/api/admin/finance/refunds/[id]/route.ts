import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { guardAdminMutation } from '@/lib/auth/guard-admin-api';
import { RefundRejectedError, resolveRefundManually } from '@/lib/payments/refunds';

const bodySchema = z.object({
  outcome: z.enum(['succeeded', 'failed']),
  note: z.string().trim().min(5).max(1000),
  /** Başarılı sonuç için zorunlu: iyzico iade referansı (panel / raporlama) */
  providerReference: z.string().trim().min(4).max(200).optional()
});

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * GÖREV 02 — sonucu belirsiz iadeyi admin sonuçlandırır. PSP'ye istek
 * GÖNDERMEZ; yalnızca iyzico panelinde doğrulanan sonucu kayda geçirir.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  const guard = await guardAdminMutation(request, 'orders.refund');
  if ('error' in guard) return guard.error;

  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: 'Geçersiz kayıt' }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Geçersiz istek' }, { status: 400 });

  try {
    await resolveRefundManually({
      refundId: id,
      outcome: parsed.data.outcome,
      note: parsed.data.note,
      actorId: guard.ctx.access.userId,
      actorRole: 'admin',
      evidence: parsed.data.providerReference
        ? { providerReference: parsed.data.providerReference, method: 'provider_panel' }
        : undefined
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof RefundRejectedError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 409 });
    }
    throw err;
  }
}
