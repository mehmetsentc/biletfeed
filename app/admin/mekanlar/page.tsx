import { Building2 } from 'lucide-react';
import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { VENUE_ACTIVITY_VALUES, VENUE_SORT_VALUES, listAdminVenues } from '@/lib/services/admin-venues';
import { firstParam, parseEnum, parsePage, parseQuery, type RawSearchParams } from '@/lib/admin/list-params';
import { adminHref, siteHref } from '@/lib/config/domain';
import { AdminListFooter, AdminListToolbar } from '@/components/admin/control-center/list-toolbar';
import { AdminPageHeader, StatusPill } from '@/components/admin/control-center/ui';
import { AdminCard, AdminCardList, AdminTable, AdminTableError, AdminTd, AdminTr } from '@/components/admin/control-center/data-table';
import { EmptyState } from '@/components/ui/empty-state';

export const dynamic = 'force-dynamic';

function Thumb({ src }: { src: string | null }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element -- yönetim listesi küçük önizleme
    <img src={src} alt="" loading="lazy" className="h-11 w-16 shrink-0 rounded-lg border border-border object-cover" />
  ) : (
    <span aria-hidden className="h-11 w-16 shrink-0 rounded-lg bg-[var(--bf-muted-surface)]" />
  );
}

/**
 * Mekânlar — sunucu taraflı liste. Mekân bilgisini düzenleyen bir admin ucu
 * yok (mekânlar organizatör panelinden veya etkinlik içe aktarımıyla oluşur);
 * bu ekran salt okunurdur ve çalışmayan düzenleme düğmesi göstermez.
 * "Aktif": yayında ve bitmemiş en az bir etkinliği olan mekân.
 */
export default async function AdminVenuesPage({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  await enforceAdminPageAccess('/admin/mekanlar');
  const sp = await searchParams;
  const f = {
    q: parseQuery(sp),
    cityId: firstParam(sp, 'sehir'),
    activity: parseEnum(sp, 'durum', VENUE_ACTIVITY_VALUES),
    sort: parseEnum(sp, 'sirala', VENUE_SORT_VALUES),
    page: parsePage(sp)
  };
  const current = { q: f.q, sehir: f.cityId, durum: f.activity, sirala: f.sort, sayfa: firstParam(sp, 'sayfa') };
  const basePath = adminHref('/mekanlar');
  const filtered = Boolean(f.q || f.cityId || f.activity);
  const data = await listAdminVenues(f);

  const activity = (n: number) =>
    n > 0 ? <StatusPill tone="ok">{n} aktif etkinlik</StatusPill> : <StatusPill tone="neutral">Aktif etkinlik yok</StatusPill>;

  return (
    <div>
      <AdminPageHeader
        eyebrow="Etkinlik Yönetimi"
        title="Mekânlar"
        description="Mekân adı, şehir, adres, kapasite ve etkinlik sayıları. Salt okunur; mekân bilgisi organizatör panelinden yönetilir."
      />
      <section className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-card shadow-[var(--shadow-sm)]">
        <div className="border-b border-border p-4">
          <AdminListToolbar
            action={basePath}
            query={f.q}
            searchPlaceholder="Mekân adı veya adres"
            hasFilters={filtered}
            selects={[
              { name: 'sehir', label: 'Şehir', value: f.cityId, options: [{ value: '', label: 'Tüm şehirler' }, ...(data.ok ? data.cities.map((c) => ({ value: c.id, label: c.name })) : [])] },
              { name: 'durum', label: 'Durum', value: f.activity, options: [{ value: '', label: 'Tümü' }, { value: 'aktif', label: 'Aktif etkinliği var' }, { value: 'pasif', label: 'Aktif etkinlik yok' }] },
              { name: 'sirala', label: 'Sıralama', value: f.sort, options: [{ value: '', label: 'Etkinlik sayısı' }, { value: 'ad', label: 'Ad (A–Z)' }, { value: 'kapasite', label: 'Kapasite' }, { value: 'yeni', label: 'En yeni' }] }
            ]}
          />
        </div>
        {!data.ok ? (
          <AdminTableError>Mekânlar okunamadı. Bu bir “mekân yok” durumu değildir; biraz sonra tekrar deneyin.</AdminTableError>
        ) : data.rows.length === 0 ? (
          <div className="p-6">
            <EmptyState size="compact" icon={Building2} title={filtered ? 'Filtreye uyan mekân yok' : 'Henüz mekân yok'} description={filtered ? 'Filtreleri gevşetip tekrar deneyin.' : undefined} />
          </div>
        ) : (
          <>
            <AdminTable
              caption="Mekân listesi"
              columns={[{ label: 'Mekân' }, { label: 'Şehir' }, { label: 'Adres' }, { label: 'Kapasite', align: 'right' }, { label: 'Etkinlik', align: 'right' }, { label: 'Durum' }]}
            >
              {data.rows.map((v) => (
                <AdminTr key={v.id}>
                  <AdminTd>
                    <div className="flex items-center gap-3">
                      <Thumb src={v.image} />
                      <div className="min-w-0">
                        <a href={siteHref(`/mekanlar/${v.slug}`)} target="_blank" rel="noopener noreferrer" className="line-clamp-1 font-semibold hover:underline">{v.name}</a>
                        <p className="text-xs text-muted-foreground">{v.organizer?.name ?? 'Organizatöre bağlı değil'}</p>
                      </div>
                    </div>
                  </AdminTd>
                  <AdminTd muted>{v.city.name}</AdminTd>
                  <AdminTd muted><span className="line-clamp-2 max-w-xs text-xs">{v.address || '—'}</span></AdminTd>
                  <AdminTd align="right">{v.capacity?.toLocaleString('tr-TR') ?? '—'}</AdminTd>
                  <AdminTd align="right" className="font-semibold">{v.eventCount.toLocaleString('tr-TR')}</AdminTd>
                  <AdminTd>{activity(v._count.events)}</AdminTd>
                </AdminTr>
              ))}
            </AdminTable>
            <AdminCardList>
              {data.rows.map((v) => (
                <AdminCard
                  key={v.id}
                  media={<Thumb src={v.image} />}
                  title={v.name}
                  meta={
                    <>
                      <p>{v.city.name}{v.capacity ? ` · ${v.capacity.toLocaleString('tr-TR')} kişi` : ''}</p>
                      <p className="line-clamp-2">{v.address || '—'}</p>
                      <p>{v.eventCount.toLocaleString('tr-TR')} etkinlik</p>
                    </>
                  }
                  badges={activity(v._count.events)}
                />
              ))}
            </AdminCardList>
          </>
        )}
        {data.ok && <AdminListFooter basePath={basePath} current={current} page={f.page} shown={data.rows.length} total={data.total} />}
      </section>
    </div>
  );
}
