import { NextRequest, NextResponse } from 'next/server';
import { guardAdminRead } from '@/lib/auth/guard-admin-api';
import { getFinanceOverview, parseFinanceFilters } from '@/lib/services/admin-finance';

export const dynamic = 'force-dynamic';

/** GÖREV 02/03 — finansal kontrol merkezi + inceleme kuyruğu (orders.refund yetkisi) */
export async function GET(request: NextRequest) {
  const guard = await guardAdminRead('orders.refund');
  if ('error' in guard) return guard.error;
  const data = await getFinanceOverview(new Date(), parseFinanceFilters(request.nextUrl.searchParams));
  return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
}
