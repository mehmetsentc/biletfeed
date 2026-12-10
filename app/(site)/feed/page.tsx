import { FeedGridClient } from '@/components/feed/feed-grid-client';
import { FeedCategoryChips } from '@/components/feed/feed-category-chips';
import { FeedCategorySideMenu } from '@/components/feed/feed-category-side-menu';
import { createFeedListMetadata } from '@/lib/seo/feed-metadata';
import type { Metadata } from 'next';
import Link from 'next/link';
import { FeedStoryRow } from '@/components/feed/feed-story-row';
import { buildFeedHomeSections } from '@/lib/feed/sections';
import {
  ensureFeedCategories,
  listPublishedFeedPosts,
  getTrendingFeedPosts,
  listFeedCategoriesWithPosts,
  listFeedRailPool,
  listFeedVideoPosts
} from '@/lib/services/feed';
import { verifySessionCookie } from '@/lib/auth/session';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { getSelectedCityNameOrNull } from '@/lib/location/city-preference.server';

const CURSOR_RE = /^[0-9a-f-]{36}$/i;

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { devam } = await searchParams;
  const base = createFeedListMetadata();
  // Devam sayfaları (JS'siz sayfalama) dizine girmez; kanonik /feed kalır.
  return devam ? { ...base, robots: { index: false, follow: true } } : base;
}

export const revalidate = 0;

async function resolveCurrentUserId(): Promise<string | undefined> {
  try {
    const session = await verifySessionCookie();
    if (!session) return undefined;
    await ensureDbConnection();
    const user = await prisma.user.findFirst({
      where: { firebaseUid: session.uid, deletedAt: null },
      select: { id: true }
    });
    return user?.id ?? undefined;
  } catch {
    return undefined;
  }
}

interface Props {
  searchParams: Promise<{ kategori?: string; devam?: string }>;
}

export default async function FeedPage({ searchParams }: Props) {
  const { kategori, devam } = await searchParams;
  const categorySlug = kategori || undefined;
  const cursor = devam && CURSOR_RE.test(devam) ? devam : undefined;

  await ensureFeedCategories();
  const categories = await listFeedCategoriesWithPosts();
  const activeCategory = categories.find((c) => c.slug === categorySlug);
  const pageTitle = activeCategory ? (activeCategory.shortName ?? activeCategory.name) : 'Gündem';
  const pageSubtitle = activeCategory
    ? `${activeCategory.name} — konser, festival ve sahne haberleri`
    : 'Konser, festival, party ve sanatçı haberleri — taranabilir, güncel akış';

  const header = (
    <section className="border-b border-border bg-gradient-to-b from-card/80 to-background pb-5 pt-5 md:pb-7 md:pt-8">
      <div className="container mx-auto px-4">
        <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-accent-ink">BiletFeed</p>
        <h1 className="mt-2 text-[1.75rem] font-extrabold tracking-tight text-foreground sm:text-3xl md:text-4xl">
          {pageTitle}
        </h1>
        <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-muted-foreground md:text-base">{pageSubtitle}</p>
      </div>
    </section>
  );

  const layout = (main: React.ReactNode) => (
    <div className="bg-background">
      {header}
      <div className="container mx-auto px-4 py-5 md:py-8">
        <FeedCategoryChips categories={categories} activeSlug={categorySlug} />
        <div className="md:grid md:grid-cols-[200px_minmax(0,1fr)] md:items-start md:gap-7 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-9">
          <aside className="hidden md:block">
            <FeedCategorySideMenu categories={categories} activeSlug={categorySlug} />
          </aside>
          <div className="min-w-0">{main}</div>
        </div>
      </div>
    </div>
  );

  // JS'siz sayfalama: "Daha fazla haber" bağlantısının sunucu karşılığı.
  if (cursor) {
    const { posts, nextCursor } = await listPublishedFeedPosts({ limit: 12, categorySlug, cursor });
    const base = categorySlug ? `/feed?kategori=${encodeURIComponent(categorySlug)}` : '/feed';
    return layout(
      <section aria-labelledby="feed-devam">
        <h2 id="feed-devam" className="mb-1 border-b border-border pb-3 text-lg font-extrabold tracking-tight">
          Daha eski haberler
        </h2>
        {posts.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">Bu sayfada haber yok.</p>
        ) : (
          posts.map((post) => <FeedStoryRow key={post.id} post={post} />)
        )}
        <nav aria-label="Sayfalama" className="flex flex-wrap items-center justify-center gap-3 py-6">
          <Link href={base} className="inline-flex min-h-11 items-center rounded-full border border-border px-5 text-sm font-semibold">
            Başa dön
          </Link>
          {nextCursor ? (
            <Link
              href={`${base}${base.includes('?') ? '&' : '?'}devam=${nextCursor}`}
              className="inline-flex min-h-11 items-center rounded-full border border-border px-5 text-sm font-semibold"
            >
              Daha eski haberler
            </Link>
          ) : null}
        </nav>
      </section>
    );
  }

  const userId = await resolveCurrentUserId();
  const preferredCityName = await getSelectedCityNameOrNull();
  const home = !categorySlug;
  const [{ posts, nextCursor }, trending, railPool, videoPool, featuredPool] = await Promise.all([
    listPublishedFeedPosts({ limit: 12, userId, categorySlug, preferredCityName }),
    home ? getTrendingFeedPosts(8, preferredCityName) : Promise.resolve([]),
    home ? listFeedRailPool(60) : Promise.resolve([]),
    home ? listFeedVideoPosts(8) : Promise.resolve([]),
    home ? listPublishedFeedPosts({ limit: 6, featured: true }).then((r) => r.posts) : Promise.resolve([])
  ]);

  const sections = buildFeedHomeSections({
    firstPage: posts,
    trending,
    categoryPool: railPool,
    // Yalnız gerçek ve yayında haberi olan kategoriler (sıra: yönetim paneli sırası)
    categories: home ? categories.map((c) => ({ slug: c.slug, label: c.shortName ?? c.name })) : [],
    videoPool,
    featuredPool
  });

  return layout(<FeedGridClient sections={sections} initialCursor={nextCursor} categorySlug={categorySlug} />);
}
