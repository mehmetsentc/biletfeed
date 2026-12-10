import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { maskDisplayName, maskEmail } from '@/lib/admin/pii';
import { AdminPageHeader } from '@/components/admin/control-center/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getAccountingOrganizerDetail } from '@/lib/services/accounting-admin';
import { Badge } from '@/components/ui/badge';
import { adminHref } from '@/lib/config/domain';

function money(amount: number, currency = 'TRY') {
  return `${currency === 'TRY' ? '₺' : currency + ' '}${amount.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}`;
}

function EventFinanceTable({
  title,
  rows,
  organizerId,
  commissionRatePercent,
  vatRate
}: {
  title: string;
  rows: Array<{
    eventId: string;
    eventTitle: string;
    startDate: Date;
    status: string;
    ticketsSold: number;
    invitationsSent: number;
    grossSales: number;
    serviceFee: number;
    vatAmount: number;
    paymentReceived: number;
    payoutPending: number;
  }>;
  organizerId: string;
  commissionRatePercent: string;
  vatRate: number;
}) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="relative overflow-x-auto rounded-[var(--radius-card)] border border-border bg-card">
        <table className="w-full min-w-[1280px] text-sm">
          <thead className="border-b border-border bg-[var(--bf-muted-surface)]/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="p-3 font-medium">Etkinlik</th>
              <th className="p-3 font-medium">Tarih</th>
              <th className="p-3 font-medium">Durum</th>
              <th className="p-3 font-medium">Satılan bilet</th>
              <th className="p-3 font-medium">Davetiye</th>
              <th className="p-3 font-medium">Satış</th>
              <th className="p-3 font-medium">Hizmet bedeli (%{commissionRatePercent})</th>
              <th className="p-3 font-medium">KDV (%{vatRate})</th>
              <th className="p-3 font-medium" title="PSP kesintisi sabit oranla tahmin edilmiştir">Tahmini net tahsilat</th>
              <th className="p-3 font-medium">Hakediş</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.eventId} className="border-b border-border last:border-0 hover:bg-[var(--bf-muted-surface)]/40">
                <td className="p-3">
                  <Link
                    className="font-semibold hover:underline"
                    href={adminHref(`/muhasebe/${organizerId}/etkinlik/${row.eventId}`)}
                  >
                    {row.eventTitle}
                  </Link>
                </td>
                <td className="p-3 whitespace-nowrap">{row.startDate.toLocaleDateString('tr-TR')}</td>
                <td className="p-3">
                  <Badge variant="secondary">{row.status}</Badge>
                </td>
                <td className="p-3">{row.ticketsSold}</td>
                <td className="p-3">{row.invitationsSent}</td>
                <td className="p-3">{money(row.grossSales)}</td>
                <td className="p-3">
                  <span className="font-medium">{money(row.serviceFee)}</span>
                  <span className="ml-1 text-xs text-muted-foreground">(%{commissionRatePercent})</span>
                </td>
                <td className="p-3">
                  <span className="font-medium">{money(row.vatAmount)}</span>
                  <span className="ml-1 text-xs text-muted-foreground">(%{vatRate})</span>
                </td>
                <td className="p-3">{money(row.paymentReceived)}</td>
                <td className="p-3">{money(row.payoutPending)}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={10} className="p-8 text-center text-muted-foreground">
                  Kayıt yok.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default async function AdminAccountingOrganizerDetailPage({
  params
}: {
  params: Promise<{ organizerId: string }>;
}) {
  const access = await enforceAdminPageAccess('/admin/muhasebe');
  const { organizerId } = await params;
  const detail = await getAccountingOrganizerDetail(organizerId);
  if (!detail) notFound();
  const owner = detail.organizer.owner;
  const ownerLabel = access.isSuperAdmin
    ? `${owner.displayName} (${owner.email})`
    : `${maskDisplayName(owner.displayName, owner.email)} (${maskEmail(owner.email)})`;

  return (
    <div className="space-y-8">
      <div>
        <Link href={adminHref('/muhasebe')} className="mb-3 inline-flex text-sm text-muted-foreground hover:text-foreground">
          ← Muhasebe
        </Link>
        <AdminPageHeader
          eyebrow="Finans · Organizatör"
          title={detail.organizer.name}
          description={`${ownerLabel} · ${detail.organizer.slug}. Tutarlar sipariş kayıtlarından hesaplanır; banka mutabakatı yapılmamış tutarlar kesinleşmiş borç değildir.`}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-[var(--radius-card)] border border-border bg-card p-4 shadow-[var(--shadow-sm)]">
          <p className="text-sm text-muted-foreground">Gelecek etkinlik</p>
          <p className="mt-1 text-2xl font-bold">{detail.upcomingEvents.length}</p>
        </div>
        <div className="rounded-[var(--radius-card)] border border-border bg-card p-4 shadow-[var(--shadow-sm)]">
          <p className="text-sm text-muted-foreground">Geçmiş etkinlik</p>
          <p className="mt-1 text-2xl font-bold">{detail.pastEvents.length}</p>
        </div>
        <div className="rounded-[var(--radius-card)] border border-border bg-card p-4 shadow-[var(--shadow-sm)]">
          <p className="text-sm text-muted-foreground">Platform komisyonu</p>
          <p className="mt-1 text-2xl font-bold">%{detail.organizer.commissionRatePercent}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {detail.organizer.commissionRateCustom
              ? 'Organizatöre özel oran'
              : 'Platform varsayılan oranı'}
          </p>
        </div>
        <div className="rounded-[var(--radius-card)] border border-border bg-card p-4 shadow-[var(--shadow-sm)]">
          <p className="text-sm text-muted-foreground">KDV oranı</p>
          <p className="mt-1 text-2xl font-bold">%{detail.vatRate}</p>
          <p className="mt-1 text-xs text-muted-foreground">Brüt satıştan ayrıştırılır</p>
        </div>
      </div>

      <EventFinanceTable
        title="Gelecek Etkinlikler"
        rows={detail.upcomingEvents}
        organizerId={detail.organizer.id}
        commissionRatePercent={detail.organizer.commissionRatePercent}
        vatRate={detail.vatRate}
      />
      <EventFinanceTable
        title="Geçmiş Etkinlikler"
        rows={detail.pastEvents}
        organizerId={detail.organizer.id}
        commissionRatePercent={detail.organizer.commissionRatePercent}
        vatRate={detail.vatRate}
      />
    </div>
  );
}
