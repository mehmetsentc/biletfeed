import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/** Liveness: süreç yanıt veriyor mu? Veritabanına veya dış servislere dokunmaz. */
export function GET() {
  return NextResponse.json({ status: 'ok' }, { headers: { 'Cache-Control': 'no-store' } });
}
