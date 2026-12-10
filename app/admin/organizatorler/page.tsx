import Link from 'next/link';
import { Building2, BadgeCheck, Clock, PauseCircle, CheckCircle2 } from 'lucide-react';
import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { hasAdminPermission } from '@/lib/auth/admin-permissions';
import { maskDisplayName, maskEmail } from '@/lib/admin/pii';
import {
  ORGANIZER_SORT_VALUES,
  ORGANIZER_STATUS_VALUES,
  ORGANIZER_VERIFIED_VALUES,
  listAdminOrganizers
} from '@/lib/services/admin-organizers';
import { getDefaultCommissionRate } from '@/lib/services/platform-settings';
import { formatCommissionRatePercent } from '@/lib/config/commission';
import { firstParam, parseEnum, parsePage, parseQuery, type RawSearchParams } from '@/lib/admin/list-params';
import { adminHref } from '@/lib/config/domain';
import { AdminListFooter, AdminListToolbar } from '@/components/admin/control-center/list-toolbar';
import { AdminPageHeader, MetricCard, StatusPill, formatDateTime } from '@/components/admin/control-center/ui';
import { AdminCard, AdminCardList, AdminTable, AdminTableError, AdminTd, AdminTr, adminActionClass } from '@/components/admin/control-center/data-table';
import { EmptyState } from '@/components/ui/empty-state';
import { ORGANIZER_STATUS, OrganizerLogo as Logo } from '@/components/admin/organizer-ui';

export const dynamic = 'force-dynamic';

/**
 * Organizatörler — sunucu taraflı liste. Sahip iletişim bilgisi ve e-postayla
 * arama yalnız organizers.manage (veya süper admin); diğer adminler maskeli
 * görür. Durum/doğrulama/komisyon eylemleri detay ekranında, aynı yetkiyle.
 */
