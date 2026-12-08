import { NextRequest, NextResponse } from 'next/server';
import { isCronAuthorized } from '@/lib/security/cron-auth';
import { runEventScrapeJob } from '@/lib/scraper/sync';
import { isScraperEnabled } from '@/lib/config/features';

export const maxDuration = 300;
export const dynamic = 'force-dynamic';

/** Her gün 21:00 TR (18:00 UTC) — Vercel Cron */
export async function GET(request: NextRequest) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!isScraperEnabled) {
    return NextResponse.json({
      ok: true,
      skipped: true,
      message: 'Scraper devre dışı (SCRAPER_ENABLED=false).'
    });
  }

  const { runId, status, stats, skipped } = await runEventScrapeJob();

  return NextResponse.json({
    ok: status !== 'failed' || !!skipped,
    runId,
    status,
    skipped: !!skipped,
    stats
  });
}

export async function POST(request: NextRequest) {
  return GET(request);
}
