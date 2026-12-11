import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { guardAdminMutation, guardAdminRead } from '@/lib/auth/guard-admin-api';
import { hasAdminPermission } from '@/lib/auth/admin-permissions';
import { ibanForViewer } from '@/lib/admin/pii';
import {
  BANK_REFUND_STAGES,
  BankRefundTransitionError,
  listBankRefundRequests,
  transitionBankRefundRequest,
  type BankRefundStage
} from '@/lib/services/bank-refund';

export async function GET() {
  const guard = await guardAdminRead('orders.refund');
  if ('error' in guard) return guard.error;

  const rows = await listBankRefundRequests();
  const full = hasAdminPermission(guard.ctx.access, 'finance.iban.view');
  return NextResponse.json(
    { requests: rows.map((r) => ({ ...r, iban: ibanForViewer(r.iban, full) })), fullIban: full },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}

const patchSchema = z
  .object({
    id: z.string().uuid(),
    /** Ayrıntılı aşama (tercih edilen) */
    stage: z.enum(BANK_REFUND_STAGES).optional(),
    /** Eski istemci uyumluluğu: durum → aşama eşlemesi */
    status: z.enum(['pending', 'sent', 'completed', 'cancelled']).optional(),
    paymentRef: z.string().max(120).optional(),
    note: z.string().max(500).optional()
  })
  .refine((v) => Boolean(v.stage || v.status), { message: 'stage veya status gerekli' });

const LEGACY_STATUS_STAGE: Record<'pending' | 'sent' | 'completed' | 'cancelled', BankRefundStage> = {
  pending: 'bank_pending',
  sent: 'sent',
  completed: 'completed',
  cancelled: 'cancelled'
};

const ERROR_STATUS: Record<BankRefundTransitionError['code'], number> = {
  not_found: 404,
  forbidden: 403,
  invalid_transition: 409,
  conflict: 409,
  evidence_required: 400,
  system_only: 403
};

export async function PATCH(request: NextRequest) {
  const guard = await guardAdminMutation(request, 'orders.refund');
  if ('error' in guard) return guard.error;

  const json = await request.json().catch(() => null);
  const parsed = patchSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Geçersiz istek' }, { status: 400 });
  }

  const to: BankRefundStage = parsed.data.stage ?? LEGACY_STATUS_STAGE[parsed.data.status!];
  try {
    const res = await transitionBankRefundRequest({
      id: parsed.data.id,
      to,
      actor: guard.ctx.access,
      paymentRef: parsed.data.paymentRef,
      note: parsed.data.note
    });
    return NextResponse.json({ ok: true, ...res });
  } catch (err) {
    if (err instanceof BankRefundTransitionError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: ERROR_STATUS[err.code] });
    }
    throw err;
  }
}
