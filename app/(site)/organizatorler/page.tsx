import Link from 'next/link';
import { AlertTriangle, BadgeCheck, Calendar, CalendarClock, Users } from 'lucide-react';
import { PageHero } from '@/components/layout/page-hero';
import { EmptyState } from '@/components/ui/empty-state';
import { OrganizerCover } from '@/components/organizers/organizer-cover';
import { getPublicOrganizerDirectory } from '@/lib/services/organizers';
import { createPageMetadata } from '@/lib/seo/metadata';
import { panelHref } from '@/lib/config/domain';

export const metadata = createPageMetadata({
  title: 'Organizatörler',
  description:
    "BiletFeed'deki etkinlik organizatörlerini keşfedin. Konser, festival ve tiyatro düzenleyen organizatörleri takip ederek etkinliklerinden haberdar olun.",
  path: '/organizatorler',
  keywords: ['etkinlik organizatör', 'konser organizatör', 'festival organizatör', 'bilet feed organizatör']
});

// Gerçek veriye bağlı: her istekte değil, kısa aralıklarla yenilenir.
export const revalidate = 300;

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toLocaleUpperCase('tr-TR'))
    .join('');
}

export default async function OrganizersPage() {
  const directory = await getPublicOrganizerDirectory();

  return (
    <>
      <PageHero title="Organizatörler" subtitle="BiletFeed'de etkinlik düzenleyen organizatörler" />
      <div className="container mx-auto px-4 py-12">
        {!directory.ok ? (
          <div
            role="alert"
            className="mx-auto flex max-w-xl items-start gap-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-5 text-sm"
          >
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-destructive" strokeWidth={1.75} />
            <div>
              <p className="font-semibold">Organizatörler şu anda yüklenemedi.</p>
              <p className="mt-1 text-muted-foreground">Lütfen biraz sonra tekrar deneyin.</p>
            </div>
          </div>
        ) : directory.organizers.length === 0 ? (
          <EmptyState
            icon={Users}
            title="Henüz listelenen organizatör yok"
            description="Onaylanan organizatörler burada görünecek. Bu arada yaklaşan etkinliklere göz atabilirsiniz."
            action={{ label: 'Etkinlikleri keşfet', href: '/etkinlikler' }}
            secondaryAction={{ label: 'Organizatör girişi', href: panelHref('/giris') }}
          />
        ) : (
          <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3" aria-label="Organizatörler">
            {directory.organizers.map((org) => (
              <li key={org.id}>
                <Link
                  href={`/organizator/${org.slug}`}
                  prefetch={false}
                  className="group block h-full overflow-hidden rounded-2xl border bg-card transition-all hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-xl hover:shadow-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <OrganizerCover coverImage={org.coverImage} logo={org.logo} className="h-32" />
                  <div className="p-5">
                    <div className="flex items-start gap-3">
                      <div className="relative z-10 -mt-12 flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl border-4 border-card bg-muted text-base font-bold">
                        {org.logo ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={org.logo} alt="" className="size-full object-cover" loading="lazy" />
                        ) : (
                          <span aria-hidden>{initials(org.name)}</span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <h2 className="truncate text-lg font-bold">{org.name}</h2>
                          {org.verified && (
                            <BadgeCheck
                              className="size-5 shrink-0 text-primary"
                              strokeWidth={1.75}
                              aria-label="Doğrulanmış organizatör"
                            />
                          )}
                        </div>
                        {org.description ? (
                          <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{org.description}</p>
                        ) : null}
                      </div>
                    </div>
                    <dl className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm text-muted-foreground">
                      <div className="flex items-center gap-1.5">
                        <Calendar className="size-4 text-primary/80" strokeWidth={1.75} aria-hidden />
                        <dt className="sr-only">Etkinlik</dt>
                        <dd>{org.eventCount.toLocaleString('tr-TR')} etkinlik</dd>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <CalendarClock className="size-4 text-primary/80" strokeWidth={1.75} aria-hidden />
                        <dt className="sr-only">Yaklaşan</dt>
                        <dd>{org.upcomingCount.toLocaleString('tr-TR')} yaklaşan</dd>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Users className="size-4 text-primary/80" strokeWidth={1.75} aria-hidden />
                        <dt className="sr-only">Takipçi</dt>
                        <dd>{org.followerCount.toLocaleString('tr-TR')} takipçi</dd>
                      </div>
                    </dl>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
