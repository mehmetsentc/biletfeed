import Link from 'next/link';
import {
  AlertTriangle,
  CalendarClock,
  CalendarDays,
  ExternalLink,
  Gauge,
  Hourglass,
  Info,
  Plus,
  Radio,
  ScanLine
} from 'lucide-react';
import { requireOrganizer } from '@/lib/auth/guards';
import { getOrganizerForSession } from '@/lib/auth/organizer-api';
import { redirectToPanel } from '@/lib/auth/panel-paths-server';
import { getOrganizerSalesStats } from '@/lib/services/organizer-sales-stats';
import { getOrganizerCheckInStats } from '@/lib/services/ticket-admin';
import { listOrganizerEventsDetailed } from '@/lib/services/organizer-events';
import { buildDashboardSummary } from '@/lib/organizator/dashboard-summary';
import { CheckInStatsPanel } from '@/components/organizator-panel/check-in-stats';
import { SalesStatsGrid } from '@/components/organizator-panel/sales-stats-grid';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { getGirisUrl } from '@/lib/config/domain';
import { formatEventTime } from '@/lib/data/mock-events';
import { cn } from '@/lib/utils';

const ORG_STATUS: Record<string, { label: string; variant: 'success' | 'warning' | 'destructive' }> = {
  approved: { label: 'Hesap onaylı', variant: 'success' },
  pending: { label: 'Hesap onay bekliyor', variant: 'warning' },
  suspended: { label: 'Hesap askıda', variant: 'destructive' }
};

