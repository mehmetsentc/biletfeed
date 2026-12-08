'use client';

import { resolveEventCta } from '@/lib/events/cta';
import { isPriceUnknown, PRICE_UNKNOWN_LABEL } from '@/lib/data/mock-events';
import { isEventEnded } from '@/lib/events/event-ended';
import Link from 'next/link';
import { ExternalLink, Ticket } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  getEventTicketUrl,
  getTicketButtonLabel,
  isExternalListing
} from '@/lib/events/ticket-url';
import { type MockEvent } from '@/lib/data/mock-events';

interface EventTicketSidebarProps {
  event: MockEvent;
  ticketLabel?: string;
  purchasable?: boolean;
}

export function EventTicketSidebar({
  event,
  ticketLabel = 'Standart Bilet',
  purchasable = true
}: EventTicketSidebarProps) {
  const priceText =
    isPriceUnknown(event)
      ? PRICE_UNKNOWN_LABEL
      : event.isFree || event.price === 0
      ? 'Ücretsiz'
      : `${event.price.toLocaleString('tr-TR')} ₺'den başlayan`;

  const ticketUrl = getEventTicketUrl(event);
  const external = isExternalListing(event);
  const ended = isEventEnded(event);
  const cta = resolveEventCta(event);

  return (
    <aside className="sticky top-24 space-y-6">
      {purchasable && !ended && cta.href ? (
        <Button
          size="lg"
          className="h-14 w-full gap-2 rounded-lg bg-primary text-base font-bold text-primary-foreground hover:bg-primary/90"
          asChild
        >
          {external || cta.external ? (
            <a href={ticketUrl} target="_blank" rel="noopener noreferrer nofollow">
              <ExternalLink className="size-5" />
              {getTicketButtonLabel(event)}
            </a>
          ) : (
            <Link href={ticketUrl}>
              <Ticket className="size-5" />
              {getTicketButtonLabel(event)}
            </Link>
          )}
        </Button>
      ) : (
        <Button
          size="lg"
          disabled
          className="h-14 w-full gap-2 rounded-lg text-base font-bold"
        >
          <Ticket className="size-5" />
          {ended ? 'Etkinlik sona erdi' : !cta.href ? cta.label : 'Bilet satışı henüz açık değil'}
        </Button>
      )}

      {!ended && cta.notice && (external || cta.external || !cta.href) && (
        <p className="text-xs text-muted-foreground">{cta.notice}</p>
      )}

      <div>
        <h2 className="text-lg font-bold">Bilet Bilgileri</h2>
        <div className="mt-4 flex items-start gap-3 text-sm">
          <Ticket className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <p>
            <span className="font-medium">{ticketLabel}:</span>{' '}
            <span className="text-muted-foreground">{priceText}</span>
          </p>
        </div>
      </div>
    </aside>
  );
}
