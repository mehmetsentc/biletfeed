'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ORGANIZER_EVENT_FILTERS,
  countOrganizerEventFilters,
  matchesOrganizerEventFilter,
  parseOrganizerEventFilter,
  type OrganizerEventFilterId
} from '@/lib/organizator/event-filters';
import {
  CalendarDays,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  List,
  MapPin,
  Plus,
  Search,
  Trash2
} from 'lucide-react';
import {
  formatMonthParam,
  parseEventView,
  parseMonthParam,
  type EventView,
  type MonthKey
} from '@/lib/organizator/event-calendar';
import { EventCalendar } from '@/components/organizator-panel/event-calendar';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger
} from '@/components/ui/alert-dialog';
import { formatEventDate, formatEventTime } from '@/lib/data/mock-events';
import { eventStatusLabel, eventStatusTone } from '@/lib/organizator/status';
import { Badge } from '@/components/ui/badge';
import { CoverImage } from '@/components/events/cover-image';
import { toast } from 'sonner';
import type { EventStatus } from '@prisma/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export interface OrganizatorEventRow {
  id: string;
  slug: string;
  displayId: string;
  title: string;
  startDate: string;
  endDate: string;
  status: EventStatus;
  ticketSold: number;
  ticketCapacity: number;
  venue: { name: string } | null;
  category: { name: string };
  coverImage?: string | null;
  city?: string | null;
}

/** Küçük kapak — görsel yoksa / yüklenemezse marka zemini (CoverImage) */
function EventThumb({ src, className }: { src?: string | null; className?: string }) {
  return (
    <span
      className={cn(
        'relative block shrink-0 overflow-hidden rounded-lg bg-[var(--bf-muted-surface)]',
        className
      )}
      aria-hidden
    >
      {src ? <CoverImage src={src} alt="" fill sizes="96px" className="object-cover" /> : null}
    </span>
  );
}

function StatusBadge({ status, endDate }: { status: EventStatus; endDate: string }) {
  const end = new Date(endDate);
  return (
    <Badge variant={eventStatusTone(status, end)} size="lg" className="rounded-full font-semibold">
      {eventStatusLabel(status, end)}
    </Badge>
  );
}

function TicketProgress({ sold, capacity }: { sold: number; capacity: number }) {
  const pct = capacity > 0 ? Math.min(100, Math.round((sold / capacity) * 100)) : 0;

  return (
    <div className="min-w-[120px] space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-semibold text-foreground">
          {sold}
          <span className="font-normal text-muted-foreground">
            {capacity > 0 ? ` / ${capacity}` : ''}
          </span>
        </span>
        {capacity > 0 && <span className="text-muted-foreground">%{pct}</span>}
      </div>
      {capacity > 0 && (
        <div
          className="h-1.5 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-label="Satılan bilet oranı"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
        >
          <div
            className="h-full rounded-full bg-primary transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>
      )}
    </div>
  );
}

function EventDateCell({ startDate, endDate }: { startDate: string; endDate: string }) {
  const sameDay = formatEventDate(startDate) === formatEventDate(endDate);

  return (
    <div className="space-y-0.5 whitespace-nowrap">
      <p className="font-medium text-foreground">{formatEventDate(startDate)}</p>
      <p className="text-xs text-muted-foreground">
        {formatEventTime(startDate)}
        {!sameDay && (
          <>
            {' '}
            – {formatEventDate(endDate)} {formatEventTime(endDate)}
          </>
        )}
        {sameDay && endDate !== startDate && <> – {formatEventTime(endDate)}</>}
      </p>
    </div>
  );
}

const VIEW_OPTIONS = [
  { id: 'liste', label: 'Liste', icon: List },
  { id: 'kart', label: 'Kart', icon: LayoutGrid },
  { id: 'takvim', label: 'Takvim', icon: CalendarRange }
] as const;

