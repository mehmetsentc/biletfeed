import { EventCard, type EventCardProps } from '@/components/events/event-card';

/**
 * Geriye dönük uyumluluk: eski "Eventify" kart adı. Görünüm ve durum mantığı
 * merkezi EventCard'dan gelir (tek kart kaynağı).
 */
export function EventifyCard({
  event,
  countryBadge,
  className,
  isFavorite = false,
  priority
}: Pick<EventCardProps, 'event' | 'countryBadge' | 'className' | 'isFavorite' | 'priority'>) {
  return (
    <EventCard
      event={event}
      countryBadge={countryBadge}
      className={className}
      isFavorite={isFavorite}
      favoriteIcon="star"
      priority={priority}
    />
  );
}
