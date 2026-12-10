import Link from 'next/link';
import { CalendarSearch, ExternalLink } from 'lucide-react';
import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { hasAdminPermission } from '@/lib/auth/admin-permissions';
import {
  EVENT_SALES,
  EVENT_SOURCES,
  EVENT_STATUSES,
  EVENT_STATUS_LABELS,
  EVENT_TIMES,
  eventCenterQuery,
  hasEventCenterFilter,
  listEventCenter,
  parseEventCenterFilters,
  type EventCenterRow
} from '@/lib/services/admin-event-center';
import type { RawSearchParams } from '@/lib/admin/list-params';
import { AdminListFooter, AdminListToolbar } from '@/components/admin/control-center/list-toolbar';
import { AdminPageHeader, StatusPill, formatDateTime, type StatusTone } from '@/components/admin/control-center/ui';
import { CancelEventButton } from '@/components/admin/cancel-event-button';
import { EventCoverFrame } from '@/components/events/event-cover-media';
import { EmptyState } from '@/components/ui/empty-state';
import { adminHref, siteHref } from '@/lib/config/domain';

export const dynamic = 'force-dynamic';

const STATUS_TONE: Record<string, StatusTone> = {
  draft: 'neutral',
  pending: 'warn',
  published: 'ok',
  cancelled: 'error',
  completed: 'info'
};

function SourceBadge({ row }: { row: EventCenterRow }) {
  return row.listingType === 'internal' ? (
    <span className="inline-flex items-center rounded-full bg-primary px-2 py-0.5 text-[11px] font-bold text-primary-foreground">
      BiletFeed
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
      Harici{row.externalPlatform ? ` · ${row.externalPlatform}` : ''}
    </span>
  );
}

function SaleState({ row }: { row: EventCenterRow }) {
  if (row.listingType !== 'internal') return <span className="text-xs text-muted-foreground">Satış dış sitede</span>;
  const onSale = row.status === 'published' && row.startDate > new Date() && row._count.ticketTypes > 0;
  return onSale ? (
    <StatusPill tone="ok">Satışta</StatusPill>
  ) : (
    <StatusPill tone="neutral">Satış kapalı</StatusPill>
  );
}

