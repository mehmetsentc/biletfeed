import { NextRequest, NextResponse } from 'next/server';
import { guardAdminAutomationOrMutation } from '@/lib/auth/guard-admin-api';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { purgeScrapedEvents } from '@/lib/services/purge-scraped-events';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const guard = await guardAdminAutomationOrMutation(request, 'events.scrape');
  if ('error' in guard) return guard.error;

  await ensureDbConnection();

  try {
    const count = await prisma.event.count({
      where: { externalPlatform: 'BUBILET' }
    });

    if (count === 0) {
      return NextResponse.json({ ok: true, deleted: 0, message: 'BUBILET etkinliği yok' });
    }

    // Doğrudan deleteMany yerine güvenli temizlik: siparişi/bileti olan
    // etkinlik silinmez, arşivlenir. Yalnızca harici (scraper) etkinlikler.
    const result = await purgeScrapedEvents({ externalPlatform: 'BUBILET' });

    return NextResponse.json({
      ok: true,
      deleted: result.deleted,
      archived: result.archived,
      ordersProtected: result.ordersProtected,
      message: `${result.deleted} BUBILET etkinliği silindi, ${result.archived} arşivlendi`
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
