import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Receipt } from 'lucide-react';
import { verifySessionCookie } from '@/lib/auth/session';
import { createPageMetadata } from '@/lib/seo/metadata';
import { SettingsPageHeader } from '@/components/account/settings-form';
import { EmptyState } from '@/components/ui/empty-state';
import { EventCoverFrame } from '@/components/events/event-cover-media';
import {
  listOrderHistory,
  ORDER_HISTORY_PAGE_SIZE,
  type OrderHistoryRow,
  type OrderHistoryStatusKey
} from '@/lib/account/order-history';

export const dynamic = 'force-dynamic';

export const metadata = createPageMetadata({
  noIndex: true,
  title: 'Siparişlerim',
  path: '/siparislerim'
});

const STATUS: Record<OrderHistoryStatusKey, { label: string; className: string; hint: string }> = {
  paid: {
    label: 'Tamamlandı',
    className: 'bg-[var(--bf-success-soft)] text-[var(--success-text)]',
    hint: 'Biletleriniz Biletlerim sayfasında.'
  },
  pending: {
    label: 'Ödeme bekleniyor',
    className: 'bg-[var(--bf-warning-soft)] text-[var(--warning-text)]',
    hint: 'Ödeme tamamlanmadı; bilet oluşturulmadı.'
  },
  expired: {
    label: 'Süresi doldu',
    className: 'bg-[var(--bf-muted-surface)] text-muted-foreground',
    hint: 'Ödeme süresi içinde tamamlanmadı; ücret alınmadı ise bilet oluşturulmadı.'
  },
  cancelled: {
    label: 'İptal edildi',
    className: 'bg-[var(--bf-muted-surface)] text-muted-foreground',
    hint: 'Sipariş iptal edildi.'
  },
  refunded: {
    label: 'İade edildi',
    className: 'bg-[var(--bf-info-soft)] text-[var(--bf-info-text)]',
    hint: 'İade kaydı oluşturuldu. Bankanıza yansıma süresi bankaya göre değişir.'
  }
};

const money = (n: number) =>
  n > 0 ? `${n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₺` : 'Ücretsiz';
const dateTime = (d: Date) =>
  d.toLocaleString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' });
const dateOnly = (d: Date) =>
  d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Istanbul' });

function OrderCard({ order }: { order: OrderHistoryRow }) {
  const s = STATUS[order.status];
  return (
    <li className="rounded-[var(--radius-card)] border border-border bg-card p-4 shadow-[var(--shadow-sm)] md:p-5">
      <div className="flex gap-4">
        {order.event.coverImage ? (
          <EventCoverFrame src={order.event.coverImage} alt="" sizes="80px" className="size-16 shrink-0 rounded-xl bg-muted md:size-20" unoptimized />
        ) : (
          <div className="size-16 shrink-0 rounded-xl bg-[var(--bf-muted-surface)] md:size-20" aria-hidden />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h2 className="line-clamp-2 font-semibold">
              {order.event.slug ? (
                <Link href={`/etkinlik/${order.event.slug}`} className="hover:underline">
                  {order.event.title}
                </Link>
              ) : (
                order.event.title
              )}
            </h2>
            <span className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${s.className}`}>
              {s.label}
            </span>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {dateOnly(order.event.startDate)}
            {order.event.city ? ` · ${order.event.city}` : ''}
          </p>
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-4 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-xs text-muted-foreground">Sipariş no</dt>
          <dd className="font-mono font-medium">{order.shortId}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Tarih</dt>
          <dd className="font-medium">{dateTime(order.createdAt)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Bilet</dt>
          <dd className="font-medium">
            {order.items.map((i) => `${i.quantity} × ${i.name}`).join(', ') || '—'}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Toplam</dt>
          <dd className="font-semibold">{money(order.total)}</dd>
        </div>
      </dl>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">{s.hint}</p>
        {order.status === 'paid' && order.ticketCount > 0 && (
          <Link
            href="/biletlerim"
            className="inline-flex min-h-10 items-center rounded-full border border-border px-4 text-sm font-semibold hover:bg-[var(--bf-muted-surface)] focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]"
          >
            Biletleri gör ({order.ticketCount})
          </Link>
        )}
      </div>
    </li>
  );
}

export default async function OrderHistoryPage({
  searchParams
}: {
  searchParams: Promise<{ sayfa?: string }>;
}) {
  const session = await verifySessionCookie();
  if (!session) redirect('/giris?redirect=/siparislerim');

  const { sayfa } = await searchParams;
  const page = Math.max(1, Number.parseInt(sayfa ?? '1', 10) || 1);
  const result = await listOrderHistory(session.uid, page).catch(() => undefined);
  const pages = result ? Math.max(1, Math.ceil(result.total / ORDER_HISTORY_PAGE_SIZE)) : 1;

  return (
    <div className="max-w-4xl space-y-6">
      <SettingsPageHeader
        title="Siparişlerim"
        description="Satın aldığınız ve rezerve ettiğiniz siparişler. Fatura ve iade talepleri şu an bu sayfadan yapılmıyor; destek sayfasından yazabilirsiniz."
      />

      {result === undefined ? (
        <div role="alert" className="rounded-[var(--radius-card)] border border-[var(--bf-danger)]/30 bg-[var(--bf-danger-soft)] p-4 text-sm text-[var(--danger-text)]">
          Siparişleriniz şu an yüklenemedi. Sayfayı yenileyin; sorun sürerse destekle iletişime geçin.
        </div>
      ) : !result || result.rows.length === 0 ? (
        <EmptyState
          icon={Receipt}
          title="Henüz siparişiniz yok"
          description="Bir etkinlik için bilet aldığınızda siparişiniz burada görünür."
          action={{ label: 'Etkinlikleri keşfet', href: '/etkinlikler' }}
        />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{result.total} sipariş</p>
          <ul className="space-y-4">
            {result.rows.map((o) => (
              <OrderCard key={o.id} order={o} />
            ))}
          </ul>
          {pages > 1 && (
            <nav aria-label="Sipariş sayfaları" className="flex items-center justify-between gap-3 text-sm">
              {page > 1 ? (
                <Link href={`/siparislerim?sayfa=${page - 1}`} className="font-semibold hover:underline">← Önceki</Link>
              ) : <span />}
              <span className="text-muted-foreground">{page} / {pages}</span>
              {page < pages ? (
                <Link href={`/siparislerim?sayfa=${page + 1}`} className="font-semibold hover:underline">Sonraki →</Link>
              ) : <span />}
            </nav>
          )}
        </>
      )}
    </div>
  );
}
