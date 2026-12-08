import { resolveEventCta } from '@/lib/events/cta';
import { isPriceUnknown, PRICE_UNKNOWN_LABEL } from '@/lib/data/mock-events';
import Link from 'next/link';
import { ExternalLink, Ticket } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  getEventTicketUrl,
  getTicketButtonLabel,
  isExternalListing
} from '@/lib/events/ticket-url';
import { type MockEvent } from '@/lib/data/mock-events';

interface EventTabletTicketBarProps {
  event: MockEvent;
  purchasable?: boolean;
}

export function EventTabletTicketBar({
  event,
  purchasable = true
}: EventTabletTicketBarProps) {
  const external = isExternalListing(event);
  const ticketUrl = getEventTicketUrl(event);
  const cta = resolveEventCta(event);

  const priceText =
    isPriceUnknown(event)
      ? PRICE_UNKNOWN_LABEL
      : event.isFree || event.price === 0
      ? 'Ücretsiz'
      : `${event.price.toLocaleString('tr-TR')} ₺`;

  return (
    <div className="hidden items-center justify-between gap-4 rounded-2xl border border-border bg-card p-5 md:flex xl:hidden md:sticky md:top-20 md:z-30">
      <div>
        <p className="text-sm font-medium text-muted-foreground">Başlangıç fiyatı</p>
        <p className="text-2xl font-bold">{priceText}</p>
      </div>
      {purchasable && cta.href ? (
        <Button
          size="lg"
          className="h-12 gap-2 rounded-xl px-8 text-base font-bold"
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
              Bilet Al
            </Link>
          )}
        </Button>
      ) : (
        <Button size="lg" disabled className="h-12 rounded-xl px-8 text-base font-bold">
          {!cta.href ? cta.label : 'Satış kapalı'}
        </Button>
      )}
    </div>
  );
}
