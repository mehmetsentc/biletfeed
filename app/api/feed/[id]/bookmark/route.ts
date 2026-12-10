import { NextRequest, NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/auth/csrf';
import { verifySessionCookie } from '@/lib/auth/session';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { toggleFeedBookmark, removeFeedBookmark, FeedPostNotPublicError } from '@/lib/services/feed';
import { rateLimitOrNull } from '@/lib/security/rate-limit';

type Params = { params: Promise<{ id: string }> };

async function resolveUserId() {
  const session = await verifySessionCookie();
  if (!session) return null;
  await ensureDbConnection();
  const user = await prisma.user.findFirst({
    where: { firebaseUid: session.uid, deletedAt: null },
    select: { id: true }
  });
  return user?.id ?? null;
}

export async function POST(request: NextRequest, { params }: Params) {
  const limited = rateLimitOrNull(request, 'feed-bookmark', 60, 60_000);
  if (limited) return limited;
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Geçersiz istek' }, { status: 403 });
  }

  const userId = await resolveUserId();
  if (!userId) return NextResponse.json({ error: 'Giriş gerekli' }, { status: 401 });

  const { id } = await params;
  try {
    const result = await toggleFeedBookmark(id, userId);
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof FeedPostNotPublicError) {
      return NextResponse.json({ error: 'Haber bulunamadı' }, { status: 404 });
    }
    throw err;
  }
}

const UUID_RE = /^[0-9a-f-]{36}$/i;

/** Kaydı kaldır (idempotent). Kayıtlar sayfası bunu kullanır; toggle değil. */
export async function DELETE(request: NextRequest, { params }: Params) {
  const limited = rateLimitOrNull(request, 'feed-bookmark', 60, 60_000);
  if (limited) return limited;
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Geçersiz istek' }, { status: 403 });
  }
  const userId = await resolveUserId();
  if (!userId) return NextResponse.json({ error: 'Giriş gerekli' }, { status: 401 });
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Haber bulunamadı' }, { status: 404 });
  const result = await removeFeedBookmark(id, userId);
  return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
}
