'use client';

import Link from 'next/link';
import { ExternalLink, Ticket } from 'lucide-react';
import { useTranslations } from '@/components/providers';
import { Button } from '@/components/ui/button';
import { getEventTicketUrl } from '@/lib/events/ticket-url';
import { getEventPlatformTheme } from '@/lib/events/platform-theme';
import { getEventTicketCta } from '@/lib/events/event-ticket-cta';
import type { MockEvent } from '@/lib/data/mock-events';
import { mobileBottomNavOffsetClass, shouldHideBottomNav } from '@/lib/layout/navigation';
import { cn } from '@/lib/utils';
import { usePathname } from 'next/navigation';

interface EventMobileTicketBarProps {
  event: MockEvent;
  purchasable?: boolean;
}

export function EventMobileTicketBar({
  event,
  purchasable = true
}: EventMobileTicketBarProps) {
  const t = useTranslations();
  const pathname = usePathname();
  const hideBottomNav = shouldHideBottomNav(pathname);
  const ticketUrl = getEventTicketUrl(event);
  const theme = getEventPlatformTheme(event);
  const cta = getEventTicketCta(event, purchasable);

  return (
    <div
      className={cn(
        // Yalnızca telefon (md altı). Tablet’te EventTabletTicketBar; masaüstünde yan kart.
        'fixed inset-x-0 z-40 border-t bg-background/95 px-4 py-3 backdrop-blur-md md:hidden',
        hideBottomNav
          ? 'bottom-0 pb-[calc(0.75rem+env(safe-area-inset-bottom))]'
          : cn(mobileBottomNavOffsetClass)
      )}
    >
      <div className="mx-auto flex max-w-lg items-center gap-4">
        <div className="min-w-0 flex-1">
          {cta.priceLabel ? (
            <>
              <p className="text-xs font-medium text-muted-foreground">{cta.priceCaption}</p>
              <p
                className={cn(
                  'truncate text-lg font-bold',
                  cta.kind === 'disabled' && 'text-muted-foreground line-through'
                )}
              >
                {cta.priceLabel}
              </p>
            </>
          ) : (
            <p className="line-clamp-2 text-sm font-semibold">{event.title}</p>
          )}
        </div>
        {cta.kind !== 'disabled' ? (
          <Button
            size="lg"
            className="h-12 shrink-0 gap-2 rounded-xl px-5 text-sm font-bold hover:opacity-95"
            style={{ backgroundColor: theme.accent, color: theme.accentForeground }}
            asChild
          >
            {cta.kind === 'external' ? (
              <a href={ticketUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="size-5" aria-hidden />
                {theme.ctaLabel}
                <span className="sr-only"> (yeni sekmede açılır)</span>
              </a>
            ) : (
              <Link href={ticketUrl}>
                <Ticket className="size-5" aria-hidden />
                {theme.ctaLabel}
              </Link>
            )}
          </Button>
        ) : (
          <span
            role="status"
            className="inline-flex h-12 shrink-0 items-center rounded-xl border border-border bg-muted px-5 text-sm font-bold text-muted-foreground"
          >
            {cta.disabledLabel}
          </span>
        )}
      </div>
    </div>
  );
}
