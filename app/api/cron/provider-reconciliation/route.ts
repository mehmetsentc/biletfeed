import { NextRequest, NextResponse } from 'next/server';
import { isCronAuthorized } from '@/lib/security/cron-auth';
import { reconciliationCronMode } from '@/lib/payments/financial-flags';
import { ReconBlockedError, runProviderReconciliation } from '@/lib/payments/provider-recon/engine';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * GÖREV 03 — günlük iyzico mutabakatı (son 3 iş günü + yarım kalmış günler).
 * Mod RECON_CRON_MODE ile: off (varsayılan; dry_run da iyzico raporlama API çağırır) | dry_run | reconciliation.
 * Para hareketi yapmaz. Eşzamanlı çalıştırma kilitlidir.
 */
export async function GET(request: NextRequest) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const mode = reconciliationCronMode();
  if (mode === 'off') return NextResponse.json({ ok: true, skipped: 'off' });
  try {
    const r = await runProviderReconciliation({ mode, scope: { type: 'daily' }, trigger: 'cron' });
    // Bulgu ayrıntısı (sipariş/ödeme referansı) cron yanıtında döndürülmez
    const { findings: _omit, ...summary } = r;
    return NextResponse.json({ ok: r.status === 'succeeded', ...summary });
  } catch (err) {
    if (err instanceof ReconBlockedError) {
      return NextResponse.json({ ok: false, errorCode: err.code }, { status: 409 });
    }
    throw err;
  }
}

export async function POST(request: NextRequest) {
  return GET(request);
}
