import { NextResponse } from 'next/server';
import { guardAdminRead } from '@/lib/auth/guard-admin-api';
import { getFinanceOverview } from '@/lib/services/admin-finance';

export const dynamic = 'force-dynamic';

/** GÖREV 02 — finansal inceleme kuyruğu (orders.refund yetkisi) */
export async function GET() {
  const guard = await guardAdminRead('orders.refund');
  if ('error' in guard) return guard.error;
  const data = await getFinanceOverview();
  return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
}
