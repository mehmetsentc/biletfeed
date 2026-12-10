import Link from 'next/link';
import { ArrowUpRight, Calendar, Clock, MapPin } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { FavoriteButton } from '@/components/events/favorite-button';
import { CategoryBadge } from '@/components/events/category-badge';
import { SourceBadge } from '@/components/events/source-badge';
import { EventCoverFrame } from '@/components/events/event-cover-media';
import {
  type MockEvent,
  formatEventDate,
  formatEventMonthDay,
  formatEventTimeRange
} from '@/lib/data/mock-events';
import { getEventCardState, type EventCardState } from '@/lib/events/event-card-state';
import { cn } from '@/lib/utils';

/**
 * BiletFeed merkezi etkinlik kartı. Tüm listeleme yüzeyleri (ana sayfa, arama,
 * kategori, şehir, mekân, favoriler, benzer etkinlikler) bunu kullanır.
 *
 * - Kartın tamamı tek bağlantıdır (başlıktaki bağlantı `after:inset-0` ile genişler);
 *   favori butonu bağlantının DIŞINDA durur → iç içe etkileşimli öğe yok.
 * - Satış durumu yalnızca gerçek alanlardan gelir (getEventCardState):
 *   iptal / sona erdi / tükendi / dış platform. Uydurma kontenjan, popülerlik yok.
 * - Görsel oranı her yerde 16:9.
 */
export interface EventCardProps {
  event: MockEvent;
  variant?: 'default' | 'horizontal' | 'featured';
  className?: string;
  /** Kaynak rozeti (ör. ülke / platform) — kapak üzerinde */
  countryBadge?: string;
  isFavorite?: boolean;
  favoriteIcon?: 'heart' | 'star';
  /** Favori durumu sunucuda değişince (ör. Favorilerim listesinden düşürmek için). */
  onFavoriteChange?: (active: boolean) => void;
  /** Ekranın ilk görünen kartlarında görsel önceliği */
  priority?: boolean;
  /** Test/önizleme için sabit zaman */
  now?: Date;
}

function locationLine(event: MockEvent): string {
  if (event.isOnline || event.citySlug === 'online') return 'Online';
  return [event.venue, event.city].filter(Boolean).join(', ');
}

function StatusBadge({ state, overlay }: { state: EventCardState; overlay?: boolean }) {
  if (state.discountPercent) {
    return <Badge variant="discount">%{state.discountPercent} indirim</Badge>;
  }
  if (!state.statusLabel) return null;
  if (state.availability === 'external') {
    return overlay ? (
      <SourceBadge label={state.statusLabel} />
    ) : (
      <Badge variant="outline">{state.statusLabel}</Badge>
    );
  }
  const variant =
    state.availability === 'cancelled'
      ? 'cancelled'
      : state.availability === 'sold_out'
        ? 'soldOut'
        : 'secondary';
  return <Badge variant={variant}>{state.statusLabel}</Badge>;
}

function PriceLine({ state, className }: { state: EventCardState; className?: string }) {
  if (!state.priceLabel) return null;
  const inactive = state.availability === 'cancelled' || state.availability === 'ended';
  return (
    <p className={cn('text-sm', inactive && 'text-muted-foreground line-through decoration-1', className)}>
      {state.priceIsStartingFrom && (
        <span className="block text-[11px] font-medium uppercase tracking-wide text-muted-foreground no-underline">
          Başlangıç
        </span>
      )}
      <span className="font-bold text-foreground">{state.priceLabel}</span>
    </p>
  );
}

