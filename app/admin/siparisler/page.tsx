import Link from 'next/link';
import { ShoppingCart, CreditCard, Clock, RotateCcw, XCircle } from 'lucide-react';
import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { hasAdminPermission } from '@/lib/auth/admin-permissions';
import {
  ORDER_KIND_VALUES,
  ORDER_SORT_VALUES,
  ORDER_STATUS_VALUES,
  ORDER_TAB_VALUES,
  getAdminOrderStatusCounts,
  listAdminOrders
} from '@/lib/services/admin-orders-list';
import { firstParam, parseEnum, parsePage, parseQuery, buildListHref, type RawSearchParams } from '@/lib/admin/list-params';
import { maskDisplayName, maskEmail } from '@/lib/admin/pii';
import { formatSeatsLabel } from '@/lib/tickets/seat-label';
import { adminHref } from '@/lib/config/domain';
import { AdminListFooter, AdminListToolbar } from '@/components/admin/control-center/list-toolbar';
import { AdminPageHeader, MetricCard, StatusPill, formatDateTime, formatTRY, type StatusTone } from '@/components/admin/control-center/ui';
import {
  AdminCard,
  AdminCardList,
  AdminTable,
  AdminTableError,
  AdminTabs,
  AdminTd,
  AdminTr
} from '@/components/admin/control-center/data-table';
import { AdminOrderActions } from '@/components/admin/admin-order-actions';
import { EmptyState } from '@/components/ui/empty-state';

export const dynamic = 'force-dynamic';

const STATUS: Record<string, { label: string; tone: StatusTone }> = {
  paid: { label: 'Ödendi', tone: 'ok' },
  pending: { label: 'Ödeme bekliyor', tone: 'warn' },
  cancelled: { label: 'İptal edilmiş işlem', tone: 'neutral' },
  refunded: { label: 'İade edildi', tone: 'info' }
};

const KIND_LABEL: Record<string, string> = { ucretli: 'Ücretli', ucretsiz: 'Ücretsiz', davetiye: 'Davetiye' };

/**
 * Sipariş merkezi. Eski "İşlemler" ve "Siparişler" ekranları aynı sipariş
 * kayıtlarını gösteriyordu; tek yerde, sekmeyle ayrıldı:
 * - Tüm siparişler
 * - Ödeme işlemleri (sağlayıcıya giden ücretli siparişler; ödendi/iade)
 * İade incelemeleri ayrı yetkiyle (orders.refund) kendi ekranında kalır.
 * Sipariş durumu, ödeme ve iade mantığı değişmedi; iade düğmesi yalnız
 * orders.refund yetkisinde görünür ve uç da aynı yetkiyi ister.
 */
