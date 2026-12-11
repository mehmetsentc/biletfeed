import { NextRequest, NextResponse } from 'next/server';
import { isCronAuthorized } from '@/lib/security/cron-auth';
import { recognizeDueRevenue } from '@/lib/accounting/revenue';
import { runAccountingSweep } from '@/lib/accounting/jobs';

export const dynamic = 'force-dynamic';

/**
 * Günlük muhasebe cron'u:
 *  - ertelenmiş gelirleri etkinlik tarihi geçenler için tanır;
 *  - eksik muhasebe kaydı olan ödenmiş siparişleri / iadeleri bulup
 *    `accounting_jobs` kuyruğuna alır ve vadesi gelen işleri idempotent
 *    olarak yeniden dener (lib/accounting/jobs.ts). Dış sağlayıcı sonucu
 *    bilinmeyen işler yeniden denenmez (manual_review).
 * Bir bölümün hatası diğerini engellemez; yanıt her iki sonucu da içerir.
 */
export async function GET(request: NextRequest) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let recognized: number | null = null;
  let revenueError: string | null = null;
  try {
    recognized = await recognizeDueRevenue();
  } catch (err) {
    revenueError = err instanceof Error ? err.message : 'revenue_failed';
    console.error('[cron/accounting] revenue', err);
  }

  let jobs: Awaited<ReturnType<typeof runAccountingSweep>> | null = null;
  let jobsError: string | null = null;
  try {
    jobs = await runAccountingSweep();
  } catch (err) {
    jobsError = err instanceof Error ? err.message : 'sweep_failed';
    console.error('[cron/accounting] sweep', err);
  }

  const ok = !revenueError && !jobsError;
  return NextResponse.json(
    { ok, recognized, jobs, ...(revenueError ? { revenueError } : {}), ...(jobsError ? { jobsError } : {}) },
    { status: ok ? 200 : 500 }
  );
}

export async function POST(request: NextRequest) {
  return GET(request);
}
