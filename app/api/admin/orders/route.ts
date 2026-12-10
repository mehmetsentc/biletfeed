import { NextResponse } from 'next/server';
import { guardAdminRead } from '@/lib/auth/guard-admin-api';
import { listOrdersForAdmin } from '@/lib/services/orders';
import { maskDisplayName, maskEmail } from '@/lib/admin/pii';

export async function GET() {
  const guard = await guardAdminRead('orders.view');
  if ('error' in guard) return guard.error;
  const full = guard.ctx.access.isSuperAdmin;

  const orders = await listOrdersForAdmin({ limit: 200 });

  // Müşteri e-postası süper admin dışına maskeli; işlem kaydından yalnız
  // durum/tutar/sağlayıcı gider (sağlayıcı referansı gönderilmez).
  return NextResponse.json({
    orders: orders.map((o) => {
      const tx = o.transactions[0] ?? null;
      return {
        id: o.id,
        status: o.status,
        total: o.total,
        commission: o.commission,
        provider: o.paymentProvider,
        paidAt: o.paidAt,
        createdAt: o.createdAt,
        user: o.user
          ? {
              displayName: full ? o.user.displayName : maskDisplayName(o.user.displayName, o.user.email),
              email: full ? o.user.email : maskEmail(o.user.email)
            }
          : null,
        event: o.event,
        organizer: o.organizer,
        transaction: tx
          ? { status: tx.status, amount: tx.amount, currency: tx.currency, provider: tx.provider, createdAt: tx.createdAt }
          : null
      };
    }),
    total: orders.length
  });
}
