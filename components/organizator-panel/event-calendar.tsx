'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  buildMonthGrid,
  groupEventsByDay,
  istanbulDayKey,
  shiftMonth,
  type MonthKey
} from '@/lib/organizator/event-calendar';
import { eventStatusLabel, eventStatusTone, type EventStatusTone } from '@/lib/organizator/status';
import { formatEventTime } from '@/lib/data/mock-events';
import type { OrganizatorEventRow } from '@/components/organizator-panel/event-management-table';
import { cn } from '@/lib/utils';

const WEEKDAYS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

const TONE_CHIP: Record<EventStatusTone, string> = {
  success: 'border-l-[var(--bf-success)]',
  warning: 'border-l-[var(--bf-warning)]',
  destructive: 'border-l-destructive line-through decoration-1',
  soldOut: 'border-l-muted-foreground/50 text-muted-foreground',
  secondary: 'border-l-border border-dashed text-muted-foreground'
};

function monthTitle({ year, month }: MonthKey): string {
  return new Intl.DateTimeFormat('tr-TR', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

function dayTitle(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  return new Intl.DateTimeFormat('tr-TR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC'
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function EventCalendar({
  events,
  month,
  onMonthChange,
  workspaceHref
}: {
  events: OrganizatorEventRow[];
  month: MonthKey;
  onMonthChange: (next: MonthKey) => void;
  workspaceHref: (id: string) => string;
}) {
  const cells = useMemo(() => buildMonthGrid(month), [month]);
  const byDay = useMemo(
    () => groupEventsByDay(events, new Set(cells.map((c) => c.key))),
    [events, cells]
  );
  const todayKey = istanbulDayKey(new Date());
  const now = new Date();
  const monthDays = cells.filter((c) => c.inMonth && byDay.has(c.key));
  const monthEventCount = new Set(monthDays.flatMap((c) => byDay.get(c.key)!.map((e) => e.id)))
    .size;

  function renderChip(e: OrganizatorEventRow, compact = false) {
    const end = new Date(e.endDate);
    const tone = eventStatusTone(e.status, end, now);
    const label = eventStatusLabel(e.status, end);
    return (
      <Link
        key={e.id}
        href={workspaceHref(e.id)}
        className={cn(
          'block rounded-md border border-l-4 bg-background px-2 text-left outline-none transition-colors hover:bg-[var(--bf-muted-surface)] focus-visible:shadow-[var(--shadow-focus)]',
          compact ? 'py-1 text-[11px] leading-tight' : 'min-h-11 py-2 text-sm',
          TONE_CHIP[tone]
        )}
        title={`${e.title} · ${label}`}
      >
        <span className={cn('block truncate font-medium', compact ? '' : 'text-foreground')}>
          {e.title}
        </span>
        <span className="block truncate text-muted-foreground">
          {formatEventTime(e.startDate)} · {label}
        </span>
      </Link>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => onMonthChange(shiftMonth(month, -1))}
          className="inline-flex size-11 items-center justify-center rounded-lg border bg-card outline-none hover:bg-[var(--bf-muted-surface)] focus-visible:shadow-[var(--shadow-focus)]"
          aria-label="Önceki ay"
        >
          <ChevronLeft className="size-4" aria-hidden />
        </button>
        <div className="text-center">
          <h3 className="text-base font-semibold capitalize text-foreground" aria-live="polite">
            {monthTitle(month)}
          </h3>
          <p className="text-xs text-muted-foreground">{monthEventCount} etkinlik</p>
        </div>
        <button
          type="button"
          onClick={() => onMonthChange(shiftMonth(month, 1))}
          className="inline-flex size-11 items-center justify-center rounded-lg border bg-card outline-none hover:bg-[var(--bf-muted-surface)] focus-visible:shadow-[var(--shadow-focus)]"
          aria-label="Sonraki ay"
        >
          <ChevronRight className="size-4" aria-hidden />
        </button>
      </div>

      {/* Masaüstü: ay ızgarası */}
      <div className="hidden md:block">
        <div
          className="grid grid-cols-7 border-b text-center text-xs font-semibold uppercase tracking-wide text-muted-foreground"
          aria-hidden
        >
          {WEEKDAYS.map((d) => (
            <div key={d} className="py-2">
              {d}
            </div>
          ))}
        </div>
        <ol className="grid grid-cols-7 border-l">
          {cells.map((c) => {
            const list = byDay.get(c.key) ?? [];
            const isToday = c.key === todayKey;
            return (
              <li
                key={c.key}
                className={cn(
                  'min-h-28 border-b border-r p-1.5',
                  !c.inMonth && 'bg-[var(--bf-muted-surface)]/50'
                )}
                aria-label={`${dayTitle(c.key)}${list.length ? `, ${list.length} etkinlik` : ''}`}
              >
                <span
                  className={cn(
                    'mb-1 inline-flex size-6 items-center justify-center rounded-full text-xs',
                    c.inMonth ? 'text-foreground' : 'text-muted-foreground',
                    isToday && 'bg-[var(--bf-neon)] font-bold text-[var(--bf-neon-on)]'
                  )}
                >
                  {c.day}
                </span>
                <div className="space-y-1">
                  {list.slice(0, 3).map((e) => renderChip(e, true))}
                  {list.length > 3 ? (
                    <p className="px-1 text-[11px] text-muted-foreground">
                      +{list.length - 3} etkinlik daha
                    </p>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      </div>

      {/* Mobil: gün gün ajanda */}
      <div className="md:hidden">
        {monthDays.length === 0 ? (
          <p className="rounded-lg border bg-card p-6 text-center text-sm text-muted-foreground">
            Bu ay filtreye uyan etkinlik yok.
          </p>
        ) : (
          <ol className="space-y-4">
            {monthDays.map((c) => (
              <li key={c.key}>
                <h4
                  className={cn(
                    'mb-2 text-sm font-semibold capitalize',
                    c.key === todayKey ? 'text-[var(--bf-accent-ink)]' : 'text-foreground'
                  )}
                >
                  {dayTitle(c.key)}
                  {c.key === todayKey ? ' · Bugün' : ''}
                </h4>
                <div className="space-y-2">{byDay.get(c.key)!.map((e) => renderChip(e))}</div>
              </li>
            ))}
          </ol>
        )}
      </div>

      <p className="text-xs text-muted-foreground">
        Renk şeridi durumu gösterir: yeşil yayında, sarı onay bekliyor, kesikli taslak, gri geçmiş,
        üstü çizili iptal. Etkinliğe dokunarak çalışma alanını açın.
      </p>
    </div>
  );
}
