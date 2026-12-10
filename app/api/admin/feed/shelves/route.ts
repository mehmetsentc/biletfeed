import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { guardAdminMutation, guardAdminRead } from '@/lib/auth/guard-admin-api';
import { listFeedShelfSettings, saveFeedShelfSettings } from '@/lib/services/feed';
import { revalidatePublicFeedSurfaces } from '@/lib/feed/revalidate-public';
import { zodErrorMessage } from '@/lib/api/zod-validation';

const NO_STORE = { 'Cache-Control': 'private, no-store' };

/** Feed kategori raflarının sırası ve görünürlüğü (feed.view okur, feed.manage yazar). */
export async function GET() {
  const guard = await guardAdminRead('feed.view');
  if ('error' in guard) return guard.error;
  return NextResponse.json({ shelves: await listFeedShelfSettings() }, { headers: NO_STORE });
}

const bodySchema = z.object({
  order: z
    .array(z.object({ id: z.string().uuid(), isActive: z.boolean() }))
    .min(1)
    .max(50)
});

export async function PUT(request: NextRequest) {
  const guard = await guardAdminMutation(request, 'feed.manage');
  if ('error' in guard) return guard.error;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: zodErrorMessage(parsed.error) }, { status: 400, headers: NO_STORE });
  }
  try {
    const shelves = await saveFeedShelfSettings(parsed.data.order);
    revalidatePublicFeedSurfaces();
    return NextResponse.json({ shelves }, { headers: NO_STORE });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Kaydedilemedi';
    return NextResponse.json({ error: message }, { status: 409, headers: NO_STORE });
  }
}
