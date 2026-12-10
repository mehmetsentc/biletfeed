import Link from 'next/link';
import type { MockEvent } from '@/lib/data/mock-events';
import {
  formatEventCountdown,
  formatMobileEventDateLine
} from '@/lib/events/mobile-event-date';
import { getEventCardState } from '@/lib/events/event-card-state';
import { EventCoverFrame } from '@/components/events/event-cover-media';
import { cn } from '@/lib/utils';

type HomeEventScrollCardProps = {
  event: MockEvent;
  className?: string;
};

/**
 * Ana sayfa mobil şeritlerindeki kompakt kart. Satış durumu, fiyat ve dış
 * platform bilgisi merkezi EventCard ile aynı kaynaktan (getEventCardState)
 * gelir; uydurma popülerlik/kontenjan bilgisi yoktur.
 */
export function HomeEventScrollCard({ event, className }: HomeEventScrollCardProps) {
  const state = getEventCardState(event);
  const inactive =
    state.availability === 'cancelled' ||
    state.availability === 'ended' ||
    state.availability === 'sold_out';
  const location =
    event.isOnline || event.citySlug === 'online'
      ? 'Online'
      : `${event.city}${event.venue ? `, ${event.venue.split(',')[0]}` : ''}`;

  return (
    <Link
      href={`/etkinlik/${event.slug}`}
      className={cn(
        'group flex w-[9.5rem] shrink-0 flex-col overflow-hidden rounded-2xl bg-card shadow-[var(--shadow-sm)] ring-1 ring-border/60 outline-none transition-transform duration-200 focus-visible:shadow-[var(--shadow-focus)] active:scale-[0.98] sm:w-[10.5rem]',
        className
      )}
    >
      <EventCoverFrame
        src={event.coverImage}
        alt=""
        className={cn('aspect-video', inactive && 'grayscale')}
        sizes="168px"
      >
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-transparent" />
        {state.statusLabel ? (
          <span
            className={cn(
              'absolute bottom-1.5 left-1.5 max-w-[calc(100%-0.75rem)] truncate rounded-full px-2 py-0.5 text-[10px] font-bold',
              state.availability === 'external'
                ? 'bg-white/90 text-black'
                : 'bg-black/75 text-white'
            )}
          >
            {state.statusLabel}
          </span>
        ) : null}
      </EventCoverFrame>

      <div className="flex flex-1 flex-col gap-1 p-3">
        <h3 className="line-clamp-2 text-sm font-bold leading-snug text-foreground">
          {event.title}
        </h3>
        <p className="text-xs font-semibold capitalize text-[var(--bf-accent-ink)]">
          {formatMobileEventDateLine(event.startDate)}
        </p>
        <p className="line-clamp-1 text-xs text-muted-foreground">{location}</p>
        <div className="mt-auto flex items-end justify-between gap-2 pt-1">
          {state.priceLabel ? (
            <p
              className={cn(
                'text-xs font-bold text-foreground',
                inactive && 'text-muted-foreground line-through'
              )}
            >
              {state.priceIsStartingFrom ? (
                <span className="sr-only">Başlangıç fiyatı </span>
              ) : null}
              {state.priceLabel}
            </p>
          ) : (
            <span />
          )}
          {state.availability === 'on_sale' ? (
            <p className="text-[11px] font-medium text-muted-foreground">
              {formatEventCountdown(event.startDate)}
            </p>
          ) : null}
        </div>
      </div>
    </Link>
  );
}
