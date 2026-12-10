import { notFound, redirect } from 'next/navigation';
import { PurchaseEventBar } from '@/components/tickets/purchase/purchase-event-bar';
import { QuantityStep } from '@/components/tickets/purchase/quantity-step';
import { getTicketPurchaseContext } from '@/lib/tickets/purchase-context';
import { isPaidSalesPausedFor } from '@/lib/payments/sales-lock';
import { PaidSalesPausedNotice } from '@/components/tickets/purchase/paid-sales-paused-notice';
import {
  findTicketType,
  ticketTypeAvailable
} from '@/lib/tickets/purchase-types';
import { createPageMetadata } from '@/lib/seo/metadata';

interface Props {
  params: Promise<{ slug: string; ticketTypeId: string }>;
}

export async function generateMetadata({ params }: Props) {
  const { slug } = await params;
  const ctx = await getTicketPurchaseContext(slug);
  return createPageMetadata({
    title: ctx ? `Adet Seç — ${ctx.event.title}` : 'Adet Seç',
    path: `/etkinlik/${slug}/bilet`,
    noIndex: true
  });
}

export default async function TicketQuantityPage({ params }: Props) {
  const { slug, ticketTypeId } = await params;
  const ctx = await getTicketPurchaseContext(slug);
  if (!ctx) notFound();

  if (ctx.external && ctx.event.externalUrl) {
    redirect(ctx.event.externalUrl);
  }

  // Ücretli satış kilidi: ödeme formu yerine açıklama (etkinlik durumu değişmez).
  if (isPaidSalesPausedFor(ctx.ticketTypes)) {
    return (
      <div className="bg-background pb-10">
        <PurchaseEventBar event={ctx.event} backHref={`/etkinlik/${slug}`} />
        <div className="container mx-auto max-w-3xl px-4 py-8">
          <PaidSalesPausedNotice eventSlug={slug} />
        </div>
      </div>
    );
  }

  const ticketType = findTicketType(ctx.ticketTypes, ticketTypeId);
  if (!ticketType) notFound();

  if (!ticketTypeAvailable(ticketType)) {
    redirect(`/etkinlik/${slug}/bilet`);
  }

  const backHref =
    ctx.ticketTypes.length > 1
      ? `/etkinlik/${slug}/bilet`
      : `/etkinlik/${slug}`;

  return (
    <div className="bg-background pb-10">
      <PurchaseEventBar event={ctx.event} backHref={backHref} />
      <div className="container mx-auto max-w-lg px-4 py-6 md:py-8">
        <QuantityStep
          eventSlug={slug}
          ticketType={ticketType}
          event={{
            id: ctx.event.id,
            slug: ctx.event.slug,
            title: ctx.event.title,
            startDate: ctx.event.startDate,
            coverImage: ctx.event.coverImage
          }}
        />
      </div>
    </div>
  );
}
