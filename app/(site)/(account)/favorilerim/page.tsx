import Link from 'next/link';
import { redirect } from 'next/navigation';
import { MyFavoritesPageClient } from '@/components/account/my-favorites-page-client';
import { getFavoriteEventsByFirebaseUid } from '@/lib/services/favorites';
import { verifySessionCookie } from '@/lib/auth/session';
import { createPageMetadata } from '@/lib/seo/metadata';

export const dynamic = 'force-dynamic';

export const metadata = createPageMetadata({
  noIndex: true,
  title: 'Favorilerim',
  path: '/favorilerim'
});

export default async function FavoritesPage() {
  const session = await verifySessionCookie();
  if (!session) redirect('/giris?redirect=/favorilerim');

  const events = await getFavoriteEventsByFirebaseUid(session.uid);

  return (
    <div className="max-w-6xl space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Favorilerim</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Favori etkinlikleriniz. Organizatör ve mekânlar{' '}
          <Link href="/takip-ettiklerim" className="font-semibold text-[var(--bf-text-link)] hover:underline">
            Takip Ettiklerim
          </Link>{' '}
          sayfasında.
        </p>
      </header>
      <MyFavoritesPageClient key={session.uid} events={events} />
    </div>
  );
}
