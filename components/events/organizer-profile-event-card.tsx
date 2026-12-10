import Link from 'next/link';
import { Pencil } from 'lucide-react';
import { EventCard } from '@/components/events/event-card';
import { Badge } from '@/components/ui/badge';
import type { MockEvent } from '@/lib/data/mock-events';
import { eventStatusLabel, eventStatusTone } from '@/lib/organizator/status';
import { cn } from '@/lib/utils';

interface OrganizerProfileEventCardProps {
  event: MockEvent;
  isOwner: boolean;
  className?: string;
}

/**
 * Organizatör profilindeki etkinlik kartı — merkezi EventCard'ı kullanır
 * (durum, fiyat ve satış mantığı tek yerde). Sahibi, yayında olmayan
 * etkinliklerinde yalnız kendisine görünen durum şeridi ve düzenleme
 * bağlantısı görür.
 */
export function OrganizerProfileEventCard({
  event,
  isOwner,
  className
}: OrganizerProfileEventCardProps) {
  const ownerOnly = isOwner && event.status && event.status !== 'published';

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      {ownerOnly && event.status ? (
        <div className="flex items-center justify-between gap-2 rounded-[var(--radius-input)] border border-dashed border-border bg-[var(--bf-muted-surface)] px-3 py-1.5">
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            <Badge variant={eventStatusTone(event.status, new Date(event.endDate))} size="sm">
              {eventStatusLabel(event.status, new Date(event.endDate))}
            </Badge>
            Yalnız size görünür
          </span>
          <Link
            href={`/organizator-panel/etkinlik/${event.id}/duzenle`}
            className="inline-flex min-h-9 items-center gap-1 rounded-md px-2 text-xs font-semibold text-foreground outline-none hover:text-[var(--bf-accent-ink)] focus-visible:shadow-[var(--shadow-focus)]"
          >
            <Pencil className="size-3.5" aria-hidden />
            Düzenle
            <span className="sr-only">: {event.title}</span>
          </Link>
        </div>
      ) : null}
      <EventCard event={event} />
    </div>
  );
}
