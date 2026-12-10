import Link from 'next/link';
import { BadgeCheck, Calendar, Users } from 'lucide-react';
import { PageHero } from '@/components/layout/page-hero';
import { AppIcon } from '@/components/ui/app-icon';
import { OrganizerCover } from '@/components/organizers/organizer-cover';
import { getAllOrganizers } from '@/lib/services/organizers';
import { createPageMetadata } from '@/lib/seo/metadata';

export const metadata = createPageMetadata({
  title: 'Organizatörler',
  description:
    "BiletFeed'deki etkinlik organizatörlerini keşfedin. Konser, festival ve tiyatro düzenleyen organizatörleri takip ederek etkinliklerinden haberdar olun.",
  path: '/organizatorler',
  keywords: ['etkinlik organizatör', 'konser organizatör', 'festival organizatör', 'bilet feed organizatör']
});

export default async function OrganizersPage() {
  const mockOrganizers = await getAllOrganizers();
  return (
    <>
      <PageHero title="Organizatörler" subtitle="Güvenilir etkinlik organizatörleri" />
      <div className="container mx-auto grid gap-6 px-4 py-12 sm:grid-cols-2">
        {mockOrganizers.map((org) => (
          <Link
            key={org.slug}
            href={`/organizator/${org.slug}`}
            prefetch
            className="group overflow-hidden rounded-2xl border bg-card transition-all hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-xl hover:shadow-primary/5"
          >
            <OrganizerCover coverImage={org.coverImage} logo={org.logo} className="h-32" />
            <div className="p-5">
              <div className="flex items-center gap-3">
                <AppIcon icon={Users} size="md" variant="primary" />
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-lg font-bold">{org.name}</h2>
                    {org.verified && (
                      <BadgeCheck
                        className="size-5 text-primary"
                        strokeWidth={1.75}
                      />
                    )}
                  </div>
                  <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                    {org.description}
                  </p>
                </div>
              </div>
              <div className="mt-4 flex gap-4 text-sm text-muted-foreground">
                <span className="flex items-center gap-2">
                  <Calendar className="size-4 text-primary/80" strokeWidth={1.75} />
                  {org.eventCount} etkinlik
                </span>
                <span className="flex items-center gap-2">
                  <Users className="size-4 text-primary/80" strokeWidth={1.75} />
                  {org.followerCount.toLocaleString('tr-TR')} takipçi
                </span>
              </div>
            </div>
          </Link>
        ))}
      </div>
    </>
  );
}
