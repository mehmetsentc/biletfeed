import { redirect } from 'next/navigation';
import { verifySessionCookie } from '@/lib/auth/session';
import { createPageMetadata } from '@/lib/seo/metadata';
import { getFollowedOrganizersByFirebaseUid, getFollowedVenuesByFirebaseUid } from '@/lib/services/follows';
import { FollowedListClient } from '@/components/account/followed-list-client';

export const dynamic = 'force-dynamic';

export const metadata = createPageMetadata({
  noIndex: true,
  title: 'Takip Ettiklerim',
  path: '/takip-ettiklerim'
});

export default async function FollowingPage() {
  const session = await verifySessionCookie();
  if (!session) redirect('/giris?redirect=/takip-ettiklerim');

  const [organizers, venues] = await Promise.all([
    getFollowedOrganizersByFirebaseUid(session.uid),
    getFollowedVenuesByFirebaseUid(session.uid)
  ]);

  return (
    <div className="max-w-3xl space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Takip Ettiklerim</h1>
        <p className="mt-1 text-sm text-muted-foreground">Takip ettiğiniz organizatörler ve mekânlar.</p>
      </header>
      <FollowedListClient
        key={session.uid}
        organizers={organizers.map((o) => ({ id: o.id, slug: o.slug, name: o.name, logo: o.logo, verified: o.verified, eventCount: o.eventCount }))}
        venues={venues.map((v) => ({ id: v.id, slug: v.slug, name: v.name, city: v.city, image: v.image }))}
      />
    </div>
  );
}
