'use client';

import { resolveEventCta } from '@/lib/events/cta';
import { isPriceUnknown, PRICE_UNKNOWN_LABEL } from '@/lib/data/mock-events';
import { isEventEnded } from '@/lib/events/event-ended';
import Link from 'next/link';
import { ExternalLink, ShieldCheck, Ticket } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/components/providers';
import { brandTheme } from '@/lib/config/brand-theme';
import {
  getEventTicketUrl,
  isExternalListing
} from '@/lib/events/ticket-url';
import { getEventPlatformTheme } from '@/lib/events/platform-theme';
import type { MockEvent } from '@/lib/data/mock-events';

interface EventPurchaseCardProps {
  event: MockEvent;
  purchasable?: boolean;
  className?: string;
  variant?: 'standalone' | 'embedded';
}

export function EventPurchaseCard({
  event,
  purchasable = true,
  className,
  variant = 'standalone'
}: EventPurchaseCardProps) {
  const t = useTranslations();
  const theme = getEventPlatformTheme(event);
  const external = isExternalListing(event);
  const ended = isEventEnded(event);
  const ticketUrl = getEventTicketUrl(event);
  const accent = external ? theme.accent : brandTheme.orange;
  const cta = resolveEventCta(event);
  const ctaLabel = external || cta.kind !== 'buy' || cta.external ? cta.label : t.events.buyTicket;

  const priceText =
    isPriceUnknown(event)
      ? PRICE_UNKNOWN_LABEL
      : event.isFree || event.price === 0
      ? t.events.free
      : `${event.price.toLocaleString('tr-TR')} ₺`;

  const priceHint =
    event.isFree || event.price === 0 ? t.events.freeEntry : t.chrome.fromPrice;

  return (
    <aside
      className={className}
      style={{ '--event-accent': accent } as React.CSSProperties}
    >
      <div
        className={
          variant === 'embedded'
            ? 'space-y-4'
            : 'overflow-hidden rounded-2xl border border-border bg-card shadow-sm'
        }
      >
        <div className={variant === 'embedded' ? 'px-1 py-1' : 'px-5 pt-5'}>
          <div className="rounded-xl border border-primary/25 bg-primary/10 px-4 py-3.5">
            <p className="text-xs font-semibold uppercase tracking-wide text-[var(--bf-accent-ink)]">
              {t.events.startingPrice}
            </p>
            <p className="mt-1 text-3xl font-extrabold tracking-tight text-foreground">
              {priceText}
            </p>
            {!event.isFree && event.price > 0 && (
              <p className="mt-0.5 text-sm text-muted-foreground">{priceHint}</p>
            )}
          </div>
        </div>

        <div className={variant === 'embedded' ? 'space-y-4 px-1' : 'space-y-4 p-5'}>
          {purchasable && !ended && cta.href ? (
            <Button
              size="lg"
              className="h-14 w-full gap-2 rounded-xl text-base font-bold hover:opacity-95"
              style={{ backgroundColor: theme.accent, color: theme.accentForeground }}
              asChild
            >
              {external || cta.external ? (
                <a href={ticketUrl} target="_blank" rel="noopener noreferrer nofollow">
                  <ExternalLink className="size-5" />
                  {ctaLabel}
                </a>
              ) : (
                <Link href={ticketUrl}>
                  <Ticket className="size-5" />
                  {ctaLabel}
                </Link>
              )}
            </Button>
          ) : (
            <Button
              size="lg"
              disabled
              className="h-14 w-full rounded-xl text-base font-bold"
            >
              {ended ? 'Etkinlik sona erdi' : !cta.href ? cta.label : 'Bilet satışı henüz açık değil'}
            </Button>
          )}
          {!ended && cta.notice && (external || cta.external || !cta.href) && (
            <p className="text-xs text-muted-foreground" data-testid="event-cta-notice">{cta.notice}</p>
          )}

          <ul className="space-y-2 text-sm text-muted-foreground">
            {external ? (
              <li className="flex items-start gap-2">
                <ExternalLink className="mt-0.5 size-4 shrink-0" />
                {cta.kind === 'buy' || cta.kind === 'reservation'
                    ? `İşlem ${theme.label} üzerinden tamamlanır; BiletFeed ödeme almaz.`
                    : `Bilgiler ${theme.label} kaynağından derlenmiştir.`}
              </li>
            ) : !cta.href?.startsWith('/') ? null : (
              <>
                <li className="flex items-start gap-2">
                  <ShieldCheck className="mt-0.5 size-4 shrink-0 text-[var(--bf-accent-ink)]" />
                  Güvenli ödeme ve anında e-bilet
                </li>
                <li className="flex items-start gap-2">
                  <Ticket className="mt-0.5 size-4 shrink-0 text-[var(--bf-accent-ink)]" />
                  QR kod ile hızlı giriş
                </li>
              </>
            )}
          </ul>
        </div>
      </div>
    </aside>
  );
}
