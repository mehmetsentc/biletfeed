import { NextRequest, NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/auth/csrf';
import { verifySessionCookie } from '@/lib/auth/session';
import { cancelTicketTransfer } from '@/lib/services/ticket-transfers';
import { TransferError, transferErrorStatus } from '@/lib/tickets/transfer-policy';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RouteParams = { params: Promise<{ transferId: string }> };

/** Bekleyen aktarımı gönderen (biletin mevcut sahibi) iptal eder. Finansal işlem yok. */
export async function POST(request: NextRequest, { params }: RouteParams) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Geçersiz istek' }, { status: 403 });
  }
  const session = await verifySessionCookie();
  if (!session) return NextResponse.json({ error: 'Giriş gerekli' }, { status: 401 });

  const { transferId } = await params;
  if (!UUID.test(transferId)) {
    return NextResponse.json({ error: 'Aktarım bulunamadı' }, { status: 404 });
  }

  try {
    const result = await cancelTicketTransfer({ transferId, firebaseUid: session.uid });
    return NextResponse.json({ success: true, ...result });
  } catch (e) {
    if (e instanceof TransferError) {
      return NextResponse.json({ error: e.message, code: e.code }, { status: transferErrorStatus(e.code) });
    }
    console.error('[transfer.cancel] beklenmeyen hata', e instanceof Error ? e.name : 'unknown');
    return NextResponse.json({ error: 'Aktarım iptal edilemedi' }, { status: 500 });
  }
}
