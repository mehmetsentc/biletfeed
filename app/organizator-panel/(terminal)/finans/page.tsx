import type { Metadata } from 'next';
import Link from 'next/link';
import { headers } from 'next/headers';
import {
  AlertTriangle,
  BadgePercent,
  CalendarClock,
  CheckCircle2,
  CircleSlash,
  Info,
  ReceiptText,
  RotateCcw,
  SearchCheck,
  Ticket,
  Wallet
} from 'lucide-react';
import { requireOrganizer } from '@/lib/auth/guards';
import { getOrganizerForSession } from '@/lib/auth/organizer-api';
import { redirectToPanel } from '@/lib/auth/panel-paths-server';
import { isPanelHostHeader } from '@/lib/auth/panel-paths';
import { getOrganizerTicketEvents } from '@/lib/services/organizer-ticket-filters';
import {
  getOrganizerFinanceSummary,
  parseFinanceQuery,
  type FinanceSummary
} from '@/lib/services/organizer-finance-summary';
import { DashboardStatCard } from '@/components/organizator-panel/dashboard-stat-card';
import { FinanceFilterForm } from '@/components/organizator-panel/finance-filter-form';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Finansal Özet | BiletFeed Panel' };
export const dynamic = 'force-dynamic';

function money(cents: number): string {
  return new Intl.NumberFormat('tr-TR', {
    style: 'currency',
    currency: 'TRY',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(cents / 100);
}

function istanbulDateStr(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(d);
}

function RowStat({
  icon: Icon,
  label,
  value,
  note,
  tone = 'default'
}: {
  icon: typeof Wallet;
  label: string;
  value: string;
  note?: string;
  tone?: 'default' | 'success' | 'warning' | 'danger';
}) {
  return (
    <li className="flex items-start gap-3 py-3">
      <span
        className={cn(
          'mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg',
          tone === 'success' && 'bg-[var(--bf-success)]/10 text-[var(--bf-success-text)]',
          tone === 'warning' && 'bg-[var(--bf-warning-soft)] text-[var(--bf-warning-text)]',
          tone === 'danger' && 'bg-destructive/10 text-destructive',
          tone === 'default' && 'bg-[var(--bf-muted-surface)] text-muted-foreground'
        )}
        aria-hidden
      >
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="text-sm font-medium text-foreground">{label}</span>
          <span className="font-semibold tabular-nums text-foreground">{value}</span>
        </div>
        {note ? <p className="mt-0.5 text-xs text-muted-foreground">{note}</p> : null}
      </div>
    </li>
  );
}

function SummaryBody({ s }: { s: FinanceSummary }) {
  const r = s.payouts.review;
  const noSales = s.sales.paidOrderCount === 0;
  return (
    <>
      <section aria-labelledby="fin-sales" className="space-y-3">
        <h2 id="fin-sales" className="text-lg font-semibold text-foreground">
          Satışlar
        </h2>
        {noSales ? (
          <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground" role="status">
            Bu filtrede ödenmiş satış yok. Tutarlar 0 olarak gösterilir; bu bir veri hatası değildir.
          </p>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <DashboardStatCard
            label="Brüt bilet satışı"
            value={money(s.sales.grossCents)}
            hint={`${s.sales.paidOrderCount.toLocaleString('tr-TR')} ödenmiş sipariş`}
            icon={Wallet}
            accent="primary"
          />
          <DashboardStatCard
            label="Satılan bilet"
            value={s.sales.ticketsSold.toLocaleString('tr-TR')}
            hint="Davetiye ve baskı hariç"
            icon={Ticket}
          />
          <DashboardStatCard
            label="Platform komisyonu"
            value={money(s.sales.commissionCents)}
            hint="Siparişte kayıtlı komisyon"
            icon={BadgePercent}
          />
          <DashboardStatCard
            label="Tahmini net gelir"
            value={money(s.payouts.estimatedNetCents)}
            hint={
              s.payouts.recordCount === 0
                ? 'Henüz hakediş kaydı yok'
                : 'Hakediş kayıtlarından · kesinleşmiş değildir'
            }
            icon={ReceiptText}
          />
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="fin-deductions" className="rounded-[var(--radius-card)] border bg-card p-5 shadow-[var(--shadow-sm)]">
          <h2 id="fin-deductions" className="text-base font-semibold text-foreground">
            Kesintiler
          </h2>
          <ul className="divide-y">
            <RowStat icon={BadgePercent} label="Platform komisyonu" value={money(s.sales.commissionCents)} />
            <RowStat
              icon={Ticket}
              label="İndirim / kupon"
              value={money(s.sales.discountCents)}
              note="Ödenmiş siparişlerde uygulanan indirim"
            />
            <RowStat
              icon={SearchCheck}
              label="Ödeme sağlayıcı kesintisi"
              value={s.providerFees.verifiedCount > 0 ? money(s.providerFees.verifiedCents) : 'Doğrulanmadı'}
              note={
                s.providerFees.unverifiedCount > 0
                  ? `${s.providerFees.verifiedCount} siparişin kesintisi mutabakatla doğrulandı; ${s.providerFees.unverifiedCount} kayıt henüz doğrulanmadı ve tutara dahil değil.`
                  : s.providerFees.verifiedCount > 0
                    ? 'Yalnız mutabakatı tamamlanmış kayıtlar'
                    : 'Sağlayıcı kesintisi mutabakat tamamlanınca gösterilir.'
              }
              tone={s.providerFees.verifiedCount > 0 ? 'default' : 'warning'}
            />
          </ul>
        </section>

        <section aria-labelledby="fin-payouts" className="rounded-[var(--radius-card)] border bg-card p-5 shadow-[var(--shadow-sm)]">
          <h2 id="fin-payouts" className="text-base font-semibold text-foreground">
            Hakediş durumu
          </h2>
          {s.payouts.recordCount === 0 ? (
            <p className="py-3 text-sm text-muted-foreground">
              Bu filtrede hakediş kaydı yok. Hakedişler ödenmiş siparişlerden sistem tarafından oluşturulur.
            </p>
          ) : (
            <ul className="divide-y">
              <RowStat
                icon={CalendarClock}
                label="Planlı hakediş"
                value={money(s.payouts.scheduled.netCents)}
                note={`${s.payouts.scheduled.count} kayıt · ödeme tarihi planlandı, henüz ödenmedi`}
              />
              <RowStat
                icon={CheckCircle2}
                label="Ödeme incelemesine uygun"
                value={money(Math.round(r.payable.net * 100))}
                note={`${r.payable.count} kayıt`}
              />
              <RowStat
                icon={AlertTriangle}
                label="İnceleme gerektiren"
                value={money(Math.round(r.needs_review.net * 100))}
                note={`${r.needs_review.count} kayıt · BiletFeed muhasebe ekibi inceliyor`}
                tone={r.needs_review.count > 0 ? 'warning' : 'default'}
              />
              <RowStat
                icon={CheckCircle2}
                label="Doğrulanmış ödemeler"
                value={money(Math.round(r.verified_paid.net * 100))}
                note={`${r.verified_paid.count} kayıt · banka referansıyla ödendi`}
                tone={r.verified_paid.count > 0 ? 'success' : 'default'}
              />
            </ul>
          )}
        </section>
      </div>

      <section aria-labelledby="fin-reversals" className="rounded-[var(--radius-card)] border bg-card p-5 shadow-[var(--shadow-sm)]">
        <h2 id="fin-reversals" className="text-base font-semibold text-foreground">
          İptal ve iadeler
        </h2>
        <ul className="grid divide-y md:grid-cols-3 md:divide-x md:divide-y-0 md:[&>li]:px-4 md:[&>li:first-child]:pl-0">
          <RowStat
            icon={CircleSlash}
            label="İptal edilmiş işlemler"
            value={s.cancelled.count.toLocaleString('tr-TR')}
            note={`Sipariş tutarı ${money(s.cancelled.totalCents)} · tahsil edilmedi`}
          />
          <RowStat
            icon={RotateCcw}
            label="İade edilmiş siparişler"
            value={s.refunded.count.toLocaleString('tr-TR')}
            note={`Toplam ${money(s.refunded.totalCents)}`}
            tone={s.refunded.count > 0 ? 'danger' : 'default'}
          />
          <RowStat
            icon={RotateCcw}
            label="İade talepleri"
            value={`${s.refundRequests.open} açık`}
            note={`${s.refundRequests.completed} tamamlandı`}
          />
        </ul>
      </section>
    </>
  );
}

interface PageProps {
  searchParams: Promise<{ etkinlik?: string; baslangic?: string; bitis?: string }>;
}

export default async function OrganizerFinancePage({ searchParams }: PageProps) {
  const session = await requireOrganizer();
  const organizer = await getOrganizerForSession(session.uid, session.email);
  if (!organizer) return redirectToPanel('/kurulum');

  const params = await searchParams;
  const query = parseFinanceQuery(params);
  const host = (await headers()).get('host');
  const basePath = isPanelHostHeader(host) ? '/finans' : '/organizator-panel/finans';

  const events = await getOrganizerTicketEvents(organizer.id);
  // Başka organizatörün etkinlik kimliği verilirse filtre yok sayılır
  if (query.eventId && !events.some((e) => e.id === query.eventId)) query.eventId = undefined;

  let summary: FinanceSummary | null = null;
  try {
    summary = await getOrganizerFinanceSummary(organizer.id, query);
  } catch (err) {
    console.error('[finans] özet yüklenemedi', err instanceof Error ? err.message : err);
  }

  const now = new Date();
  const today = istanbulDateStr(now);
  const presets = [
    { label: 'Tüm zamanlar', from: undefined, to: undefined },
    {
      label: 'Son 30 gün',
      from: istanbulDateStr(new Date(now.getTime() - 29 * 86_400_000)),
      to: today
    },
    { label: 'Bu ay', from: `${today.slice(0, 7)}-01`, to: today }
  ];
  const presetHref = (from?: string, to?: string) => {
    const p = new URLSearchParams();
    if (query.eventId) p.set('etkinlik', query.eventId);
    if (from) p.set('baslangic', from);
    if (to) p.set('bitis', to);
    const qs = p.toString();
    return qs ? `${basePath}?${qs}` : basePath;
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Finansal Özet</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Sipariş tarihine göre raporlanır. Tutarlar bilgilendirme amaçlıdır; kesin hakediş, banka
          mutabakatı ve fatura sonrası BiletFeed muhasebesi tarafından onaylanır.
        </p>
      </div>

      <FinanceFilterForm
        key={`${query.eventId}|${query.fromStr}|${query.toStr}`}
        basePath={basePath}
        events={events.map((e) => ({ id: e.id, title: e.title }))}
        eventId={query.eventId}
        from={query.fromStr}
        to={query.toStr}
      />

      <nav aria-label="Hızlı tarih aralığı" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {presets.map((p) => {
          const active = (p.from ?? '') === (query.fromStr ?? '') && (p.to ?? '') === (query.toStr ?? '');
          return (
            <Link
              key={p.label}
              href={presetHref(p.from, p.to)}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-11 shrink-0 items-center rounded-full border px-4 text-sm transition-colors',
                active
                  ? 'border-transparent bg-[var(--bf-neon)] font-semibold text-[var(--bf-neon-on)]'
                  : 'bg-card text-muted-foreground hover:text-foreground'
              )}
            >
              {p.label}
            </Link>
          );
        })}
      </nav>

      {summary ? (
        <SummaryBody s={summary} />
      ) : (
        <div role="alert" className="flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          <div>
            <p className="font-medium text-foreground">Finansal veriler yüklenemedi</p>
            <p className="mt-1 text-muted-foreground">
              Değerler sıfır olarak gösterilmedi. Sayfayı yenileyin; sorun sürerse destek ekibine yazın.
            </p>
          </div>
        </div>
      )}

      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        Davetiye ve fiziki baskı biletleri satış tutarlarına dahil değildir. Sağlayıcı kesintisi yalnız
        mutabakatı tamamlanmış kayıtlar için kesin değer olarak gösterilir.
      </p>
    </div>
  );
}
