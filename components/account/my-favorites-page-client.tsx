'use client';

import { useMemo, useState } from 'react';
import { Heart } from 'lucide-react';
import { EventCard } from '@/components/events/event-card';
import { EmptyState } from '@/components/ui/empty-state';
import type { MockEvent } from '@/lib/data/mock-events';
import { cn } from '@/lib/utils';

type Tab = 'upcoming' | 'past';

function isPast(e: MockEvent, now: number): boolean {
  const end = new Date(e.endDate || e.startDate).getTime();
  return Number.isFinite(end) && end < now;
}

/**
 * Favori etkinlikler — FAZ 1 EventCard. Kalp ile çıkarılan etkinlik, sunucu
 * onayından sonra listeden düşer. Organizatör ve mekânlar Takip Ettiklerim'de.
 */
export function MyFavoritesPageClient({ events }: { events: MockEvent[] }) {
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [tab, setTab] = useState<Tab>('upcoming');
  const [now] = useState(() => Date.now());

  const live = events.filter((e) => !removed.has(e.id));
  const { upcoming, past } = useMemo(() => {
    const up: MockEvent[] = [];
    const pa: MockEvent[] = [];
    for (const e of live) (isPast(e, now) ? pa : up).push(e);
    up.sort((a, b) => a.startDate.localeCompare(b.startDate));
    pa.sort((a, b) => b.startDate.localeCompare(a.startDate));
    return { upcoming: up, past: pa };
  }, [live, now]);
  const list = tab === 'upcoming' ? upcoming : past;

  if (live.length === 0) {
    return (
      <EmptyState
        icon={Heart}
        title="Favori etkinliğiniz yok"
        description="Etkinlik kartlarındaki kalbe dokunarak favorilerinize ekleyin; yaklaşanları burada takip edin."
        action={{ label: 'Etkinlikleri keşfet', href: '/etkinlikler' }}
      />
    );
  }

  return (
    <div className="space-y-5">
      <div role="tablist" aria-label="Favori etkinlikler" className="flex gap-2">
        {([
          ['upcoming', 'Yaklaşan', upcoming.length],
          ['past', 'Geçmiş', past.length]
        ] as const).map(([key, label, count]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn(
              'inline-flex min-h-10 items-center gap-1.5 rounded-full border px-4 text-sm font-medium focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]',
              tab === key ? 'border-foreground bg-foreground text-background' : 'border-border bg-card text-muted-foreground hover:text-foreground'
            )}
          >
            {label}
            <span className="tabular-nums opacity-70">{count}</span>
          </button>
        ))}
      </div>
      {list.length === 0 ? (
        <p className="rounded-[var(--radius-card)] border border-dashed border-border py-10 text-center text-sm text-muted-foreground">
          {tab === 'upcoming' ? 'Yaklaşan favori etkinliğiniz yok.' : 'Geçmiş favori etkinliğiniz yok.'}
        </p>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((event, i) => (
            <EventCard
              key={event.id}
              event={event}
              isFavorite
              priority={i < 3}
              onFavoriteChange={(active) => {
                if (!active) setRemoved((prev) => new Set(prev).add(event.id));
              }}
            />
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">Kalbe dokunduğunuzda etkinlik favorilerinizden çıkarılır.</p>
    </div>
  );
}
