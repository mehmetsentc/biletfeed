import { notFound } from 'next/navigation';
import Link from 'next/link';
import { FeedArticleView } from '@/components/feed/feed-article-view';
import { FeedBackButton } from '@/components/feed/feed-back-button';
import { FeedShareButton } from '@/components/feed/feed-share-button';
import { JsonLd } from '@/lib/seo/json-ld';
import { buildBreadcrumbSchema, buildFeedNewsArticleSchema, buildFeedVideoObjectSchema } from '@/lib/seo/schemas';
import { toSafeEmbed } from '@/lib/feed/embed';
import { FEED_POST_TYPE_LABELS } from '@/lib/feed/constants';
import { createFeedArticleMetadata } from '@/lib/seo/feed-metadata';
import { getFeedPostBySlug } from '@/lib/services/feed';
import { getEventsForFeedPost } from '@/lib/services/events';
import { EventCard } from '@/components/events/event-card';
import { FeedViewTracker } from '@/components/feed/feed-view-tracker';
import { siteConfig } from '@/lib/config/site';

type Props = { params: Promise<{ slug: string }> };

export const revalidate = 300;

export async function generateMetadata({ params }: Props) {
  const { slug } = await params;
  const post = await getFeedPostBySlug(slug);
  if (!post) return { title: 'Hikâye bulunamadı' };
  return createFeedArticleMetadata(post);
}

export default async function FeedArticlePage({ params }: Props) {
  const { slug } = await params;
  const post = await getFeedPostBySlug(slug);
  if (!post) notFound();

  const relatedEvents = await getEventsForFeedPost({
    eventId: post.eventId,
    artistIds: post.artists.map((a) => a.id)
  }).catch(() => []);

  const breadcrumbs = buildBreadcrumbSchema([
    { name: 'Ana Sayfa', url: siteConfig.url },
    { name: 'Feed', url: `${siteConfig.url}/feed` },
    { name: post.title, url: `${siteConfig.url}/feed/${post.slug}` }
  ]);

  const articleSchema = buildFeedNewsArticleSchema({
    ...post,
    articleSection: post.categoryName ?? FEED_POST_TYPE_LABELS[post.contentType] ?? null
  });
  const pageUrl = `${siteConfig.url}/feed/${post.slug}`;
  const videoSchemas = post.media
    .filter((m) => m.type !== 'image')
    .map((m) => ({ m, embed: toSafeEmbed(m.url) }))
    .filter((x) => x.embed && x.embed.provider !== 'spotify')
    .slice(0, 3)
    .map(({ m, embed }) =>
      buildFeedVideoObjectSchema({
        name: m.alt?.trim() || post.title,
        description: m.caption?.trim() || post.summary,
        embedUrl: embed!.embedUrl,
        contentUrl: embed!.watchUrl,
        thumbnailUrl: m.thumbnail ?? embed!.thumbnailUrl,
        pageUrl,
        // Video platformunun gerçek yükleme tarihi saklanmıyor; uydurulmaz.
        uploadDate: null
      })
    )
    .filter((v): v is NonNullable<typeof v> => v !== null);

  return (
    <div className="min-h-screen bg-background">
      <JsonLd data={breadcrumbs} />
      <JsonLd data={articleSchema} />
      {videoSchemas.map((v, i) => (
        <JsonLd key={i} data={v} />
      ))}
      <FeedViewTracker postId={post.id} />

      <section className="border-b border-border bg-card/40 py-3">
        <div className="container mx-auto flex max-w-3xl items-center justify-between gap-3 px-4">
          <div className="min-w-0 flex-1">
            <FeedBackButton />
            <nav className="mt-1 truncate text-sm text-muted-foreground">
              <Link href="/feed" className="hover:text-primary">
                Feed
              </Link>
              <span className="mx-2">/</span>
              <span className="text-foreground">{post.title}</span>
            </nav>
          </div>
          <FeedShareButton title={post.title} />
        </div>
      </section>

      <div className="container mx-auto max-w-3xl px-4 py-8">
        <FeedArticleView
          post={post}
          relatedEvents={
            relatedEvents.length > 0 ? (
              <section aria-labelledby="ilgili-etkinlikler" className="mt-14">
                <h2 id="ilgili-etkinlikler" className="text-xl font-bold text-foreground">
                  İlgili etkinlikler
                </h2>
                <div className="mt-6 grid gap-4 sm:grid-cols-2">
                  {relatedEvents.map((event) => (
                    <EventCard key={event.id} event={event} />
                  ))}
                </div>
              </section>
            ) : null
          }
        />
      </div>
    </div>
  );
}
