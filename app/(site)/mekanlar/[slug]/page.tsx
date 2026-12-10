import Image from 'next/image';
import { notFound } from 'next/navigation';
import { MapPin, Users } from 'lucide-react';
import { PageHero } from '@/components/layout/page-hero';
import { EventCard } from '@/components/events/event-card';
import { EmptyState } from '@/components/ui/empty-state';
import { EventGallerySection } from '@/components/events/event-gallery-section';
import { getVenueBySlug } from '@/lib/services/venues';
import { getEventsByVenueId } from '@/lib/services/events';
import { verifySessionCookie } from '@/lib/auth/session';
import { getFollowedVenueIds } from '@/lib/services/follows';
import { VenueProfileActions } from '@/components/venues/venue-profile-actions';
import { createPageMetadata } from '@/lib/seo/metadata';
import { siteConfig } from '@/lib/config/site';

interface Props {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: Props) {
  const { slug } = await params;
  const venue = await getVenueBySlug(slug);
  return createPageMetadata({
    title: venue?.name || 'Mekan',
    path: `/mekanlar/${slug}`
  });
}

export default async function VenueDetailPage({ params }: Props) {
  const { slug } = await params;
  const venue = await getVenueBySlug(slug);
  if (!venue) notFound();

  const events = await getEventsByVenueId(venue.id);
  const session = await verifySessionCookie();
  const followedVenueIds = session
    ? await getFollowedVenueIds(session.uid)
    : new Set<string>();
  const isFollowing = followedVenueIds.has(venue.id);
  const shareUrl = `${siteConfig.url}/mekanlar/${venue.slug}`;

  return (
    <>
      <PageHero
        title={venue.name}
        subtitle={venue.description}
        breadcrumbs={[
          { label: 'Mekanlar', href: '/mekanlar' },
          { label: venue.name }
        ]}
      />
      <div className="container mx-auto px-4 py-12">
        <div className="mb-10 grid gap-8 lg:grid-cols-2">
          <div className="relative aspect-video overflow-hidden rounded-2xl">
            <Image src={venue.image} alt={venue.name} fill className="object-cover" />
          </div>
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-muted-foreground">
              <MapPin className="size-5" />
              {venue.address}, {venue.city}
            </div>
            <div className="flex items-center gap-2 text-muted-foreground">
              <Users className="size-5" />
              Kapasite: {venue.capacity.toLocaleString('tr-TR')} · {venue.eventCount} etkinlik
            </div>
            <p className="leading-relaxed text-muted-foreground">{venue.description}</p>
            <VenueProfileActions
              venueId={venue.id}
              venueName={venue.name}
              shareUrl={shareUrl}
              initialFollowing={isFollowing}
            />
          </div>
        </div>
        {venue.gallery.length > 0 && (
          <div className="mb-10">
            <EventGallerySection images={venue.gallery} title="Mekan galerisi" />
          </div>
        )}
        <h2 className="mb-6 text-xl font-bold">Bu Mekandaki Etkinlikler</h2>
        {events.length === 0 ? (
          <EmptyState
            size="compact"
            title="Bu mekânda yaklaşan etkinlik yok"
            description="Mekânı takip edersen yeni etkinlikler eklendiğinde haberdar olursun."
            action={{ label: 'Tüm etkinlikler', href: '/etkinlikler' }}
          />
        ) : (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {events.map((event, index) => (
              <EventCard key={event.id} event={event} priority={index === 0} />
            ))}
          </div>
        )}
      </div>
    </>
  );
}
