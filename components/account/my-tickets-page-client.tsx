'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Calendar, Clock, MapPin, QrCode, Receipt, Search, Send, Ticket } from 'lucide-react';
import { AccountProfileTabs } from '@/components/account/account-profile-tabs';
import { EventCoverFrame } from '@/components/events/event-cover-media';
import { EmptyState } from '@/components/ui/empty-state';
import { formatEventDate, formatEventTime } from '@/lib/data/mock-events';
import type { MockPurchasedTicket } from '@/lib/data/mock-user';
import type { TransferView } from '@/lib/account/ticket-transfer-view';
import {
  countTicketsByTab,
  daysUntilLabel,
  filterTicketsByTab,
  groupTicketsByEvent,
  nextUpcomingTicket,
  ticketDisplayStatus,
  type TicketTab
} from '@/lib/account/ticket-tabs';
import { cn } from '@/lib/utils';

const TABS: { id: TicketTab; label: string }[] = [
  { id: 'active', label: 'Yaklaşan' },
  { id: 'past', label: 'Geçmiş' },
  { id: 'transfers', label: 'Aktarım bekleyen' },
  { id: 'refunds', label: 'İptal / iade' }
];

const EMPTY: Record<TicketTab, { title: string; description: string }> = {
  active: {
    title: 'Yaklaşan biletiniz yok',
    description: 'Bilet aldığınız etkinlikler burada, en yakın tarih en üstte görünür.'
  },
  past: {
    title: 'Geçmiş biletiniz yok',
    description: 'Katıldığınız etkinliklerin biletleri etkinlik bittikten sonra burada kalır.'
  },
  transfers: {
    title: 'Bekleyen aktarım yok',
    description: 'Bir bileti başkasına aktardığınızda, alıcı kabul edene kadar burada görünür.'
  },
  refunds: {
    title: 'İptal veya iade edilen bilet yok',
    description: 'İptal edilen ya da iadesi yapılan biletler giriş için kullanılamaz ve burada listelenir.'
  }
};

const TONE: Record<'ok' | 'neutral' | 'warn' | 'error', string> = {
  ok: 'bg-[var(--bf-success-soft)] text-[var(--success-text)]',
  neutral: 'bg-[var(--bf-muted-surface)] text-muted-foreground',
  warn: 'bg-[var(--bf-warning-soft)] text-[var(--warning-text)]',
  error: 'bg-[var(--bf-danger-soft)] text-[var(--danger-text)]'
};

function Pill({ tone, children }: { tone: keyof typeof TONE; children: React.ReactNode }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-semibold', TONE[tone])}>
      {children}
    </span>
  );
}

function Cover({ src, className }: { src: string; className: string }) {
  return src ? (
    <EventCoverFrame src={src} alt="" className={cn('shrink-0 bg-muted', className)} sizes="160px" unoptimized />
  ) : (
    <div className={cn('shrink-0 bg-[var(--bf-muted-surface)]', className)} aria-hidden />
  );
}