export default async function AdminOrganizatorsPage({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  const access = await enforceAdminPageAccess('/admin/organizatorler');
  const canManage = hasAdminPermission(access, 'organizers.manage');
  const sp = await searchParams;
  const f = {
    q: parseQuery(sp),
    status: parseEnum(sp, 'durum', ORGANIZER_STATUS_VALUES),
    verified: parseEnum(sp, 'dogrulama', ORGANIZER_VERIFIED_VALUES),
    sort: parseEnum(sp, 'sirala', ORGANIZER_SORT_VALUES),
    page: parsePage(sp),
    searchEmail: canManage
  };
  const current = { q: f.q, durum: f.status, dogrulama: f.verified, sirala: f.sort, sayfa: firstParam(sp, 'sayfa') };
  const basePath = adminHref('/organizatorler');
  const filtered = Boolean(f.q || f.status || f.verified);

  const [data, defaultRate] = await Promise.all([listAdminOrganizers(f), getDefaultCommissionRate()]);
  const sc = data.ok ? data.statusCounts : null;
  const metric = (k: string) => (sc ? { ok: true as const, value: sc[k] ?? 0 } : null);

  const owner = (o: { email: string; displayName: string }) =>
    canManage ? { name: o.displayName || '—', email: o.email } : { name: maskDisplayName(o.displayName, o.email), email: maskEmail(o.email) };
  const rate = (r: number | null) => (r == null ? `Varsayılan %${formatCommissionRatePercent(defaultRate)}` : `%${formatCommissionRatePercent(r)}`);
  const status = (s: string) => {
    const v = ORGANIZER_STATUS[s] ?? { label: s, tone: 'neutral' as const };
    return <StatusPill tone={v.tone}>{v.label}</StatusPill>;
  };
  const verification = (v: boolean, company: boolean) => (
    <div className="flex flex-col items-start gap-1">
      {v ? <StatusPill tone="ok">İşletme doğrulandı</StatusPill> : <StatusPill tone="neutral">Doğrulanmadı</StatusPill>}
      <span className="text-xs text-muted-foreground">{company ? 'Şirket bilgisi var' : 'Şirket bilgisi yok'}</span>
    </div>
  );

  return (
    <div>
      <AdminPageHeader
        eyebrow="Organizatörler"
        title="Organizatörler"
        description={
          canManage
            ? 'Başvurular, işletme doğrulaması ve hizmet bedeli. Değişiklikler organizatör detayında, onayla yapılır.'
            : 'Salt okunur görünüm. Sahip iletişim bilgileri maskelidir.'
        }
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <MetricCard label="Onaylı" metric={metric('approved')} icon={CheckCircle2} />
        <MetricCard label="Onay bekleyen" metric={metric('pending')} icon={Clock} href={buildHref(basePath, 'pending')} />
        <MetricCard label="Askıya alınmış" metric={metric('suspended')} icon={PauseCircle} />
      </div>

      <section className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-card shadow-[var(--shadow-sm)]">
        <div className="border-b border-border p-4">
          <AdminListToolbar
            action={basePath}
            query={f.q}
            searchPlaceholder={canManage ? 'Ad, kısa ad veya sahip e-postası' : 'Ad veya kısa ad'}
            hasFilters={filtered}
            selects={[
              { name: 'durum', label: 'Hesap durumu', value: f.status, options: [{ value: '', label: 'Tümü' }, ...ORGANIZER_STATUS_VALUES.map((v) => ({ value: v, label: ORGANIZER_STATUS[v].label }))] },
              { name: 'dogrulama', label: 'Doğrulama', value: f.verified, options: [{ value: '', label: 'Tümü' }, { value: 'evet', label: 'Doğrulandı' }, { value: 'hayir', label: 'Doğrulanmadı' }] },
              { name: 'sirala', label: 'Sıralama', value: f.sort, options: [{ value: '', label: 'Başvuru (yeni)' }, { value: 'eski', label: 'Başvuru (eski)' }, { value: 'ad', label: 'Ad (A–Z)' }, { value: 'etkinlik', label: 'Etkinlik sayısı' }] }
            ]}
          />
        </div>

        {!data.ok ? (
          <AdminTableError>Organizatörler okunamadı. Bu bir “kayıt yok” durumu değildir; biraz sonra tekrar deneyin.</AdminTableError>
        ) : data.rows.length === 0 ? (
          <div className="p-6">
            <EmptyState
              size="compact"
              icon={Building2}
              title={filtered ? 'Filtreye uyan organizatör yok' : 'Henüz organizatör yok'}
              description={filtered ? 'Filtreleri gevşetip tekrar deneyin.' : 'Organizatör başvuruları burada görünür.'}
            />
          </div>
        ) : (
          <>
            <AdminTable
              caption="Organizatör listesi"
              columns={[
                { label: 'Organizatör' },
                { label: 'Sahip' },
                { label: 'Doğrulama' },
                { label: 'Hesap' },
                { label: 'Etkinlik', align: 'right' },
                { label: 'Hizmet bedeli' },
                { label: 'Başvuru' },
                { srLabel: 'İşlemler' }
              ]}
            >
              {data.rows.map((o) => {
                const ow = owner(o.owner);
                return (
                  <AdminTr key={o.id}>
                    <AdminTd>
                      <div className="flex items-center gap-3">
                        <Logo src={o.logo} name={o.name} />
                        <div className="min-w-[10rem] max-w-[16rem]">
                          <Link href={adminHref(`/organizatorler/${o.id}`)} className="line-clamp-2 font-semibold text-foreground hover:underline">
                            {o.name}
                          </Link>
                          <p className="truncate text-xs text-muted-foreground">{o.slug}</p>
                        </div>
                      </div>
                    </AdminTd>
                    <AdminTd>
                      <p>{ow.name}</p>
                      <p className="text-xs text-muted-foreground">{ow.email}</p>
                    </AdminTd>
                    <AdminTd>{verification(o.verified, o.hasCompanyProfile)}</AdminTd>
                    <AdminTd>{status(o.status)}</AdminTd>
                    <AdminTd align="right">
                      <p className="font-semibold">{o._count.events}</p>
                      <p className="text-xs text-muted-foreground">{o.activeEventCount} aktif</p>
                    </AdminTd>
                    <AdminTd nowrap muted>{rate(o.commissionRate)}</AdminTd>
                    <AdminTd nowrap muted>{formatDateTime(o.createdAt)}</AdminTd>
                    <AdminTd>
                      <div className="flex justify-end">
                        <Link href={adminHref(`/organizatorler/${o.id}`)} className={adminActionClass}>
                          {canManage ? 'Yönet' : 'Görüntüle'}
                        </Link>
                      </div>
                    </AdminTd>
                  </AdminTr>
                );
              })}
            </AdminTable>
            <AdminCardList>
              {data.rows.map((o) => {
                const ow = owner(o.owner);
                return (
                  <AdminCard
                    key={o.id}
                    href={adminHref(`/organizatorler/${o.id}`)}
                    media={<Logo src={o.logo} name={o.name} size="lg" />}
                    title={o.name}
                    meta={
                      <>
                        <p>{ow.name} · {ow.email}</p>
                        <p>{o._count.events} etkinlik · {o.activeEventCount} aktif · {rate(o.commissionRate)}</p>
                      </>
                    }
                    badges={
                      <>
                        {status(o.status)}
                        {o.verified ? <StatusPill tone="ok">Doğrulandı</StatusPill> : <StatusPill tone="neutral">Doğrulanmadı</StatusPill>}
                      </>
                    }
                  />
                );
              })}
            </AdminCardList>
          </>
        )}
        {data.ok && <AdminListFooter basePath={basePath} current={current} page={f.page} shown={data.rows.length} total={data.total} />}
      </section>
      <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
        <BadgeCheck className="size-3.5" aria-hidden /> İşletme doğrulaması ücretli satış onayı için gereklidir.
      </p>
    </div>
  );
}

function buildHref(base: string, status: string) {
  return `${base}?durum=${status}`;
}
