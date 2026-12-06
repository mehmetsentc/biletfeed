import { NextRequest, NextResponse } from 'next/server';
import {
  verifyPanelSessionCookie,
  isScannerScopedSession
} from '@/lib/auth/session';
import { getUserProfileByFirebaseUid } from '@/lib/services/user-queries';

export async function GET(request: NextRequest) {
  try {
    const gateContext = request.nextUrl.searchParams.get('scope') === 'gate';
    const session = await verifyPanelSessionCookie({ allowScanner: gateContext });
    if (!session) {
      return NextResponse.json({ user: null }, { status: 401 });
    }

    // Kapı kodu oturumu: yalnızca kapı terminali için asgari kimlik
    if (isScannerScopedSession(session)) {
      return NextResponse.json({
        user: {
          uid: session.uid,
          email: session.email || '',
          displayName: 'Kapı terminali',
          role: 'ROLE_USER',
          scannerOnly: true,
          favorites: [],
          following: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }
      });
    }

    const user = await getUserProfileByFirebaseUid(session.uid, session.email);

    if (!user) {
      return NextResponse.json({
        user: {
          uid: session.uid,
          email: session.email || '',
          displayName: session.email?.split('@')[0] || 'Organizatör',
          role: session.role,
          favorites: [],
          following: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }
      });
    }

    return NextResponse.json({ user });
  } catch {
    return NextResponse.json({ user: null }, { status: 401 });
  }
}
