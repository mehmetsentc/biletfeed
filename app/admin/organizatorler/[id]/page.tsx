import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { hasAdminPermission } from '@/lib/auth/admin-permissions';
import { ibanForViewer, maskDisplayName, maskEmail, maskPhone } from '@/lib/admin/pii';
import { getAdminOrganizerDetail } from '@/lib/services/admin-organizers';
import { getDefaultCommissionRate } from '@/lib/services/platform-settings';
import { formatCommissionRatePercent } from '@/lib/config/commission';
import { EVENT_STATUS_LABELS } from '@/lib/services/admin-event-center';
import { adminHref, siteHref } from '@/lib/config/domain';
import { AdminPageHeader, AdminSection, StatusPill, formatDateTime, formatTRY, type StatusTone } from '@/components/admin/control-center/ui';
import { AdminCard, AdminCardList, AdminTable, AdminTabs, AdminTd, AdminTr } from '@/components/admin/control-center/data-table';
import { OrganizerActions } from '@/components/admin/organizer-actions';
import { ORGANIZER_STATUS, OrganizerLogo } from '@/components/admin/organizer-ui';

export const dynamic = 'force-dynamic';

const TABS = ['genel', 'profil', 'etkinlikler', 'sirket', 'ekip', 'finans', 'gecmis'] as const;
type Tab = (typeof TABS)[number];
const TAB_LABEL: Record<Tab, string> = {
  genel: 'Genel Bakış',
  profil: 'Profil',
  etkinlikler: 'Etkinlikler',
  sirket: 'Şirket Bilgileri',
  ekip: 'Ekip ve Yetkiler',
  finans: 'Finansal Özet',
  gecmis: 'İşlem Geçmişi'
};

const EVENT_TONE: Record<string, StatusTone> = { published: 'ok', pending: 'warn', draft: 'neutral', cancelled: 'error', completed: 'info' };
const PAYOUT_LABEL: Record<string, { label: string; tone: StatusTone }> = {
  pending: { label: 'Planlı hakediş', tone: 'neutral' },
  scheduled: { label: 'Planlı hakediş (tarihli)', tone: 'neutral' },
  paid: { label: 'Ödendi işaretli', tone: 'ok' },
  failed: { label: 'Başarısız', tone: 'error' },
  cancelled: { label: 'İptal edilmiş işlem', tone: 'neutral' }
};
const SUPPORT_LABEL: Record<string, string> = { open: 'Açık', replied: 'Yanıtlandı', closed: 'Kapalı' };

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mt-1 break-words text-sm text-foreground">{children}</dd>
    </div>
  );
}

/**
 * Organizatör detayı. Kişisel/iletişim bilgisi ve şirket vergi bilgisi yalnız
 * organizers.manage (veya süper admin) ile tam görünür; finansal özet
 * accounting.view ister; destek kayıtları yalnız süper admin. Eylemler
 * organizers.manage ile render edilir ve uç aynı yetkiyi ister.
 */
