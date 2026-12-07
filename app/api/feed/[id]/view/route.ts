import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isSameOriginRequest } from '@/lib/auth/csrf';
import { recordFeedView } from '@/lib/services/feed';
import { rateLimitOrNull } from '@/lib/security/rate-limit';

type Params = { params: Promise<{ id: string }> };

const idSchema = z.string().uuid();

/** Haber görüntülenme sayacı — yazma istek içinde beklenir (fire-and-forget yok). */
export async function POST(request: NextRequest, { params }: Params) {
  const limited = rateLimitOrNull(request, 'feed-view', 120, 60_000);
  if (limited) return limited;
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Geçersiz istek' }, { status: 403 });
  }

  const { id } = await params;
  if (!idSchema.safeParse(id).success) {
    return NextResponse.json({ error: 'Geçersiz id' }, { status: 400 });
  }

  try {
    await recordFeedView(id);
  } catch (error) {
    // Sayaç kritik değil: ziyaretçiye 500 göstermeyiz, ama loglarız.
    console.error('[feed] view record failed', id, error instanceof Error ? error.message : error);
    return NextResponse.json({ success: false }, { status: 202 });
  }
  return NextResponse.json({ success: true });
}
