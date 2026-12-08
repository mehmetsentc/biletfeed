import { NextRequest, NextResponse } from 'next/server';
import { guardAdminMutation, guardAdminRead } from '@/lib/auth/guard-admin-api';
import { createEditorialEvent, editorialEventSchema } from '@/lib/services/editorial-events';
import {
  adminEventEditorHasActiveFilter,
  listAdminEditorEvents
} from '@/lib/services/admin-events';

export async function GET(request: NextRequest) {
  const guard = await guardAdminRead('events.view');
  if ('error' in guard) return guard.error;

  const { searchParams } = new URL(request.url);
  const filterInput = {
    kategori: searchParams.get('kategori') ?? undefined,
    sehir: searchParams.get('sehir') ?? undefined,
    tarih: searchParams.get('tarih') ?? undefined,
    q: searchParams.get('q') ?? undefined
  };

  const { rows } = await listAdminEditorEvents({
    ...filterInput,
    upcomingOnly: !adminEventEditorHasActiveFilter(filterInput)
  });

  return NextResponse.json({
    events: rows,
    total: rows.length
  });
}

/**
 * GÖREV 06.3: manuel editoryal etkinlik. CSRF + `events.manage`. BiletFeed
 * satışı açılmaz; yinelenen şüphesinde 409 + aday listesi döner.
 */
export async function POST(request: NextRequest) {
  const guard = await guardAdminMutation(request, 'events.manage');
  if ('error' in guard) return guard.error;

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: 'Geçersiz JSON' }, { status: 400 });
  }
  const parsed = editorialEventSchema.safeParse(json);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return NextResponse.json(
      { error: first ? `${first.path.join('.')}: ${first.message}` : 'Geçersiz veri' },
      { status: 400 }
    );
  }

  try {
    const result = await createEditorialEvent(parsed.data, guard.ctx.session.uid);
    if (!result.ok) {
      if (result.reason === 'duplicate') {
        return NextResponse.json(
          { error: 'Olası yinelenen etkinlik. İnceleyip confirmDuplicate ile tekrar gönderin.', duplicates: result.duplicates },
          { status: 409 }
        );
      }
      return NextResponse.json({ error: 'Organizatör bulunamadı' }, { status: 404 });
    }
    console.info('[admin-editorial] etkinlik oluşturuldu', { eventIds: result.eventIds, by: guard.ctx.session.uid });
    return NextResponse.json({ success: true, ...result }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Oluşturulamadı';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