export default async function AdminOrganizerDetailPage({
  params,
  searchParams
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ sekme?: string }>;
}) {
  const access = await enforceAdminPageAccess('/admin/organizatorler');
  const canManage = hasAdminPermission(access, 'organizers.manage');
  const canFinance = hasAdminPermission(access, 'accounting.view');
  const canEvents = hasAdminPermission(access, 'events.view');
  const { id } = await params;
  const { sekme } = await searchParams;
  const tab: Tab = (TABS as readonly string[]).includes(sekme ?? '') ? (sekme as Tab) : 'genel';

  const [detail, defaultRate] = await Promise.all([getAdminOrganizerDetail(id), getDefaultCommissionRate()]);
  if (!detail) notFound();
  const { organizer: o } = detail;
  const pii = canManage;
  const ownerName = pii ? o.owner.displayName || '—' : maskDisplayName(o.owner.displayName, o.owner.email);
  const ownerEmail = pii ? o.owner.email : maskEmail(o.owner.email);
  const base = adminHref(`/organizatorler/${o.id}`);
  const st = ORGANIZER_STATUS[o.status] ?? { label: o.status, tone: 'neutral' as const };
  const rateLabel = o.commissionRate == null ? `Varsayılan %${formatCommissionRatePercent(defaultRate)}` : `Özel %${formatCommissionRatePercent(o.commissionRate)}`;
  const social = o.socialLinks && typeof o.socialLinks === 'object' && !Array.isArray(o.socialLinks) ? (o.socialLinks as Record<string, unknown>) : {};

  return (
    <div>
      <Link href={adminHref('/organizatorler')} className="mb-3 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> Organizatörler
      </Link>
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center">
        <OrganizerLogo src={o.logo} name={o.name} size="xl" />
        <div className="min-w-0 flex-1">
          <AdminPageHeader
            title={o.name}
            description={
              <span className="flex flex-wrap items-center gap-2">
                <StatusPill tone={st.tone}>{st.label}</StatusPill>
                {o.verified ? <StatusPill tone="ok">İşletme doğrulandı</StatusPill> : <StatusPill tone="neutral">Doğrulanmadı</StatusPill>}
                <span>{o.slug}</span>
                {!canManage && <span>· Salt okunur</span>}
              </span>
            }
            actions={
              o.status === 'approved' ? (
                <a href={siteHref(`/organizator/${o.slug}`)} target="_blank" rel="noopener noreferrer" className="inline-flex h-10 items-center gap-2 rounded-xl border border-border px-4 text-sm font-semibold hover:bg-[var(--bf-muted-surface)]">
                  Sitede aç <ExternalLink className="size-4" aria-hidden />
                </a>
              ) : undefined
            }
          />
        </div>
      </div>

      <div className="mb-5">
        <AdminTabs label="Organizatör bölümleri" active={tab} tabs={TABS.map((t) => ({ key: t, label: TAB_LABEL[t], href: t === 'genel' ? base : `${base}?sekme=${t}` }))} />
      </div>

      {tab === 'genel' && (
        <div className="grid gap-5 lg:grid-cols-3">
          <AdminSection title="Özet" className="lg:col-span-2">
            <dl className="grid gap-4 sm:grid-cols-3">
              <Field label="Etkinlik">{detail.eventTotal}</Field>
              <Field label="Aktif etkinlik">{detail.activeEvents}</Field>
              <Field label="Takipçi">{o.followerCount.toLocaleString('tr-TR')}</Field>
              <Field label="Başvuru">{formatDateTime(o.createdAt)}</Field>
              <Field label="Hizmet bedeli">{rateLabel}</Field>
              <Field label="Şirket bilgisi">{o.billingProfiles.length > 0 ? `${o.billingProfiles.length} kayıt` : 'Yok'}</Field>
            </dl>
          </AdminSection>
          <AdminSection title="İşlemler" description={canManage ? 'Her işlem onay ister.' : 'Organizatör yönetim yetkisi gerekir.'}>
            {canManage ? (
              <OrganizerActions
                id={o.id}
                name={o.name}
                status={o.status}
                verified={o.verified}
                commissionRate={o.commissionRate}
                defaultCommissionRate={defaultRate}
              />
            ) : (
              <p className="text-sm text-muted-foreground">Bu hesapla yalnız görüntüleme yapılabilir.</p>
            )}
          </AdminSection>
        </div>
      )}

      {tab === 'profil' && (
        <AdminSection title="Profil">
          <dl className="grid gap-5 sm:grid-cols-2">
            <Field label="Ad">{o.name}</Field>
            <Field label="Kısa ad">{o.slug}</Field>
            <div className="sm:col-span-2">
              <Field label="Açıklama">{o.description?.trim() ? <span className="whitespace-pre-line">{o.description}</span> : '—'}</Field>
            </div>
            <Field label="Sahip">{ownerName}</Field>
            <Field label="Sahip e-postası">{ownerEmail}</Field>
            <Field label="İletişim e-postası">{o.contactEmail ? (pii ? o.contactEmail : maskEmail(o.contactEmail)) : '—'}</Field>
            <Field label="İletişim telefonu">{o.contactPhone ? (pii ? o.contactPhone : maskPhone(o.contactPhone)) : '—'}</Field>
            <div className="sm:col-span-2">
              <Field label="Sosyal bağlantılar">
                {Object.entries(social).filter(([, v]) => typeof v === 'string' && v).length === 0 ? (
                  '—'
                ) : (
                  <ul className="space-y-1">
                    {Object.entries(social)
                      .filter(([, v]) => typeof v === 'string' && v)
                      .map(([k, v]) => (
                        <li key={k}>
                          <span className="text-muted-foreground">{k}: </span>
                          {String(v)}
                        </li>
                      ))}
                  </ul>
                )}
              </Field>
            </div>
          </dl>
        </AdminSection>
      )}

      {tab === 'etkinlikler' && (
        <section className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-card shadow-[var(--shadow-sm)]">
          {detail.events.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">Bu organizatörün etkinliği yok.</p>
          ) : (
            <>
              <AdminTable caption="Organizatör etkinlikleri" columns={[{ label: 'Etkinlik' }, { label: 'Tarih' }, { label: 'Şehir' }, { label: 'Durum' }]}>
                {detail.events.map((e) => (
                  <AdminTr key={e.id}>
                    <AdminTd>
                      {canEvents ? (
                        <Link href={adminHref(`/etkinlikler/${e.id}`)} className="font-semibold hover:underline">{e.title}</Link>
                      ) : (
                        <span className="font-semibold">{e.title}</span>
                      )}
                    </AdminTd>
                    <AdminTd nowrap muted>{formatDateTime(e.startDate)}</AdminTd>
                    <AdminTd muted>{e.city?.name ?? '—'}</AdminTd>
                    <AdminTd><StatusPill tone={EVENT_TONE[e.status] ?? 'neutral'}>{EVENT_STATUS_LABELS[e.status] ?? e.status}</StatusPill></AdminTd>
                  </AdminTr>
                ))}
              </AdminTable>
              <AdminCardList>
                {detail.events.map((e) => (
                  <AdminCard
                    key={e.id}
                    href={canEvents ? adminHref(`/etkinlikler/${e.id}`) : undefined}
                    title={e.title}
                    meta={<p>{formatDateTime(e.startDate)} · {e.city?.name ?? '—'}</p>}
                    badges={<StatusPill tone={EVENT_TONE[e.status] ?? 'neutral'}>{EVENT_STATUS_LABELS[e.status] ?? e.status}</StatusPill>}
                  />
                ))}
              </AdminCardList>
              {detail.eventTotal > detail.events.length && (
                <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground">Son {detail.events.length} etkinlik gösteriliyor; toplam {detail.eventTotal}.</p>
              )}
            </>
          )}
        </section>
      )}

      {tab === 'sirket' && (
        <AdminSection
          title="Şirket ve ödeme bilgileri"
          description={pii ? 'IBAN her durumda maskeli gösterilir.' : 'Vergi numarası ve adres organizatör yönetim yetkisi ister; IBAN maskelidir.'}
        >
          {o.billingProfiles.length === 0 ? (
            <p className="text-sm text-muted-foreground">Organizatör henüz şirket/ödeme bilgisi girmedi.</p>
          ) : (
            <div className="space-y-4">
              {o.billingProfiles.map((b) => (
                <dl key={b.id} className="grid gap-4 rounded-xl border border-border p-4 sm:grid-cols-2">
                  <Field label="Ticari unvan">{b.companyLegalName}</Field>
                  <Field label="Hesap">{b.label} · {b.currency}</Field>
                  <Field label="Vergi dairesi">{b.taxOffice}</Field>
                  <Field label="Vergi no">{pii ? b.taxNumber : `•••${b.taxNumber.slice(-3)}`}</Field>
                  <Field label="IBAN">{ibanForViewer(b.iban, hasAdminPermission(access, 'finance.iban.view'))}</Field>
                  <Field label="Hesap sahibi">{o.accountHolderName ? (pii ? o.accountHolderName : `${o.accountHolderName.slice(0, 1)}•••`) : '—'}</Field>
                  <div className="sm:col-span-2">
                    <Field label="Fatura adresi">{pii ? b.invoiceAddress : '•••'}</Field>
                  </div>
                </dl>
              ))}
            </div>
          )}
        </AdminSection>
      )}

      {tab === 'ekip' && (
        <div className="space-y-5">
          <AdminSection title="Hesap sahibi" description="Organizatör hesabında tek sahip vardır; ayrı ekip üyesi altyapısı yoktur.">
            <dl className="grid gap-4 sm:grid-cols-3">
              <Field label="Ad">{ownerName}</Field>
              <Field label="E-posta">{ownerEmail}</Field>
              <Field label="Kayıt">{formatDateTime(o.owner.createdAt)}</Field>
            </dl>
          </AdminSection>
          <AdminSection title="Etkin kapı kodları" description="Organizatörün kapı görevlilerine verdiği, süresi dolmamış giriş kodları. Kod değerleri gösterilmez.">
            {detail.gateCodes.length === 0 ? (
              <p className="text-sm text-muted-foreground">Etkin kapı kodu yok.</p>
            ) : (
              <ul className="divide-y divide-border">
                {detail.gateCodes.map((g) => (
                  <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span>{pii ? g.email : maskEmail(g.email)}</span>
                    <span className="text-xs text-muted-foreground">{g.role} · {formatDateTime(g.expiresAt)} tarihine kadar</span>
                  </li>
                ))}
              </ul>
            )}
          </AdminSection>
        </div>
      )}

      {tab === 'finans' && (
        <AdminSection
          title="Finansal özet"
          description="Hakediş kayıtlarının durum dağılımı. Banka mutabakatı yapılmamış tutarlar kesinleşmiş borç veya ödeme değildir."
          actions={canFinance ? <Link href={adminHref(`/muhasebe/${o.id}`)} className="text-sm font-semibold underline-offset-2 hover:underline">Muhasebe detayı</Link> : undefined}
        >
          {!canFinance ? (
            <p className="text-sm text-muted-foreground">Finansal özet muhasebe görüntüleme yetkisi ister.</p>
          ) : detail.payouts.length === 0 ? (
            <p className="text-sm text-muted-foreground">Bu organizatör için hakediş kaydı yok.</p>
          ) : (
            <AdminTable
              caption="Hakediş durum dağılımı"
              breakpoint="none"
              minWidth={560}
              columns={[{ label: 'Durum' }, { label: 'Kayıt', align: 'right' }, { label: 'Brüt', align: 'right' }, { label: 'Hizmet bedeli', align: 'right' }, { label: 'Net', align: 'right' }]}
            >
              {detail.payouts.map((p) => {
                const v = PAYOUT_LABEL[p.status] ?? { label: p.status, tone: 'neutral' as const };
                return (
                  <AdminTr key={p.status}>
                    <AdminTd><StatusPill tone={v.tone}>{v.label}</StatusPill></AdminTd>
                    <AdminTd align="right">{p.count}</AdminTd>
                    <AdminTd align="right" nowrap>{formatTRY(p.gross)}</AdminTd>
                    <AdminTd align="right" nowrap>{formatTRY(p.commission)}</AdminTd>
                    <AdminTd align="right" nowrap>{formatTRY(p.net)}</AdminTd>
                  </AdminTr>
                );
              })}
            </AdminTable>
          )}
        </AdminSection>
      )}

      {tab === 'gecmis' && (
        <div className="space-y-5">
          <AdminSection title="Kayıt zaman çizelgesi" description="Durum ve doğrulama değişiklikleri veritabanında ayrı bir denetim kaydında tutulmuyor; sunucu günlüğüne yazılıyor.">
            <ul className="space-y-2 text-sm">
              <li><span className="text-muted-foreground">Başvuru: </span>{formatDateTime(o.createdAt)}</li>
              <li><span className="text-muted-foreground">Son güncelleme: </span>{formatDateTime(o.updatedAt)}</li>
              {detail.events[0] && (
                <li><span className="text-muted-foreground">En yeni etkinlik: </span>{detail.events[0].title}</li>
              )}
            </ul>
          </AdminSection>
          <AdminSection title="Destek talepleri" description="Organizatörün açtığı destek talepleri.">
            {!access.isSuperAdmin ? (
              <p className="text-sm text-muted-foreground">Destek kayıtları yalnız süper admin tarafından görülür.</p>
            ) : detail.support.length === 0 ? (
              <p className="text-sm text-muted-foreground">Destek talebi yok.</p>
            ) : (
              <ul className="divide-y divide-border">
                {detail.support.map((t) => (
                  <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span className="min-w-0 flex-1 truncate">{t.subject}</span>
                    <span className="text-xs text-muted-foreground">{SUPPORT_LABEL[t.status] ?? t.status} · {formatDateTime(t.createdAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </AdminSection>
        </div>
      )}
    </div>
  );
}
