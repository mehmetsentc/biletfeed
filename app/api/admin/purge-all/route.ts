import { NextRequest, NextResponse } from 'next/server';
import {
  guardAdminAutomationOrMutation
} from '@/lib/auth/guard-admin-api';
import {
  getScrapedEventsSummary,
  purgeScrapedEvents
} from '@/lib/services/purge-scraped-events';
import { syncCityAndCategoryEventCounts } from '@/lib/services/event-counts';

export const dynamic = 'force-dynamic';

/**
 * POST /api/admin/purge-all
 * Harici (scraper) etkinlikleri temizler. Siparişi/bileti/kapı kaydı olan
 * etkinlikler SİLİNMEZ, arşivlenir (finansal ve bilet kayıtları korunur).
 */
export async function POST(request: NextRequest) {
  const guard = await guardAdminAutomationOrMutation(request, 'events.scrape');
  if ('error' in guard) return guard.error;

  try {
    const before = await getScrapedEventsSummary();

    if (before.external === 0) {
      await syncCityAndCategoryEventCounts();
      const after = await getScrapedEventsSummary();
      return NextResponse.json({
        ok: true,
        deleted: 0,
        before,
        after,
        message: 'Silinecek harici etkinlik yok. Şehir/kategori sayıları güncellendi.'
      });
    }

    const result = await purgeScrapedEvents();
    const after = await getScrapedEventsSummary();

    return NextResponse.json({
      ok: true,
      deleted: result.deleted,
      breakdown: result.breakdown,
      feedPostsUnlinked: result.feedPostsUnlinked,
      ordersRemoved: result.ordersRemoved,
      archived: result.archived,
      ordersProtected: result.ordersProtected,
      before,
      after,
      message: `${result.deleted} harici etkinlik silindi, ${result.archived} etkinlik siparişi/bileti olduğu için arşivlendi (${result.ordersProtected} sipariş korundu). ${after.publishedInternal} onaylı internal etkinlik kaldı.`
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