export default async function AdminOrdersPage({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  const access = await enforceAdminPageAccess('/admin/siparisler');
  const canRefund = hasAdminPermission(access, 'orders.refund');
  const full = access.isSuperAdmin;
  const sp = await searchParams;

  const tab = parseEnum(sp, 'sekme', ORDER_TAB_VALUES) ?? 'tumu';
  const f = {
    tab,
    q: parseQuery(sp),
    status: parseEnum(sp, 'durum', ORDER_STATUS_VALUES),
    kind: parseEnum(sp, 'tur', ORDER_KIND_VALUES),
    eventId: firstParam(sp, 'etkinlik'),
    sort: parseEnum(sp, 'sirala', ORDER_SORT_VALUES),
    from: firstParam(sp, 'baslangic'),
    to: firstParam(sp, 'bitis'),
    page: parsePage(sp)
  };
  const current = {
    sekme: tab === 'tumu' ? undefined : tab,
    q: f.q,
    durum: f.status,
    tur: f.kind,
    etkinlik: f.eventId,
    sirala: f.sort,
    baslangic: f.from,
    bitis: f.to,
    sayfa: firstParam(sp, 'sayfa')
  };
  const basePath = adminHref('/siparisler');
  const filtered = Boolean(f.q || f.status || f.kind || f.eventId || f.from || f.to);

  const [data, counts] = await Promise.all([listAdminOrders(f), getAdminOrderStatusCounts()]);
  const metric = (k: string) => (counts ? { ok: true as const, value: counts[k] ?? 0 } : null);
  const allCount = counts ? Object.values(counts).reduce((a, b) => a + b, 0) : 0;

  const customer = (u: { displayName: string | null; email: string } | null) => {
    if (!u) return { name: '—', email: '—' };
    return full
      ? { name: u.displayName || '—', email: u.email }
      : { name: maskDisplayName(u.displayName, u.email), email: maskEmail(u.email) };
  };
  const kindOf = (o: { total: number; purchasedTickets: { invitation: { id: string } | null }[] }) =>
    o.purchasedTickets.some((t) => t.invitation) ? 'Davetiye' : o.total > 0 ? 'Ücretli' : 'Ücretsiz';
  const status = (s: string) => {
    const v = STATUS[s] ?? { label: s, tone: 'neutral' as const };
    return <StatusPill tone={v.tone}>{v.label}</StatusPill>;
  };

  return (
    <div>
      <AdminPageHeader
        eyebrow="Satış ve Bilet"
        title="Siparişler"
        description="Tüm siparişler ve ödeme işlemleri tek yerde. Tutarlar sipariş kaydıdır; sağlayıcı mutabakatı Muhasebe'dedir."
        actions={
          canRefund ? (
            <Link
              href={adminHref('/iade-islemleri')}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-border px-4 text-sm font-semibold hover:bg-[var(--bf-muted-surface)]"
            >
              <RotateCcw className="size-4" aria-hidden /> İade incelemeleri
            </Link>
          ) : undefined
        }
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Ödenmiş sipariş" metric={metric('paid')} icon={CreditCard} hint={counts ? `${allCount.toLocaleString('tr-TR')} siparişten` : undefined} />
        <MetricCard label="Ödeme bekleyen" metric={metric('pending')} icon={Clock} />
        <MetricCard label="İade edilmiş" metric={metric('refunded')} icon={RotateCcw} />
        <MetricCard label="İptal edilmiş işlem" metric={metric('cancelled')} icon={XCircle} />
      </div>

      <div className="mb-4">
        <AdminTabs
          label="Sipariş görünümleri"
          active={tab}
          tabs={[
            { key: 'tumu', label: 'Tüm siparişler', href: buildListHref(basePath, { ...current, sekme: undefined }, {}) },
            { key: 'odemeler', label: 'Ödeme işlemleri', href: buildListHref(basePath, { ...current, sekme: 'odemeler' }, {}) }
          ]}
        />
      </div>

      <section className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-card shadow-[var(--shadow-sm)]">
        <div className="border-b border-border p-4">
          <AdminListToolbar
            action={basePath}
            query={f.q}
            searchPlaceholder="Etkinlik, organizatör veya tam sipariş no"
            keep={{ sekme: current.sekme }}
            hasFilters={filtered}
            selects={[
              { name: 'durum', label: 'Durum', value: f.status, options: [{ value: '', label: 'Tümü' }, ...ORDER_STATUS_VALUES.map((v) => ({ value: v, label: STATUS[v].label }))] },
              { name: 'tur', label: 'Tür', value: f.kind, options: [{ value: '', label: 'Tümü' }, ...ORDER_KIND_VALUES.map((v) => ({ value: v, label: KIND_LABEL[v] }))] },
              {
                name: 'etkinlik',
                label: 'Etkinlik',
                value: f.eventId,
                options: [{ value: '', label: 'Tüm etkinlikler' }, ...(data.ok ? data.events.map((e) => ({ value: e.id, label: e.title })) : [])]
              },
              { name: 'sirala', label: 'Sıralama', value: f.sort, options: [{ value: '', label: 'En yeni' }, { value: 'eski', label: 'En eski' }, { value: 'tutar', label: 'Tutar (yüksek)' }] }
            ]}
          >
            <label className="flex flex-col gap-1 md:w-40">
              <span className="text-xs font-medium text-muted-foreground">Başlangıç</span>
              <input type="date" name="baslangic" defaultValue={f.from} className="h-11 rounded-xl border border-border bg-background px-3 text-sm" />
            </label>
            <label className="flex flex-col gap-1 md:w-40">
              <span className="text-xs font-medium text-muted-foreground">Bitiş</span>
              <input type="date" name="bitis" defaultValue={f.to} className="h-11 rounded-xl border border-border bg-background px-3 text-sm" />
            </label>
          </AdminListToolbar>
        </div>

        {!data.ok ? (
          <AdminTableError>Siparişler okunamadı. Bu bir “sipariş yok” durumu değildir; biraz sonra tekrar deneyin.</AdminTableError>
        ) : data.rows.length === 0 ? (
          <div className="p-6">
            <EmptyState
              size="compact"
              icon={ShoppingCart}
              title={filtered ? 'Filtreye uyan sipariş yok' : tab === 'odemeler' ? 'Henüz ödeme işlemi yok' : 'Henüz sipariş yok'}
              description={filtered ? 'Filtreleri gevşetip tekrar deneyin.' : 'Satış başladığında siparişler burada görünür.'}
            />
          </div>
        ) : (
          <>
            <AdminTable
              caption="Sipariş listesi"
              columns={[
                { label: 'Tarih' },
                { label: 'Etkinlik' },
                { label: 'Müşteri' },
                { label: 'Bilet' },
                { label: 'Tutar', align: 'right' },
                { label: tab === 'odemeler' ? 'Sağlayıcı' : 'Tür' },
                { label: 'Durum' },
                { srLabel: 'İşlemler' }
              ]}
            >
              {data.rows.map((o) => {
                const c = customer(o.user);
                const qty = o.items.reduce((s, i) => s + i.quantity, 0);
                const seats = formatSeatsLabel(o.purchasedTickets);
                return (
                  <AdminTr key={o.id}>
                    <AdminTd nowrap muted>
                      {formatDateTime(o.createdAt)}
                      <p className="font-mono text-[11px]">{o.id.slice(0, 8)}</p>
                    </AdminTd>
                    <AdminTd>
                      <p className="line-clamp-1 max-w-[260px] font-medium">{o.event?.title ?? '—'}</p>
                      <p className="text-xs text-muted-foreground">{o.organizer?.name ?? '—'}</p>
                    </AdminTd>
                    <AdminTd>
                      <p>{c.name}</p>
                      <p className="text-xs text-muted-foreground">{c.email}</p>
                    </AdminTd>
                    <AdminTd>
                      <p className="line-clamp-1 max-w-[200px]">{o.items.map((i) => i.ticketType.name).join(', ') || '—'}</p>
                      <p className="text-xs text-muted-foreground">
                        {qty} adet{seats && seats !== '—' ? ` · ${seats}` : ''}
                      </p>
                    </AdminTd>
                    <AdminTd align="right" nowrap className="font-semibold">{formatTRY(o.total)}</AdminTd>
                    <AdminTd nowrap muted>{tab === 'odemeler' ? o.paymentProvider : kindOf(o)}</AdminTd>
                    <AdminTd>{status(o.status)}</AdminTd>
                    <AdminTd>
                      <div className="flex justify-end">
                        {canRefund ? <AdminOrderActions orderId={o.id} status={o.status} total={o.total} /> : <span className="text-xs text-muted-foreground">—</span>}
                      </div>
                    </AdminTd>
                  </AdminTr>
                );
              })}
            </AdminTable>
            <AdminCardList>
              {data.rows.map((o) => {
                const c = customer(o.user);
                return (
                  <AdminCard
                    key={o.id}
                    title={o.event?.title ?? '—'}
                    meta={
                      <>
                        <p>{formatDateTime(o.createdAt)} · {o.organizer?.name ?? '—'}</p>
                        <p>{c.name} · {c.email}</p>
                        <p className="font-semibold text-foreground">{formatTRY(o.total)} · {tab === 'odemeler' ? o.paymentProvider : kindOf(o)}</p>
                      </>
                    }
                    badges={status(o.status)}
                    actions={canRefund && o.status === 'paid' ? <AdminOrderActions orderId={o.id} status={o.status} total={o.total} /> : undefined}
                  />
                );
              })}
            </AdminCardList>
          </>
        )}
        {data.ok && <AdminListFooter basePath={basePath} current={current} page={f.page} shown={data.rows.length} total={data.total} />}
      </section>
    </div>
  );
}
