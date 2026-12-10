import Link from 'next/link';
import { ExternalLink, Ticket } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getEventTicketUrl, getTicketButtonLabel } from '@/lib/events/ticket-url';
import { getEventTicketCta } from '@/lib/events/event-ticket-cta';
import { cn } from '@/lib/utils';
import { type MockEvent } from '@/lib/data/mock-events';

interface EventTabletTicketBarProps {
  event: MockEvent;
  purchasable?: boolean;
}

export function EventTabletTicketBar({
  event,
  purchasable = true
}: EventTabletTicketBarProps) {
  const ticketUrl = getEventTicketUrl(event);
  const cta = getEventTicketCta(event, purchasable);

  return (
    <div className="hidden items-center justify-between gap-4 rounded-2xl border border-border bg-card p-5 md:flex xl:hidden md:sticky md:top-20 md:z-30">
      <div className="min-w-0">
        {cta.priceLabel ? (
          <>
            <p className="text-sm font-medium text-muted-foreground">{cta.priceCaption}</p>
            <p
              className={cn(
                'text-2xl font-bold',
                cta.kind === 'disabled' && 'text-muted-foreground line-through'
              )}
            >
              {cta.priceLabel}
            </p>
          </>
        ) : (
          <p className="line-clamp-2 text-base font-semibold">{event.title}</p>
        )}
      </div>
      {cta.kind !== 'disabled' ? (
        <Button
          size="lg"
          className="h-12 gap-2 rounded-xl px-8 text-base font-bold"
          asChild
        >
          {cta.kind === 'external' ? (
            <a href={ticketUrl} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="size-5" aria-hidden />
              {getTicketButtonLabel(event)}
              <span className="sr-only"> (yeni sekmede açılır)</span>
            </a>
          ) : (
            <Link href={ticketUrl}>
              <Ticket className="size-5" aria-hidden />
              {event.isFree ? 'Kayıt ol' : 'Bilet al'}
            </Link>
          )}
        </Button>
      ) : (
        <span
          role="status"
          className="inline-flex h-12 shrink-0 items-center rounded-xl border border-border bg-muted px-8 text-base font-bold text-muted-foreground"
        >
          {cta.disabledLabel}
        </span>
      )}
    </div>
  );
}