function NextUpCard({ ticket }: { ticket: MockPurchasedTicket }) {
  return (
    <section
      aria-label="Sıradaki etkinliğiniz"
      className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-card shadow-[var(--shadow-sm)]"
    >
      <div className="flex flex-col sm:flex-row">
        <Cover src={ticket.eventImage} className="aspect-[16/9] w-full sm:aspect-auto sm:w-56" />
        <div className="flex min-w-0 flex-1 flex-col gap-3 p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Sıradaki etkinlik · {daysUntilLabel(ticket.eventDate)}
          </p>
          <h2 className="line-clamp-2 text-xl font-bold tracking-tight">{ticket.eventTitle}</h2>
          <ul className="space-y-1 text-sm text-muted-foreground">
            <li className="flex items-center gap-2">
              <Calendar className="size-4 shrink-0" aria-hidden />
              {formatEventDate(ticket.eventDate)} · {formatEventTime(ticket.eventDate)}
            </li>
            <li className="flex items-center gap-2">
              <MapPin className="size-4 shrink-0" aria-hidden />
              {ticket.venue}, {ticket.city}
            </li>
            <li className="flex items-center gap-2">
              <Ticket className="size-4 shrink-0" aria-hidden />
              {ticket.ticketType}
            </li>
          </ul>
          <div className="mt-auto pt-1">
            <Link
              href={`/biletlerim/${ticket.id}`}
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground hover:opacity-90 focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]"
            >
              <QrCode className="size-4" aria-hidden />
              QR biletini aç
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

function TicketGroupCard({
  tickets,
  pendingOutgoing,
  received
}: {
  tickets: MockPurchasedTicket[];
  pendingOutgoing: Set<string>;
  received: Set<string>;
}) {
  const first = tickets[0];
  return (
    <li className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-card shadow-[var(--shadow-sm)]">
      <div className="flex gap-4 p-4">
        <Cover src={first.eventImage} className="size-20 rounded-xl md:size-24" />
        <div className="min-w-0 flex-1">
          <h3 className="line-clamp-2 font-semibold leading-snug">
            {first.eventSlug ? (
              <Link href={`/etkinlik/${first.eventSlug}`} className="hover:underline">
                {first.eventTitle}
              </Link>
            ) : (
              first.eventTitle
            )}
          </h3>
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="flex items-center gap-1">
              <Calendar className="size-3.5" aria-hidden />
              {formatEventDate(first.eventDate)}
            </span>
            <span className="flex items-center gap-1">
              <Clock className="size-3.5" aria-hidden />
              {formatEventTime(first.eventDate)}
            </span>
            <span className="flex items-center gap-1">
              <MapPin className="size-3.5" aria-hidden />
              {first.venue}, {first.city}
            </span>
          </div>
          {tickets.length > 1 && (
            <p className="mt-2 text-xs font-semibold text-foreground">{tickets.length} bilet</p>
          )}
        </div>
      </div>
      <ul className="divide-y divide-border border-t border-border">
        {tickets.map((ticket) => {
          const status = ticketDisplayStatus(ticket);
          return (
            <li key={ticket.id}>
              <Link
                href={`/biletlerim/${ticket.id}`}
                className="flex min-h-14 items-center gap-3 px-4 py-3 hover:bg-[var(--bf-muted-surface)]/60 focus-visible:outline-none focus-visible:shadow-[inset_var(--shadow-focus)]"
              >
                <QrCode className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{ticket.ticketType}</span>
                  <span className="block truncate font-mono text-xs text-muted-foreground">{ticket.code}</span>
                </span>
                <span className="flex flex-wrap justify-end gap-1">
                  {ticket.isInvitation && <Pill tone="neutral">Davetiye</Pill>}
                  {received.has(ticket.id) && <Pill tone="neutral">Devralındı</Pill>}
                  {pendingOutgoing.has(ticket.id) && <Pill tone="warn">Aktarım bekliyor</Pill>}
                  <Pill tone={status.tone}>{status.label}</Pill>
                </span>
                <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </Link>
            </li>
          );
        })}
      </ul>
    </li>
  );
}

export function MyTicketsPageClient({
  tickets,
  transfers
}: {
  tickets: MockPurchasedTicket[];
  transfers: TransferView;
}) {
  const [tab, setTab] = useState<TicketTab>('active');
  const [search, setSearch] = useState('');
  const pendingOutgoing = useMemo(() => new Set(transfers.pendingOutgoingIds), [transfers.pendingOutgoingIds]);
  const received = useMemo(() => new Set(transfers.receivedIds), [transfers.receivedIds]);
  const counts = useMemo(() => countTicketsByTab(tickets, pendingOutgoing), [tickets, pendingOutgoing]);
  const nextUp = useMemo(() => nextUpcomingTicket(tickets, pendingOutgoing), [tickets, pendingOutgoing]);
  const groups = useMemo(
    () => groupTicketsByEvent(filterTicketsByTab(tickets, tab, search, pendingOutgoing)),
    [tickets, tab, search, pendingOutgoing]
  );
  const empty = EMPTY[tab];
  const showNextUp = tab === 'active' && !search.trim() && nextUp;

  return (
    <div className="max-w-5xl">
      <AccountProfileTabs />

      <header className="mt-2 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Biletlerim</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Dijital bilet cüzdanınız. Girişte QR kodu bilet detayından açın.
          </p>
        </div>
        <Link href="/siparislerim" className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--bf-text-link)] hover:underline">
          <Receipt className="size-4" aria-hidden />
          Siparişlerim
        </Link>
      </header>

      {tickets.length === 0 ? (
        <div className="mt-6">
          <EmptyState
            icon={Ticket}
            title="Henüz biletiniz yok"
            description="Bir etkinlik için bilet aldığınızda veya size bilet aktarıldığında burada görünür."
            action={{ label: 'Etkinlikleri keşfet', href: '/etkinlikler' }}
          />
        </div>
      ) : (
        <div className="mt-6 space-y-5">
          {showNextUp && <NextUpCard ticket={nextUp} />}

          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div role="tablist" aria-label="Bilet kategorileri" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
              {TABS.map((item) => {
                const selected = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setTab(item.id)}
                    className={cn(
                      'inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]',
                      selected
                        ? 'border-foreground bg-foreground text-background'
                        : 'border-border text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {item.label}
                    <span className={cn('text-xs tabular-nums', selected ? 'opacity-80' : 'opacity-70')}>
                      {counts[item.id]}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="relative w-full md:max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Etkinlik, mekân veya bilet kodu"
                aria-label="Biletlerde ara"
                className="h-11 w-full rounded-full border border-border bg-background pl-9 pr-4 text-base outline-none focus-visible:shadow-[var(--shadow-focus)] md:text-sm"
              />
            </div>
          </div>

          <div role="tabpanel" aria-label={TABS.find((x) => x.id === tab)?.label}>
            {tab === 'transfers' && transfers.pendingOutgoing.length > 0 && (
              <p className="mb-3 rounded-xl bg-[var(--bf-warning-soft)] px-4 py-3 text-sm text-[var(--warning-text)]">
                Alıcı kabul edene kadar bilet sizde kalır ve aktarılmış sayılmaz. Bekleyen aktarımı geri alma
                özelliği şu an yok; sorun yaşarsanız destekle iletişime geçin.
              </p>
            )}
            {groups.length === 0 ? (
              <EmptyState size="compact" icon={Ticket} title={empty.title} description={empty.description} />
            ) : (
              <ul className="space-y-4">
                {groups.map((g) => (
                  <TicketGroupCard key={g.key} tickets={g.tickets} pendingOutgoing={pendingOutgoing} received={received} />
                ))}
              </ul>
            )}
          </div>

          {tab === 'transfers' && transfers.completedOutgoing.length > 0 && (
            <section className="rounded-[var(--radius-card)] border border-border bg-card p-4">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Send className="size-4" aria-hidden />
                Tamamlanan aktarımlar
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">
                Kabul edilen biletler artık alıcının hesabındadır ve bu hesaptan açılamaz.
              </p>
              <ul className="mt-3 divide-y divide-border text-sm">
                {transfers.completedOutgoing.map((tr) => (
                  <li key={tr.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="min-w-0 truncate font-medium">{tr.eventTitle}</span>
                    <span className="text-xs text-muted-foreground">
                      {tr.counterpart} · {new Date(tr.at).toLocaleDateString('tr-TR')}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
