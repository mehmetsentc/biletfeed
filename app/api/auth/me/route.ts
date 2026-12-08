import { NextResponse } from 'next/server';
import {
  verifySessionCookie,
} from '@/lib/auth/session';
import { attachSharedSessionCookie } from '@/lib/auth/session-cookie-refresh';
import { getUserProfileByFirebaseUid } from '@/lib/services/user-queries';

async function handleGet() {
  try {
    const session = await verifySessionCookie();
    if (!session) {
      return NextResponse.json({ user: null }, { status: 401 });
    }

    const user = await getUserProfileByFirebaseUid(session.uid, session.email);

    const payload = user
      ? { user }
      : {
          user: {
            uid: session.uid,
            email: session.email || '',
            displayName: session.email?.split('@')[0] || 'Kullanıcı',
            role: session.role,
            favorites: [],
            following: [],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          }
        };

    const response = NextResponse.json(payload);
    return attachSharedSessionCookie(response, session);
  } catch {
    return NextResponse.json({ user: null }, { status: 401 });
  }
}

/**
 * Kimlik yanıtı kullanıcıya özeldir: paylaşılan önbellek (CDN/proxy) ve
 * tarayıcı geçmiş önbelleği tutmamalı — hesap değişiminde eski kullanıcının
 * profili geri gelmesin.
 */
export async function GET() {
  const response = await handleGet();
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}
