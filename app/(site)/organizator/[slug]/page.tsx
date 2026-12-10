import { notFound } from 'next/navigation';
import { BadgeCheck, CalendarDays, ExternalLink, History, Users } from 'lucide-react';
import { OrganizerProfileEventCard } from '@/components/events/organizer-profile-event-card';
import { OrganizerProfileActions } from '@/components/organizers/organizer-profile-actions';
import { SafeImage } from '@/components/shared/safe-image';
import { getOrganizerBySlug } from '@/lib/services/organizers';
import {
  getEventsByOrganizerForProfile,
  getPastEventsByOrganizerForProfile
} from '@/lib/services/events';
import { toPublicSocialLinks } from '@/lib/organizer/public-profile';
import { EmptyState } from '@/components/ui/empty-state';
import { verifySessionCookie } from '@/lib/auth/session';
import { getFollowedOrganizerIds } from '@/lib/services/follows';
import { JsonLd } from '@/lib/seo/json-ld';
import { createPageMetadata } from '@/lib/seo/metadata';
import { buildOrganizerSchema } from '@/lib/seo/schemas';
import { siteConfig } from '@/lib/config/site';

interface Props {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: Props) {
  const { slug } = await params;
  const org = await getOrganizerBySlug(slug);
  const name = org?.name || 'Organizatör';
  return createPageMetadata({
    title: name,
    description: org?.description
      ? org.description.slice(0, 155)
      : `${name} tarafından düzenlenen etkinlikleri keşfedin. BiletFeed üzerinden bilet alın ve ${name} etkinliklerini takip edin.`,
    path: `/organizator/${slug}`,
    keywords: [name, `${name} etkinlik`, `${name} bilet`, 'etkinlik organizatör']
  });
}

export default async function OrganizerPage({ params }: Props) {
  const { slug } = await params;
  const organizer = await getOrganizerBySlug(slug);
  if (!organizer) notFound();

  const session = await verifySessionCookie();
  const [{ events, isOwner }, pastEvents, followedIds] = await Promise.all([
    getEventsByOrganizerForProfile(slug, session?.uid),
    getPastEventsByOrganizerForProfile(slug),
    session ? getFollowedOrganizerIds(session.uid) : Promise.resolve(new Set<string>())
  ]);
  const isFollowing = followedIds.has(organizer.id);
  const shareUrl = `${siteConfig.url}/organizator/${organizer.slug}`;
  const socialLinks = toPublicSocialLinks(organizer.socialLinks);
  // Sahip için liste taslak/onay bekleyen + geçmişi de içerir; herkese açık
  // görünümde yalnız başlamamış yayınlanmış etkinlikler.
  const now = Date.now();
  const upcoming = isOwner
    ? events.filter((e) => e.status !== 'published' || new Date(e.startDate).getTime() >= now)
    : events;
  const initials = organizer.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toLocaleUpperCase('tr-TR'))
    .join('');

  return (
    <>
      <JsonLd data={buildOrganizerSchema(organizer)} />
      <div className="relative h-44 overflow-hidden bg-[var(--bf-muted-surface)] md:h-64">
        <SafeImage
          src={organizer.coverImage}
          alt=""
          fill
          className="object-cover"
          priority
          sizes="100vw"
          fallback={<div className="size-full bg-[var(--bf-muted-surface)]" aria-hidden />}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-background via-background/30 to-transparent" />
      </div>

      <div className="container mx-auto px-4 pb-16">
        <header className="relative -mt-14 flex flex-col gap-5 md:-mt-16 md:flex-row md:items-end md:justify-between">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
            <div className="relative size-24 shrink-0 overflow-hidden rounded-[var(--radius-card)] border-4 border-background bg-card shadow-sm md:size-28">
              {organizer.logo ? (
                <SafeImage
                  src={organizer.logo}
                  alt={`${organizer.name} logosu`}
                  fill
                  className="object-cover"
                  sizes="112px"
                  fallback={
                    <span className="flex size-full items-center justify-center text-2xl font-bold text-muted-foreground">
                      {initials}
                    </span>
                  }
                />
              ) : (
                <span
                  className="flex size-full items-center justify-center text-2xl font-bold text-muted-foreground"
                  aria-hidden
                >
                  {initials}
                </span>
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-bold tracking-tight md:text-3xl">{organizer.name}</h1>
                {organizer.verified ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bf-info-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--bf-info-text)]">
                    <BadgeCheck className="size-4" aria-hidden />
                    Doğrulanmış organizatör
                  </span>
                ) : null}
              </div>
              <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <Users className="size-4" aria-hidden />
                  {organizer.followerCount.toLocaleString('tr-TR')} takipçi
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CalendarDays className="size-4" aria-hidden />
                  {upcoming.length} yaklaşan etkinlik
                </span>
              </p>
            </div>
          </div>
          <OrganizerProfileActions
            organizerId={organizer.id}
            organizerName={organizer.name}
            shareUrl={shareUrl}
            initialFollowing={isFollowing}
          />
        </header>

        {(organizer.description?.trim() || socialLinks.length > 0) && (
          <section aria-labelledby="org-about" className="mt-8 max-w-3xl">
            <h2 id="org-about" className="text-lg font-semibold">
              Hakkında
            </h2>
            {organizer.description?.trim() ? (
              <p className="mt-2 whitespace-pre-line leading-relaxed text-muted-foreground">
                {organizer.description}
              </p>
            ) : null}
            {socialLinks.length > 0 && (
              <ul className="mt-4 flex flex-wrap gap-2">
                {socialLinks.map((link) => (
                  <li key={link.kind}>
                    <a
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border px-4 text-sm font-medium outline-none hover:bg-[var(--bf-muted-surface)] focus-visible:shadow-[var(--shadow-focus)]"
                    >
                      {link.label}
                      <ExternalLink className="size-3.5" aria-hidden />
                      <span className="sr-only">(yeni sekmede açılır)</span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section aria-labelledby="org-upcoming" className="mt-10">
          <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="org-upcoming" className="text-xl font-bold">
              Yaklaşan etkinlikler
            </h2>
            {isOwner && (
              <p className="text-sm text-muted-foreground">
                Taslak ve onay bekleyen etkinlikler yalnız size görünür.
              </p>
            )}
          </div>
          {upcoming.length === 0 ? (
            <EmptyState
              icon={CalendarDays}
              title="Yaklaşan etkinlik yok"
              description={`${organizer.name} için şu anda satışta veya planlanmış bir etkinlik bulunmuyor. Takip ederek yeni etkinliklerden haberdar olabilirsiniz.`}
            />
          ) : (
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {upcoming.map((event) => (
                <OrganizerProfileEventCard key={event.id} event={event} isOwner={isOwner} />
              ))}
            </div>
          )}
        </section>

        {pastEvents.length > 0 && (
          <section aria-labelledby="org-past" className="mt-14">
            <h2 id="org-past" className="mb-5 flex items-center gap-2 text-xl font-bold">
              <History className="size-5 text-muted-foreground" aria-hidden />
              Geçmiş etkinlikler
            </h2>
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {pastEvents.map((event) => (
                <OrganizerProfileEventCard key={event.id} event={event} isOwner={false} />
              ))}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
