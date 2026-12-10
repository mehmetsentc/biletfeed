import { NextRequest, NextResponse } from 'next/server';
import { isCronAuthorized } from '@/lib/security/cron-auth';
import { runDailyFeedAutomation } from '@/lib/services/feed-daily-automation';
import { revalidatePublicFeedSurfaces } from '@/lib/feed/revalidate-public';

// AI editör + görsel aynalama birkaç dakika sürebilir
export const maxDuration = 300;

/**
 * Günlük feed otomasyonu (vercel.json: her gün 04:00 UTC = 07:00 TR).
 * Keşif → AI editör → tekrar ve görsel eleme → en yeni 10 uygun haberi yayınla.
 */
export async function GET(request: NextRequest) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const result = await runDailyFeedAutomation();
  // Zamanlanmış yayın / onayı geri alınan haber görünürlüğü değiştirir:
  // site haritası (1 sa önbellek) ve istemci önbellekleri tazelenir.
  revalidatePublicFeedSurfaces();
  return NextResponse.json({ success: true, ...result });
}