export default async function AdminEventsPage({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  const access = await enforceAdminPageAccess('/admin/etkinlikler');
  const canManage = hasAdminPermission(access, 'events.manage');
  const f = parseEventCenterFilters(await searchParams);
  const current = eventCenterQuery(f);
  const basePath = adminHref('/etkinlikler');
  const data = await listEventCenter(f);
  const filtered = hasEventCenterFilter(f);

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Etkinlik Yönetimi"
        title="Tüm Etkinlikler"
        description="BiletFeed biletli (iç) ve dış sitelerden toplanan (harici) etkinlikler ayrı etiketlenir. Filtreler adres çubuğunda tutulur."
        actions={
          <Link
            href={adminHref('/etkinlik-onay')}
            className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-sm font-semibold text-foreground hover:bg-[var(--bf-muted-surface)]"
          >
            Onay bekleyenler
          </Link>
        }
      />

      <section className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-card shadow-[var(--shadow-sm)]">
        <div className="border-b border-border p-4">
          <AdminListToolbar
            action={basePath}
            query={f.q}
            searchPlaceholder="Başlık, kısa adres veya organizatör"
            hasFilters={filtered}
            selects={[
              { name: 'durum', label: 'Durum', value: f.durum, options: EVENT_STATUSES.map((s) => ({ value: s, label: EVENT_STATUS_LABELS[s] })) },
              { name: 'kaynak', label: 'Kaynak', value: f.kaynak, options: EVENT_SOURCES.map((s) => ({ value: s, label: s === 'internal' ? 'BiletFeed (iç)' : 'Harici' })) },
              { name: 'satis', label: 'Satış', value: f.satis, options: EVENT_SALES.map((s) => ({ value: s, label: s === 'acik' ? 'Satışta' : 'Satış kapalı' })) },
              { name: 'zaman', label: 'Zaman', value: f.zaman, options: EVENT_TIMES.map((s) => ({ value: s, label: s === 'upcoming' ? 'Yaklaşan' : 'Geçmiş' })) },
              ...(data.ok
                ? [
                    { name: 'sehir', label: 'Şehir', value: f.sehir, options: data.cities.map((c) => ({ value: c.slug, label: c.name })) },
                    { name: 'kategori', label: 'Kategori', value: f.kategori, options: data.categories.map((c) => ({ value: c.slug, label: c.name })) },
                    { name: 'organizator', label: 'Organizatör', value: f.organizator, options: data.organizers.map((o) => ({ value: o.id, label: o.name })) }
                  ]
                : [])
            ]}
          >
            <label className="flex flex-col gap-1 md:w-40">
              <span className="text-xs font-medium text-muted-foreground">Başlangıç (en erken)</span>
              <input type="date" name="baslangic" defaultValue={f.baslangic} className="h-11 rounded-xl border border-border bg-background px-3 text-sm" />
            </label>
            <label className="flex flex-col gap-1 md:w-40">
              <span className="text-xs font-medium text-muted-foreground">Başlangıç (en geç)</span>
              <input type="date" name="bitis" defaultValue={f.bitis} className="h-11 rounded-xl border border-border bg-background px-3 text-sm" />
            </label>
          </AdminListToolbar>
        </div>

        {!data.ok ? (
          <p role="alert" className="p-6 text-sm text-[var(--warning-text)]">
            Etkinlikler okunamadı. Bu bir “etkinlik yok” durumu değildir; biraz sonra tekrar deneyin.
          </p>
        ) : data.rows.length === 0 ? (
          <div className="p-6">
            <EmptyState
              size="compact"
              icon={CalendarSearch}
              title={filtered ? 'Filtreye uyan etkinlik yok' : 'Henüz etkinlik yok'}
              description={filtered ? 'Filtreleri gevşetip tekrar deneyin.' : 'Organizatörler etkinlik oluşturduğunda burada görünür.'}
            />
          </div>
        ) : (
          <>
            {/* Masaüstü tablo */}
            <div className="relative hidden overflow-x-auto lg:block">
              <table className="w-full text-sm">
                <caption className="sr-only">Etkinlik listesi</caption>
                <thead>
                  <tr className="border-b border-border bg-[var(--bf-muted-surface)]/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th scope="col" className="px-4 py-3 font-semibold">Etkinlik</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Tarih</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Şehir · Kategori</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Organizatör</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Durum</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Satış</th>
                    <th scope="col" className="relative px-4 py-3"><span className="sr-only">İşlemler</span></th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((e) => (
                    <tr key={e.id} className="border-b border-border last:border-0 hover:bg-[var(--bf-muted-surface)]/40">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          {e.coverImage ? (
                            <EventCoverFrame src={e.coverImage} alt="" className="size-11 shrink-0 rounded-lg bg-muted" sizes="44px" unoptimized />
                          ) : (
                            <div className="size-11 shrink-0 rounded-lg bg-muted" />
                          )}
                          <div className="min-w-0">
                            <Link href={adminHref(`/etkinlikler/${e.id}`)} className="line-clamp-2 font-semibold text-foreground hover:underline">
                              {e.title}
                            </Link>
                            <div className="mt-1"><SourceBadge row={e} /></div>
                          </div>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{formatDateTime(e.startDate)}</td>
                      <td className="px-4 py-3">
                        <p>{e.city?.name ?? '—'}</p>
                        <p className="text-xs text-muted-foreground">{e.category?.name ?? '—'}</p>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">{e.organizer?.name ?? '—'}</td>
                      <td className="px-4 py-3"><StatusPill tone={STATUS_TONE[e.status] ?? 'neutral'}>{EVENT_STATUS_LABELS[e.status]}</StatusPill></td>
                      <td className="px-4 py-3"><SaleState row={e} /></td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <Link href={adminHref(`/etkinlikler/${e.id}`)} className="inline-flex h-9 items-center rounded-lg border border-border px-3 text-xs font-semibold hover:bg-[var(--bf-muted-surface)]">
                            {canManage ? 'Düzenle' : 'Görüntüle'}
                          </Link>
                          {e.status === 'published' && (
                            <a href={siteHref(`/etkinlik/${e.slug}`)} target="_blank" rel="noopener noreferrer" aria-label={`${e.title} sitede aç`} className="inline-flex size-9 items-center justify-center rounded-lg border border-border hover:bg-[var(--bf-muted-surface)]">
                              <ExternalLink className="size-4" aria-hidden />
                            </a>
                          )}
                          {canManage && e.listingType === 'internal' && e.status === 'published' && (
                            <CancelEventButton eventId={e.id} eventTitle={e.title} />
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobil/tablet kartlar */}
            <ul className="divide-y divide-border lg:hidden">
              {data.rows.map((e) => (
                <li key={e.id} className="p-4">
                  <Link href={adminHref(`/etkinlikler/${e.id}`)} className="flex gap-3 rounded-lg outline-none focus-visible:shadow-[var(--shadow-focus)]">
                    {e.coverImage ? (
                      <EventCoverFrame src={e.coverImage} alt="" className="size-16 shrink-0 rounded-lg bg-muted" sizes="64px" unoptimized />
                    ) : (
                      <div className="size-16 shrink-0 rounded-lg bg-muted" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-sm font-semibold text-foreground">{e.title}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {formatDateTime(e.startDate)} · {e.city?.name ?? '—'}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">{e.organizer?.name ?? '—'}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <SourceBadge row={e} />
                        <StatusPill tone={STATUS_TONE[e.status] ?? 'neutral'}>{EVENT_STATUS_LABELS[e.status]}</StatusPill>
                        <SaleState row={e} />
                      </div>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
        {data.ok && <AdminListFooter basePath={basePath} current={current} page={f.page} shown={data.rows.length} total={data.total} />}
      </section>
    </div>
  );
}
