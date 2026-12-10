import Link from 'next/link';
import {
  BadgeCheck,
  CalendarCheck2,
  CalendarClock,
  CalendarDays,
  Clock,
  Inbox,
  LifeBuoy,
  QrCode,
  Receipt,
  ShoppingCart,
  Ticket,
  UserPlus,
  Users,
  UsersRound,
  Wallet
} from 'lucide-react';
import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { hasAdminPermission } from '@/lib/auth/admin-permissions';
import { AdminEventsSalesTable } from '@/components/admin/admin-events-sales-table';
import {
  AdminPageHeader,
  AdminSection,
  MetricCard,
  formatTRY
} from '@/components/admin/control-center/ui';
import { getAdminEventsSalesOverview } from '@/lib/services/admin-dashboard';
import {
  getActionCenter,
  getControlCenterFinance,
  getControlCenterKpis,
  type Metric
} from '@/lib/services/admin-control-center';
import { PAYOUT_REVIEW_CATEGORY_LABELS } from '@/lib/accounting/payout-review';
import { adminHref } from '@/lib/config/domain';

export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  const access = await enforceAdminPageAccess('/admin');
  const canFinance = hasAdminPermission(access, 'accounting.view');
  const canSales = hasAdminPermission(access, 'orders.view');

  const [kpis, finance, actions, eventSales] = await Promise.all([
    getControlCenterKpis(),
    canFinance ? getControlCenterFinance() : Promise.resolve(null),
    getActionCenter(access),
    canSales ? getAdminEventsSalesOverview().catch(() => null) : Promise.resolve(null)
  ]);

  const m = (x: Metric | undefined): Metric | null => x ?? null;
  const href = (p: string) => adminHref(p);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow={access.isSuperAdmin ? 'Süper Admin' : 'Admin'}
        title="Kontrol Merkezi"
        description="Platformun anlık durumu. Bütün sayılar veritabanından canlı okunur; hesaplanamayan değerler “Veri alınamadı” olarak gösterilir, sıfır yazılmaz."
      />

      {!kpis && (
        <p role="alert" className="rounded-[var(--radius-card)] border border-[var(--bf-warning)]/40 bg-[var(--bf-warning)]/10 p-4 text-sm text-[var(--warning-text)]">
          Veritabanı yapılandırılmamış; göstergeler hesaplanamadı.
        </p>
      )}

      {actions && actions.length > 0 && (() => {
        // Yalnız işi olan veya okunamayan kuyruklar; hepsi temizse tek satır
        const open = actions.filter((a) => !a.count.ok || a.count.value > 0);
        return (
          <AdminSection
            title="Bekleyen işler"
            description="Yetkili olduğunuz kuyruklar. Ayrıntı ve işlem İşlem Merkezi'nde."
            actions={
              <Link href={href('/islem-merkezi')} className="text-sm font-semibold text-[var(--bf-accent-ink)] hover:underline">
                İşlem Merkezi →
              </Link>
            }
          >
            {open.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Bekleyen iş yok ({actions.length} kuyruk kontrol edildi).
              </p>
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                {open.map((a) => (
                  <li key={a.queue.kind}>
                    <Link
                      href={href(a.queue.href)}
                      className="flex min-h-14 items-center justify-between gap-3 rounded-xl border border-border px-4 py-3 outline-none transition-colors hover:border-primary/50 focus-visible:shadow-[var(--shadow-focus)]"
                    >
                      <span className="text-sm font-medium text-foreground">{a.queue.title}</span>
                      {a.count.ok ? (
                        <span className="rounded-full bg-primary px-2.5 py-0.5 text-sm font-bold text-primary-foreground tabular-nums">
                          {a.count.value}
                        </span>
                      ) : (
                        <span className="text-xs font-semibold text-[var(--warning-text)]">Okunamadı</span>
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </AdminSection>
        );
      })()}

      {kpis && (() => {
        // Her kart, ilgili modülü görme yetkisine bağlı; bağlantı yalnız sayfa açılabiliyorsa
        const canEvents = hasAdminPermission(access, 'events.view');
        const canApprove = hasAdminPermission(access, 'events.approve');
        const canOrganizers = hasAdminPermission(access, 'organizers.view');
        const canTickets = hasAdminPermission(access, 'tickets.view');
        const canUsers = hasAdminPermission(access, 'users.view');
        const showEventGroup = canEvents || canOrganizers;
        const showTicketGroup = canSales || canTickets || canUsers || access.isSuperAdmin;
        return (
          <>
            {showEventGroup && (
              <div>
                <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-muted-foreground">Etkinlik ve organizatör</h2>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
                  {canEvents && (
                    <>
                      <MetricCard label="Yayındaki etkinlik" metric={m(kpis.publishedEvents)} icon={CalendarCheck2} hint="BiletFeed biletli" href={href('/etkinlikler')} emphasis />
                      <MetricCard label="Yaklaşan etkinlik" metric={m(kpis.upcomingEvents)} icon={CalendarClock} hint="Yayında, başlamamış" />
                      <MetricCard label="Onay bekleyen" metric={m(kpis.pendingEvents)} icon={Clock} href={canApprove ? href('/etkinlik-onay') : undefined} />
                      <MetricCard label="Toplam etkinlik" metric={m(kpis.totalEvents)} icon={CalendarDays} hint="Taslak dahil, harici hariç" />
                    </>
                  )}
                  {canOrganizers && (
                    <>
                      <MetricCard label="Aktif organizatör" metric={m(kpis.activeOrganizers)} icon={BadgeCheck} href={href('/organizatorler')} />
                      <MetricCard label="Organizatör başvurusu" metric={m(kpis.organizerApplications)} icon={UsersRound} href={href('/organizatorler')} />
                    </>
                  )}
                </div>
              </div>
            )}

            {showTicketGroup && (
              <div>
                <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-muted-foreground">Biletleme ve kullanıcı</h2>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
                  {canSales && (
                    <>
                      <MetricCard label="Satılan bilet" metric={m(kpis.ticketsSold)} icon={Ticket} hint="Ödenmiş satış; davetiye/baskı hariç" emphasis />
                      <MetricCard label="Ödenmiş sipariş" metric={m(kpis.paidOrders)} icon={ShoppingCart} href={href('/siparisler')} />
                    </>
                  )}
                  {(canSales || canTickets) && (
                    <MetricCard label="Kapıda okutulan" metric={m(kpis.checkIns)} icon={QrCode} hint="Kullanıldı durumundaki biletler" href={canTickets ? href('/biletler') : undefined} />
                  )}
                  {canUsers && (
                    <>
                      <MetricCard label="Kullanıcı" metric={m(kpis.totalUsers)} icon={Users} href={href('/kullanicilar')} />
                      <MetricCard label="Yeni kullanıcı (30 gün)" metric={m(kpis.newUsers30d)} icon={UserPlus} />
                    </>
                  )}
                  {access.isSuperAdmin && (
                    <MetricCard label="Açık destek talebi" metric={m(kpis.openSupport)} icon={LifeBuoy} hint="Kullanıcı + organizatör" href={href('/destek')} />
                  )}
                </div>
              </div>
            )}
          </>
        );
      })()}

      {finance && (
        <AdminSection
          title="Finans özeti"
          description="Salt okunur. Kayıtlı ve hesaplanmış tutarlar banka mutabakatı veya fatura yerine geçmez."
          actions={
            <Link href={href('/muhasebe')} className="text-sm font-semibold text-[var(--bf-accent-ink)] hover:underline">
              Muhasebe →
            </Link>
          }
        >
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <MetricCard label="Kayıtlı brüt satış" metric={finance.grossRecorded} icon={Receipt} format={formatTRY} kind="recorded" hint="Ödenmiş siparişler" />
            <MetricCard label="Hesaplanan komisyon" metric={finance.commissionCalculated} icon={Wallet} format={formatTRY} kind="calculated" hint="Sipariş üzerindeki komisyon" />
            <MetricCard
              label={PAYOUT_REVIEW_CATEGORY_LABELS.verified_paid}
              metric={finance.payouts.ok ? { ok: true, value: finance.payouts.value.verified_paid.net } : { ok: false }}
              icon={BadgeCheck}
              format={formatTRY}
              kind="verified"
              hint={finance.payouts.ok ? `${finance.payouts.value.verified_paid.count} hakediş, banka referanslı` : undefined}
            />
            <MetricCard
              label={PAYOUT_REVIEW_CATEGORY_LABELS.needs_review}
              metric={finance.payouts.ok ? { ok: true, value: finance.payouts.value.needs_review.net } : { ok: false }}
              icon={Inbox}
              format={formatTRY}
              kind="calculated"
              hint={finance.payouts.ok ? `${finance.payouts.value.needs_review.count} hakediş` : undefined}
            />
          </div>
          {finance.payouts.ok && (
            <p className="mt-3 text-xs text-muted-foreground">
              {PAYOUT_REVIEW_CATEGORY_LABELS.payable}: {finance.payouts.value.payable.count} kayıt ·{' '}
              {formatTRY(finance.payouts.value.payable.net)}. Bu tutar ödeme onayı değildir; inceleme sonrası işlem yapılır.
            </p>
          )}
        </AdminSection>
      )}

      {eventSales && (
        <AdminSection title="Etkinlik bazında satış" description="Yayındaki BiletFeed etkinlikleri; davetiye ve baskı satış sayılmaz.">
          <AdminEventsSalesTable rows={eventSales} />
        </AdminSection>
      )}
    </div>
  );
}
