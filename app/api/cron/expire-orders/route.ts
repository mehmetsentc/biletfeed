import { NextRequest, NextResponse } from 'next/server';
import { isCronAuthorized } from '@/lib/security/cron-auth';
import { runPaymentReconciliation } from '@/lib/payments/reconciliation';

export const dynamic = 'force-dynamic';

/**
 * Süresi dolmuş pending siparişleri iptal et — GÖREV 02: iptalden önce PSP'de
 * ödenip ödenmediği sorgulanır, sahipsiz tahsilatlar yeniden denenir, yarıda
 * kalmış iadeler sınıflandırılır (lib/payments/reconciliation.ts).
 */
export async function GET(request: NextRequest) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const report = await runPaymentReconciliation();
  return NextResponse.json({ ok: true, expired: report.cancelledPending, ...report });
}

export async function POST(request: NextRequest) {
  return GET(request);
}