export function EventManagementTable({
  events,
  organizationName
}: {
  events: OrganizatorEventRow[];
  organizationName: string;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [query, setQuery] = useState(() => searchParams?.get('q') ?? '');
  const [filter, setFilter] = useState<OrganizerEventFilterId>(() =>
    parseOrganizerEventFilter(searchParams?.get('durum'))
  );
  const [page, setPage] = useState(1);
  const [view, setView] = useState<EventView>(() => parseEventView(searchParams?.get('gorunum')));
  const [month, setMonth] = useState<MonthKey>(() => parseMonthParam(searchParams?.get('ay')));

  // Filtre ve arama URL'de: paylaşılabilir, geri/ileri ile korunur.
  // (router.replace yerine history — RSC yeniden isteği oluşturmaz)
  useEffect(() => {
    const t = window.setTimeout(() => {
      const url = new URL(window.location.href);
      if (filter === 'tumu') url.searchParams.delete('durum');
      else url.searchParams.set('durum', filter);
      const q = query.trim();
      if (q) url.searchParams.set('q', q);
      else url.searchParams.delete('q');
      if (view === 'liste') url.searchParams.delete('gorunum');
      else url.searchParams.set('gorunum', view);
      if (view === 'takvim') url.searchParams.set('ay', formatMonthParam(month));
      else url.searchParams.delete('ay');
      const next = `${url.pathname}${url.search}${url.hash}`;
      if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
        window.history.replaceState(window.history.state, '', next);
      }
    }, 250);
    return () => window.clearTimeout(t);
  }, [filter, query, view, month]);
  const perPage = view === 'kart' ? 9 : 8;
  const [deletingId, setDeletingId] = useState<string | null>(null);

  async function handleDelete(eventId: string) {
    setDeletingId(eventId);
    try {
      const res = await fetch(`/api/organizer/events/${eventId}`, {
        method: 'DELETE',
        credentials: 'same-origin'
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        toast.error(d.error ?? 'Etkinlik silinemedi');
        return;
      }
      toast.success('Etkinlik silindi');
      router.refresh();
    } catch {
      toast.error('Bağlantı hatası — etkinlik silinemedi');
    } finally {
      setDeletingId(null);
    }
  }

  function canDelete(event: OrganizatorEventRow): boolean {
    const isPast = new Date(event.endDate) < new Date();
    const isDraftOrCancelled = event.status === 'draft' || event.status === 'cancelled';
    return isPast || isDraftOrCancelled;
  }

  function renderEventCard(event: OrganizatorEventRow, layout: 'row' | 'card') {
    return (
      <article
        key={event.id}
        className={cn(
          'relative space-y-4 transition-colors has-[a:focus-visible]:bg-muted/30',
          layout === 'row'
            ? 'px-5 py-5 hover:bg-muted/30'
            : 'overflow-hidden rounded-xl border border-border bg-card p-4 shadow-sm hover:shadow-md'
        )}
      >
        {layout === 'card' ? (
          <EventThumb
            src={event.coverImage}
            className="-mx-4 -mt-4 aspect-video w-[calc(100%+2rem)] rounded-none"
          />
        ) : null}
        <div className="flex items-start justify-between gap-3">
          {layout === 'row' ? (
            <EventThumb src={event.coverImage} className="aspect-square w-14" />
          ) : null}
          <div className="min-w-0 flex-1">
            {/* Kartın tamamı bu bağlantıyla tıklanır (stretched link); silme
                  alanı üstte (z-10) kalır — iç içe etkileşimli öğe yok. */}
            <Link
              href={`/organizator-panel/etkinlik/${event.id}`}
              className="text-base font-semibold text-foreground outline-none after:absolute after:inset-0 hover:text-[var(--bf-accent-ink)] focus-visible:underline"
            >
              {event.title}
            </Link>
            <p className="mt-1 font-mono text-xs text-muted-foreground">
              {event.displayId} · {event.category.name}
            </p>
          </div>
          <div className="relative z-10 flex flex-col items-end gap-2">
            <StatusBadge status={event.status} endDate={event.endDate} />
            {canDelete(event) && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <button
                    type="button"
                    className="flex min-h-11 items-center gap-1 rounded px-2 text-xs text-muted-foreground outline-none hover:text-destructive focus-visible:shadow-[var(--shadow-focus)] disabled:opacity-50"
                    disabled={deletingId === event.id}
                    aria-label={`${event.title} etkinliğini panelden sil`}
                  >
                    <Trash2 className="size-3" aria-hidden />
                    Sil
                  </button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Etkinliği panelden kaldır?</AlertDialogTitle>
                    <AlertDialogDescription>
                      <strong>{event.title}</strong> etkinliği organizatör panelinizden
                      kaldırılacak. Sistem kayıtları ve satış verileri korunur.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Vazgeç</AlertDialogCancel>
                    <AlertDialogAction
                      onClick={() => void handleDelete(event.id)}
                      className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    >
                      {deletingId === event.id ? 'Siliniyor…' : 'Evet, Kaldır'}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
          </div>
        </div>

        <div className="grid gap-2 text-sm text-muted-foreground">
          <p className="inline-flex items-center gap-2">
            <CalendarDays className="size-4 shrink-0 text-[var(--bf-accent-ink)]/80" />
            {formatEventDate(event.startDate)} · {formatEventTime(event.startDate)}
          </p>
          {(event.venue?.name || event.city) && (
            <p className="inline-flex items-center gap-2">
              <MapPin className="size-4 shrink-0 text-[var(--bf-accent-ink)]/80" aria-hidden />
              {[event.venue?.name, event.city].filter(Boolean).join(', ')}
            </p>
          )}
        </div>

        <TicketProgress sold={event.ticketSold} capacity={event.ticketCapacity} />
      </article>
    );
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('tr-TR');
    const now = new Date();
    const byStatus = events.filter((e) => matchesOrganizerEventFilter(e, filter, now));
    if (!q) return byStatus;
    return byStatus.filter(
      (e) =>
        e.title.toLocaleLowerCase('tr-TR').includes(q) ||
        e.displayId.toLowerCase().includes(q) ||
        e.venue?.name.toLowerCase().includes(q) ||
        e.category.name.toLowerCase().includes(q)
    );
  }, [events, query, filter]);

  const counts = useMemo(() => countOrganizerEventFilters(events), [events]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / perPage));
  // Arama / silme sonrası sayfa aralık dışında kalmasın
  const currentPage = Math.min(page, totalPages);
  const pageEvents = filtered.slice((currentPage - 1) * perPage, currentPage * perPage);

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      {/* Başlık */}
      <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm font-medium text-muted-foreground">Organizer Studio</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-foreground md:text-3xl">
            Etkinliklerim
          </h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
            {organizationName} etkinliklerinizi yönetin, satışları takip edin ve yeni etkinlik
            oluşturun.
          </p>
        </div>
        <Link
          href="/organizator-panel/etkinlik/yeni"
          className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground outline-none transition-colors hover:bg-[var(--bf-neon-pressed)] focus-visible:shadow-[var(--shadow-focus)]"
        >
          <Plus className="size-4" aria-hidden />
          Etkinlik Oluştur
        </Link>
      </div>

      {/* Durum filtreleri (URL: ?durum=) */}
      <div
        role="group"
        aria-label="Etkinlik durumuna göre filtrele"
        className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0"
      >
        {ORGANIZER_EVENT_FILTERS.map((f) => {
          const active = filter === f.id;
          return (
            <button
              key={f.id}
              type="button"
              aria-pressed={active}
              onClick={() => {
                setFilter(f.id);
                setPage(1);
              }}
              className={cn(
                'inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-medium outline-none transition-colors focus-visible:shadow-[var(--shadow-focus)]',
                active
                  ? 'border-transparent bg-foreground text-background'
                  : 'border-border bg-card text-foreground hover:bg-[var(--bf-muted-surface)]'
              )}
            >
              {f.label}
              <span
                className={cn(
                  'rounded-full px-1.5 text-xs tabular-nums',
                  active ? 'bg-background/20' : 'bg-[var(--bf-muted-surface)] text-muted-foreground'
                )}
              >
                {counts[f.id]}
              </span>
            </button>
          );
        })}
      </div>

      {/* Liste kartı */}
      <section className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
        <div className="flex flex-col gap-4 border-b border-border px-5 py-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-foreground">
              {ORGANIZER_EVENT_FILTERS.find((f) => f.id === filter)?.label ?? 'Tümü'} etkinlikler
            </h2>
            <p className="mt-0.5 text-sm text-muted-foreground" aria-live="polite">
              {filtered.length} kayıt listeleniyor
            </p>
          </div>
          <div className="relative w-full sm:max-w-xs">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              type="search"
              aria-label="Etkinliklerde ara"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Etkinlik, mekan veya ID ara…"
              className="h-10 border-input bg-background pl-9"
            />
          </div>
        </div>
        <div className="flex border-b border-border px-5 py-3">
          <div
            role="group"
            aria-label="Görünüm"
            className="inline-flex rounded-lg border border-border bg-background p-1"
          >
            {VIEW_OPTIONS.map((o) => {
              const active = view === o.id;
              return (
                <button
                  key={o.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setView(o.id);
                    setPage(1);
                  }}
                  className={cn(
                    'inline-flex min-h-11 items-center gap-2 rounded-md px-3 text-sm font-medium outline-none transition-colors focus-visible:shadow-[var(--shadow-focus)] sm:px-4',
                    active
                      ? 'bg-foreground text-background'
                      : 'text-muted-foreground hover:bg-[var(--bf-muted-surface)] hover:text-foreground'
                  )}
                >
                  <o.icon className="size-4" aria-hidden />
                  {o.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Masaüstü tablo */}
        <div
          className={cn(
            'hidden overflow-x-auto',
            view === 'liste' && pageEvents.length > 0 && 'lg:block'
          )}
        >
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <th className="px-5 py-3.5">Etkinlik</th>
                <th className="px-5 py-3.5">Kategori</th>
                <th className="px-5 py-3.5">Mekan</th>
                <th className="px-5 py-3.5">Tarih</th>
                <th className="px-5 py-3.5">Bilet</th>
                <th className="px-5 py-3.5">Durum</th>
                <th className="relative px-5 py-3.5"><span className="sr-only">İşlemler</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pageEvents.map((event) => (
                <tr
                  key={event.id}
                  className="cursor-pointer transition-colors hover:bg-muted/30"
                  onClick={() => router.push(`/organizator-panel/etkinlik/${event.id}`)}
                >
                  <td className="px-5 py-4">
                    <div className="flex items-center gap-3">
                      <EventThumb src={event.coverImage} className="aspect-video w-20" />
                      <Link
                        href={`/organizator-panel/etkinlik/${event.id}`}
                        className="group block max-w-[280px]"
                      >
                        <p className="font-semibold text-foreground transition-colors group-hover:text-[var(--bf-accent-ink)]">
                          {event.title}
                        </p>
                        <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                          {event.displayId}
                        </p>
                      </Link>
                    </div>
                  </td>
                  <td className="px-5 py-4 text-muted-foreground">{event.category.name}</td>
                  <td className="px-5 py-4">
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <MapPin className="size-3.5 shrink-0 text-muted-foreground/70" />
                      {event.venue?.name || '—'}
                    </span>
                  </td>
                  <td className="px-5 py-4">
                    <EventDateCell startDate={event.startDate} endDate={event.endDate} />
                  </td>
                  <td className="px-5 py-4">
                    <TicketProgress sold={event.ticketSold} capacity={event.ticketCapacity} />
                  </td>
                  <td className="px-5 py-4">
                    <StatusBadge status={event.status} endDate={event.endDate} />
                  </td>
                  <td className="px-5 py-4" onClick={(e) => e.stopPropagation()}>
                    {canDelete(event) && (
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <button
                            type="button"
                            className="flex items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground outline-none transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:shadow-[var(--shadow-focus)] disabled:opacity-50"
                            disabled={deletingId === event.id}
                            aria-label={`${event.title} etkinliğini panelden sil`}
                          >
                            <Trash2 className="size-3.5" aria-hidden />
                            Sil
                          </button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Etkinliği panelden kaldır?</AlertDialogTitle>
                            <AlertDialogDescription>
                              <strong>{event.title}</strong> etkinliği organizatör panelinizden
                              kaldırılacak. Sistem kayıtları ve satış verileri korunmaya devam eder;
                              bu işlem yalnızca sizin görünümünüzü etkiler.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Vazgeç</AlertDialogCancel>
                            <AlertDialogAction
                              onClick={() => void handleDelete(event.id)}
                              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                            >
                              {deletingId === event.id ? 'Siliniyor…' : 'Evet, Kaldır'}
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Mobil kartlar (liste görünümü) */}
        <div className={cn('divide-y divide-border lg:hidden', view !== 'liste' && 'hidden')}>
          {pageEvents.map((event) => renderEventCard(event, 'row'))}
        </div>

        {view === 'kart' && pageEvents.length > 0 && (
          <div className="grid gap-4 p-5 sm:grid-cols-2 xl:grid-cols-3">
            {pageEvents.map((event) => renderEventCard(event, 'card'))}
          </div>
        )}

        {view === 'takvim' && (
          <div className="p-3 sm:p-5">
            <EventCalendar
              events={filtered}
              month={month}
              onMonthChange={setMonth}
              workspaceHref={(id) => `/organizator-panel/etkinlik/${id}`}
            />
          </div>
        )}

        {view !== 'takvim' && pageEvents.length === 0 && (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <span className="flex size-14 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
              <CalendarDays className="size-7" />
            </span>
            <p className="mt-4 text-base font-semibold text-foreground">
              {query || filter !== 'tumu' ? 'Sonuç bulunamadı' : 'Henüz etkinlik yok'}
            </p>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">
              {query || filter !== 'tumu'
                ? 'Seçili filtre ve aramayla eşleşen etkinlik bulunamadı.'
                : 'İlk etkinliğinizi oluşturarak bilet satışına başlayın.'}
            </p>
            {!query && filter === 'tumu' && (
              <Link
                href="/organizator-panel/etkinlik/yeni"
                className="mt-6 inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
              >
                <Plus className="size-4" />
                Etkinlik Oluştur
              </Link>
            )}
          </div>
        )}

        {view !== 'takvim' && filtered.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-muted/20 px-5 py-4">
            <p className="text-sm text-muted-foreground">
              Sayfa {currentPage} / {totalPages}
            </p>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={currentPage <= 1}
                onClick={() => setPage(currentPage - 1)}
                className="gap-1 border-border bg-background"
              >
                <ChevronLeft className="size-4" />
                Önceki
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={currentPage >= totalPages}
                onClick={() => setPage(currentPage + 1)}
                className="gap-1 border-border bg-background"
              >
                Sonraki
                <ChevronRight className="size-4" />
              </Button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