export function EventCard({
  event,
  variant = 'default',
  className,
  countryBadge,
  isFavorite = false,
  favoriteIcon = 'heart',
  onFavoriteChange,
  priority = false,
  now
}: EventCardProps) {
  const state = getEventCardState(event, now);
  const href = `/etkinlik/${event.slug}`;
  const inactive = state.availability === 'cancelled' || state.availability === 'ended';

  if (variant === 'horizontal') {
    return (
      <article
        className={cn(
          'group relative flex gap-4 rounded-[var(--radius-card)] border border-border bg-card p-3 transition-colors hover:bg-[var(--hover)] focus-within:shadow-[var(--shadow-focus)]',
          className
        )}
      >
        <EventCoverFrame
          src={event.coverImage}
          alt=""
          className={cn('aspect-video w-32 shrink-0 rounded-[var(--radius-sm)]', inactive && 'grayscale')}
          sizes="128px"
        />
        <div className="flex min-w-0 flex-1 flex-col justify-center gap-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <CategoryBadge slug={event.categorySlug} label={event.category} className="w-fit" />
            <StatusBadge state={state} />
          </div>
          <h3 className="line-clamp-2 text-sm font-semibold leading-snug">
            <Link href={href} className="outline-none after:absolute after:inset-0 after:content-['']">
              {event.title}
            </Link>
          </h3>
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <Calendar className="size-3 shrink-0" aria-hidden />
            {formatEventDate(event.startDate)}
            <span aria-hidden>·</span>
            <span className="truncate">{locationLine(event)}</span>
          </p>
          <PriceLine state={state} />
        </div>
      </article>
    );
  }

  if (variant === 'featured') {
    return (
      <article
        className={cn(
          'group relative overflow-hidden rounded-[var(--radius-card-lg)] focus-within:shadow-[var(--shadow-focus)]',
          className
        )}
      >
        <EventCoverFrame
          src={event.coverImage}
          alt=""
          className={cn('aspect-video', inactive && 'grayscale')}
          sizes="(max-width:768px) 100vw, 50vw"
          priority={priority}
        >
          <div className="absolute inset-0 event-image-overlay" />
          <div className="absolute inset-x-0 bottom-0 p-5 text-white md:p-6">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <CategoryBadge slug={event.categorySlug} label={event.category} variant="overlay" />
              <StatusBadge state={state} overlay />
            </div>
            <h3 className="text-xl font-bold leading-tight tracking-tight md:text-2xl">
              <Link href={href} className="outline-none after:absolute after:inset-0 after:content-['']">
                {event.title}
              </Link>
            </h3>
            <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-white/85">
              <span className="inline-flex items-center gap-1">
                <Calendar className="size-4" aria-hidden />
                {formatEventDate(event.startDate)}
              </span>
              <span className="inline-flex items-center gap-1">
                <MapPin className="size-4" aria-hidden />
                {locationLine(event)}
              </span>
            </p>
            {state.priceLabel && (
              <p className="mt-3 text-base font-bold">
                {state.priceIsStartingFrom && (
                  <span className="mr-1.5 text-xs font-medium uppercase tracking-wide text-white/75">Başlangıç</span>
                )}
                {state.priceLabel}
              </p>
            )}
          </div>
        </EventCoverFrame>
        <FavoriteButton
          className="absolute right-3 top-3 z-10"
          eventId={event.id}
          icon={favoriteIcon}
          onActiveChange={onFavoriteChange}
          initialActive={isFavorite}
        />
      </article>
    );
  }

  const { month, day } = formatEventMonthDay(event.startDate);

  return (
    <article
      className={cn(
        'card-premium group relative flex flex-col overflow-hidden bg-card focus-within:shadow-[var(--shadow-focus)]',
        className
      )}
    >
      <EventCoverFrame
        src={event.coverImage}
        alt=""
        className={cn('aspect-video', inactive && 'grayscale')}
        sizes="(max-width:640px) 100vw, (max-width:1024px) 50vw, 33vw"
        priority={priority}
      >
        <div className="pointer-events-none absolute inset-0 event-image-overlay-subtle" />
        <span className="absolute left-3 top-3 z-10 flex flex-wrap gap-1.5">
          {countryBadge && <SourceBadge label={countryBadge} />}
          <StatusBadge state={state} overlay />
        </span>
        <span className="absolute bottom-3 left-3 z-10">
          <CategoryBadge slug={event.categorySlug} label={event.category} variant="overlay" />
        </span>
      </EventCoverFrame>

      <div className="flex flex-1 gap-4 p-4 md:p-5">
        <div
          className="flex w-12 shrink-0 flex-col items-center justify-start pt-0.5 text-center"
          aria-hidden
        >
          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            {month}
          </span>
          <span className="text-2xl font-extrabold leading-none tabular-nums">{day}</span>
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <h3 className="line-clamp-2 text-base font-bold leading-snug tracking-tight">
            <Link href={href} className="outline-none after:absolute after:inset-0 after:z-[1] after:content-['']">
              {event.title}
            </Link>
          </h3>
          <p className="mt-1.5 flex items-center gap-1.5 text-sm text-muted-foreground">
            <MapPin className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{locationLine(event)}</span>
          </p>
          <p className="mt-0.5 flex items-center gap-1.5 text-sm text-muted-foreground">
            <Clock className="size-3.5 shrink-0" aria-hidden />
            <span className="sr-only">{formatEventDate(event.startDate)}, </span>
            {formatEventTimeRange(event)}
          </p>
          <div className="mt-auto flex items-end justify-between gap-3 pt-4">
            <PriceLine state={state} />
            <span
              className={cn(
                'inline-flex shrink-0 items-center gap-1 rounded-[var(--radius-badge)] px-3 py-1.5 text-xs font-semibold transition-colors',
                state.availability === 'on_sale'
                  ? 'bg-primary text-primary-foreground group-hover:bg-[var(--primary-hover)]'
                  : 'bg-secondary text-secondary-foreground'
              )}
              aria-hidden
            >
              {state.actionLabel}
              {state.availability === 'external' && <ArrowUpRight className="size-3.5" />}
            </span>
          </div>
        </div>
      </div>

      <FavoriteButton
        className="absolute right-3 top-3 z-20 !bg-card/90 !text-foreground shadow-[var(--shadow-sm)] backdrop-blur-sm hover:!bg-card"
        icon={favoriteIcon}
        onActiveChange={onFavoriteChange}
        eventId={event.id}
        initialActive={isFavorite}
      />
    </article>
  );
}
