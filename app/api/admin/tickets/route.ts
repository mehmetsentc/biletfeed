import { NextRequest, NextResponse } from 'next/server';
import { guardAdminRead } from '@/lib/auth/guard-admin-api';
import { hasAdminPermission } from '@/lib/auth/admin-permissions';
import { searchAdminTickets } from '@/lib/services/ticket-admin';
import { ticketSearchScope, toAdminTicketDto } from '@/lib/admin/ticket-dto';

export async function GET(request: NextRequest) {
  const guard = await guardAdminRead('tickets.view');
  if ('error' in guard) return guard.error;
  const { access } = guard.ctx;

  const q = request.nextUrl.searchParams.get('q')?.trim().slice(0, 120) ?? '';
  const canManage = hasAdminPermission(access, 'tickets.manage');
  if (q.length < 2) {
    return NextResponse.json({ tickets: [], canManage });
  }

  const sensitive = access.isSuperAdmin || canManage;
  const tickets = await searchAdminTickets(q, 50, ticketSearchScope({ sensitive }));
  return NextResponse.json({
    tickets: tickets.map((t) => toAdminTicketDto(t, { fullPii: access.isSuperAdmin })),
    canManage,
    scope: sensitive ? 'full' : 'basic'
  });
}