function Kpi({
  label,
  value,
  hint,
  icon: Icon
}: {
  label: string;
  value: string;
  hint?: string;
  icon: typeof Radio;
}) {
  return (
    <div className="rounded-[var(--radius-card)] border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        <Icon className="size-4 text-muted-foreground" aria-hidden />
      </div>
      <p className="mt-2 text-2xl font-bold tabular-nums tracking-tight text-foreground">{value}</p>
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export default async function OrganizatorHomePage() {
  const session = await requireOrganizer();
  const organizer = await getOrganizerForSession(session.uid, session.email);
  if (!organizer) return redirectToPanel('/kurulum');

  // Üç sorgu paralel; KPI'lar tek etkinlik sorgusundan türetilir.
  const [salesStats, checkIn, events] = await Promise.all([
    getOrganizerSalesStats(organizer.id),
    getOrganizerCheckInStats(organizer.id),
    listOrganizerEventsDetailed(organizer.id)
  ]);
  const summary = buildDashboardSummary(
    events.map((e) => ({
      id: e.id,
      title: e.title,
      status: e.status,
      startDate: e.startDate,
      endDate: e.endDate,
      ticketSold: e.ticketSold,
      ticketCapacity: e.ticketCapacity,
      venueName: e.venue?.name ?? null,
      cityName: e.city?.name ?? null
    }))
  );
  const gateTerminalUrl = getGirisUrl('/tarayici');
  const orgStatus = ORG_STATUS[organizer.status] ?? ORG_STATUS.pending;

  return (
    <div className="mx-auto max-w-7xl space-y-8">
      {/* Başlık */}
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          <p className="text-sm font-medium text-muted-foreground">Genel Bakış</p>
          <h1 className="mt-1 truncate text-2xl font-bold tracking-tight text-foreground md:text-3xl">
            {organizer.name}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge variant={orgStatus.variant} size="lg">
              {orgStatus.label}
            </Badge>
            {organizer.verified ? (
              <Badge variant="info" size="lg">
                Doğrulanmış organizatör
              </Badge>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="lg" className="gap-2 font-semibold">
            <a href={gateTerminalUrl} target="_blank" rel="noopener noreferrer">
              <ScanLine className="size-4" aria-hidden />
              QR Giriş Kontrolü
              <span className="sr-only">(yeni sekmede açılır)</span>
            </a>
          </Button>
          <Button asChild size="lg" className="gap-2 font-semibold">
            <Link href="/organizator-panel/etkinlik/yeni">
              <Plus className="size-4" aria-hidden />
              Etkinlik Oluştur
            </Link>
          </Button>
        </div>
      </div>

      {/* Dikkat gerektirenler */}
      {summary.attention.length > 0 && (
        <section aria-labelledby="attention-title" className="space-y-2">
          <h2 id="attention-title" className="text-sm font-semibold text-foreground">
            Dikkat gerektirenler
          </h2>
          <ul className="grid gap-2 md:grid-cols-2">
            {summary.attention.map((item) => {
              const Icon = item.tone === 'warning' ? AlertTriangle : Info;
              const body = (
                <>
                  <Icon
                    className={cn(
                      'mt-0.5 size-4 shrink-0',
                      item.tone === 'warning'
                        ? 'text-[var(--bf-warning-text)]'
                        : 'text-[var(--bf-info-text)]'
                    )}
                    aria-hidden
                  />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-foreground">
                      {item.title}
                    </span>
                    <span className="block text-sm text-muted-foreground">{item.description}</span>
                  </span>
                </>
              );
              const cls = cn(
                'flex gap-3 rounded-[var(--radius-card)] border p-3',
                item.tone === 'warning'
                  ? 'border-[var(--bf-warning)]/30 bg-[var(--bf-warning-soft)]'
                  : 'border-border bg-card'
              );
              return (
                <li key={item.id}>
                  {item.eventId ? (
                    <Link
                      href={`/organizator-panel/etkinlik/${item.eventId}`}
                      className={cn(cls, 'outline-none hover:border-foreground/30 focus-visible:shadow-[var(--shadow-focus)]')}
                    >
                      {body}
                    </Link>
                  ) : (
                    <div className={cls}>{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Etkinlik KPI'ları (gerçek veri; finans içermez) */}
      <section aria-label="Etkinlik özetleri" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Aktif etkinlik" value={String(summary.activeEvents)} hint="Yayında, bitmemiş" icon={Radio} />
        <Kpi label="Yaklaşan" value={String(summary.upcomingEvents)} hint="Henüz başlamamış" icon={CalendarClock} />
        <Kpi label="Onay bekleyen" value={String(summary.pendingEvents)} icon={Hourglass} />
        <Kpi
          label="Kontenjan doluluğu"
          value={summary.capacityFill ? `%${summary.capacityFill.pct}` : '—'}
          hint={
            summary.capacityFill
              ? `${summary.capacityFill.sold.toLocaleString('tr-TR')} / ${summary.capacityFill.capacity.toLocaleString('tr-TR')} bilet`
              : 'Aktif etkinlikte kapasite tanımlı değil'
          }
          icon={Gauge}
        />
      </section>

      {/* Satış özeti */}
      <section aria-labelledby="sales-title" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="sales-title" className="text-lg font-semibold text-foreground">
            Satış özeti
          </h2>
          <p className="text-xs text-muted-foreground">
            Ödenmiş siparişlerden; komisyon öncesi brüt tutar. Hakediş veya kesinleşmiş gelir değildir.
          </p>
        </div>
        <SalesStatsGrid initial={salesStats} />
      </section>

      <div className="grid gap-6 lg:grid-cols-5">
        {/* Yaklaşan etkinlikler */}
        <Card className="border shadow-none lg:col-span-3">
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-base">Yaklaşan etkinlikler</CardTitle>
            <Link
              href="/organizator-panel/etkinlikler?durum=yayinda"
              className="text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              Tümünü gör
            </Link>
          </CardHeader>
          <CardContent>
            {summary.nextEvents.length === 0 ? (
              <EmptyState
                size="compact"
                icon={CalendarDays}
                title="Yaklaşan yayında etkinlik yok"
                description="Yeni bir etkinlik oluşturup onaya gönderdiğinizde burada görünür."
                action={{ label: 'Etkinlik Oluştur', href: '/organizator-panel/etkinlik/yeni' }}
              />
            ) : (
              <ul className="divide-y divide-border">
                {summary.nextEvents.map((e) => {
                  const pct =
                    e.ticketCapacity > 0
                      ? Math.min(100, Math.round((e.ticketSold / e.ticketCapacity) * 100))
                      : null;
                  return (
                    <li key={e.id}>
                      <Link
                        href={`/organizator-panel/etkinlik/${e.id}`}
                        className="flex items-center gap-4 rounded-lg py-3 outline-none hover:bg-[var(--bf-muted-surface)] focus-visible:shadow-[var(--shadow-focus)] sm:px-2"
                      >
                        <span className="w-14 shrink-0 text-center">
                          <span className="block text-xs font-semibold uppercase text-muted-foreground">
                            {e.startDate.toLocaleDateString('tr-TR', { month: 'short', timeZone: 'Europe/Istanbul' })}
                          </span>
                          <span className="block text-xl font-bold tabular-nums text-foreground">
                            {e.startDate.toLocaleDateString('tr-TR', { day: 'numeric', timeZone: 'Europe/Istanbul' })}
                          </span>
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-semibold text-foreground">{e.title}</span>
                          <span className="block truncate text-sm text-muted-foreground">
                            {formatEventTime(e.startDate.toISOString())}
                            {e.venueName || e.cityName
                              ? ` · ${[e.venueName, e.cityName].filter(Boolean).join(', ')}`
                              : ''}
                          </span>
                        </span>
                        <span className="hidden w-28 shrink-0 text-right text-sm tabular-nums sm:block">
                          {pct === null ? (
                            <span className="text-muted-foreground">Kapasite yok</span>
                          ) : (
                            <>
                              <span className="font-semibold text-foreground">{e.ticketSold}</span>
                              <span className="text-muted-foreground"> / {e.ticketCapacity}</span>
                              <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                                <span className="block h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                              </span>
                            </>
                          )}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        {/* Giriş durumu */}
        <Card className="border shadow-none lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-base">Giriş kontrolü</CardTitle>
            <a
              href={gateTerminalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              Terminali aç
              <ExternalLink className="size-3.5" aria-hidden />
              <span className="sr-only">(yeni sekmede açılır)</span>
            </a>
          </CardHeader>
          <CardContent>
            <CheckInStatsPanel stats={checkIn} showSummary={false} />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
