import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { guardAdminMutation, guardAdminRead } from '@/lib/auth/guard-admin-api';
import { ReconBlockedError, runProviderReconciliation } from '@/lib/payments/provider-recon/engine';
import { listReconciliation } from '@/lib/services/admin-finance';
import { ProviderReportingError } from '@/lib/payments/provider-recon/source';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const scopeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('daily'), lookbackDays: z.number().int().min(1).max(14).optional() }),
  z.object({ type: z.literal('range'), from: date, to: date }),
  z.object({ type: z.literal('order'), orderId: z.string().uuid() }),
  z.object({ type: z.literal('payment'), paymentId: z.string().regex(/^\d{1,30}$/) }),
  z.object({ type: z.literal('refund'), refundId: z.string().uuid() })
]);
const bodySchema = z.object({ mode: z.enum(['dry_run', 'reconciliation']), scope: scopeSchema });

/** GÖREV 03 — mutabakat çalıştırmaları ve bulgular (orders.refund) */
export async function GET(request: NextRequest) {
  const guard = await guardAdminRead('orders.refund');
  if ('error' in guard) return guard.error;
  const sp = request.nextUrl.searchParams;
  const data = await listReconciliation({
    status: sp.get('findingStatus') ?? undefined,
    type: sp.get('findingType') ?? undefined,
    severity: sp.get('severity') ?? undefined,
    q: sp.get('q') ?? undefined
  });
  return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
}

/**
 * Manuel çalıştırma (accounting.manage). dry_run yalnızca rapor üretir;
 * reconciliation bulgu kuyruğuna yazar. İkisi de para hareketi yapmaz.
 */
export async function POST(request: NextRequest) {
  const guard = await guardAdminMutation(request, 'accounting.manage');
  if ('error' in guard) return guard.error;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Geçersiz istek' }, { status: 400 });
  try {
    const r = await runProviderReconciliation({
      mode: parsed.data.mode,
      scope: parsed.data.scope,
      trigger: 'manual',
      actorId: guard.ctx.access.userId
    });
    return NextResponse.json(r, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    if (err instanceof ReconBlockedError || err instanceof ProviderReportingError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 409 });
    }
    throw err;
  }
}
