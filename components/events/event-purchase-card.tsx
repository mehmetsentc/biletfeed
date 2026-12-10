'use client';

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
import { getEventTicketCta } from '@/lib/events/event-ticket-cta';
import { cn } from '@/lib/utils';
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
  const cta = getEventTicketCta(event, purchasable);
  const ticketUrl = getEventTicketUrl(event);
  const accent = external ? theme.accent : brandTheme.orange;
  const ctaLabel = external ? theme.ctaLabel : t.events.buyTicket;

  // Fiyatı bilinmeyen ücretli etkinlikte yanıltıcı "Ücretsiz" yerine fiyat bloğu gizlenir.
  const priceHint = event.isFree ? t.events.freeEntry : t.chrome.fromPrice;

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
        {cta.priceLabel ? (
          <div className={variant === 'embedded' ? 'px-1 py-1' : 'px-5 pt-5'}>
            <div className="rounded-xl border border-primary/25 bg-primary/10 px-4 py-3.5">
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--bf-accent-ink)]">
                {cta.priceCaption}
              </p>
              <p
                className={cn(
                  'mt-1 text-3xl font-extrabold tracking-tight text-foreground',
                  cta.kind === 'disabled' && 'text-muted-foreground line-through'
                )}
              >
                {cta.priceLabel}
              </p>
              {cta.kind !== 'disabled' && (
                <p className="mt-0.5 text-sm text-muted-foreground">{priceHint}</p>
              )}
            </div>
          </div>
        ) : null}

        <div className={variant === 'embedded' ? 'space-y-4 px-1' : 'space-y-4 p-5'}>
          {cta.kind !== 'disabled' ? (
            <Button
              size="lg"
              className="h-14 w-full gap-2 rounded-xl text-base font-bold hover:opacity-95"
              style={{ backgroundColor: theme.accent, color: theme.accentForeground }}
              asChild
            >
              {cta.kind === 'external' ? (
                <a href={ticketUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="size-5" aria-hidden />
                  {ctaLabel}
                  <span className="sr-only"> (yeni sekmede açılır)</span>
                </a>
              ) : (
                <Link href={ticketUrl}>
                  <Ticket className="size-5" />
                  {ctaLabel}
                </Link>
              )}
            </Button>
          ) : (
            <p
              role="status"
              className="flex h-14 w-full items-center justify-center rounded-xl border border-border bg-muted text-base font-bold text-muted-foreground"
            >
              {cta.disabledLabel}
            </p>
          )}

          <ul className="space-y-2 text-sm text-muted-foreground">
            {external ? (
              <li className="flex items-start gap-2">
                <ExternalLink className="mt-0.5 size-4 shrink-0" />
                Ödeme ve bilet teslimi {theme.label} üzerinden tamamlanır.
              </li>
            ) : (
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
