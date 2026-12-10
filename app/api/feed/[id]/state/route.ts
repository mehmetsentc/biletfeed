import { NextRequest, NextResponse } from 'next/server';
import { verifySessionCookie } from '@/lib/auth/session';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { getFeedInteractionState, FeedPostNotPublicError } from '@/lib/services/feed';
import { rateLimitOrNull } from '@/lib/security/rate-limit';

type Params = { params: Promise<{ id: string }> };

const NO_STORE = { 'Cache-Control': 'private, no-store' };
const UUID_RE = /^[0-9a-f-]{36}$/i;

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

/**
 * Kullanıcıya özel etkileşim durumu. Haber sayfası ISR ile önbelleğe alındığı
 * için bu bilgi sayfa HTML'ine konmaz (hesaplar arası sızıntı olurdu); istemci
 * buradan, önbelleksiz çeker.
 */
export async function GET(request: NextRequest, { params }: Params) {
  const limited = rateLimitOrNull(request, 'feed-state', 120, 60_000);
  if (limited) return limited;
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Haber bulunamadı' }, { status: 404, headers: NO_STORE });

  const userId = await resolveUserId();
  try {
    const state = await getFeedInteractionState(id, userId);
    return NextResponse.json({ signedIn: Boolean(userId), ...state }, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof FeedPostNotPublicError) {
      return NextResponse.json({ error: 'Haber bulunamadı' }, { status: 404, headers: NO_STORE });
    }
    throw err;
  }
}
