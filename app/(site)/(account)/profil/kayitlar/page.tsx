import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Bookmark } from 'lucide-react';
import { verifySessionCookie } from '@/lib/auth/session';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { createPageMetadata } from '@/lib/seo/metadata';
import { SettingsPageHeader } from '@/components/account/settings-form';
import { EmptyState } from '@/components/ui/empty-state';
import { FeedStoryRow } from '@/components/feed/feed-story-row';
import { RemoveBookmarkButton } from '@/components/account/remove-bookmark-button';
import { FEED_BOOKMARKS_PAGE_SIZE, listFeedBookmarksForUser } from '@/lib/services/feed';

export const dynamic = 'force-dynamic';

export const metadata = createPageMetadata({
  noIndex: true,
  title: 'Kaydedilen Haberler',
  path: '/profil/kayitlar'
});

const savedLabel = (iso: string) =>
  new Date(iso).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Istanbul' });

export default async function SavedStoriesPage({ searchParams }: { searchParams: Promise<{ sayfa?: string }> }) {
  const session = await verifySessionCookie();
  if (!session) redirect('/giris?redirect=/profil/kayitlar');

  const { sayfa } = await searchParams;
  const page = Math.max(1, Number.parseInt(sayfa ?? '1', 10) || 1);

  const result = await (async () => {
    await ensureDbConnection();
    const user = await prisma.user.findFirst({ where: { firebaseUid: session.uid, deletedAt: null }, select: { id: true } });
    if (!user) return null;
    return listFeedBookmarksForUser(user.id, page);
  })().catch(() => undefined);

  const totalPages = result ? Math.max(1, Math.ceil(result.total / FEED_BOOKMARKS_PAGE_SIZE)) : 1;

  return (
    <div className="space-y-6">
      <SettingsPageHeader
        title="Kaydedilen Haberler"
        description="Feed'de kaydettiğiniz haberler. Yalnız size görünür."
      />

      {result === undefined ? (
        <p role="alert" className="rounded-[var(--radius-card)] border border-border bg-card p-4 text-sm text-[var(--danger-text)]">
          Kayıtlarınız şu an yüklenemedi. Sayfayı yenileyin; sorun sürerse destekle iletişime geçin.
        </p>
      ) : !result || result.total === 0 ? (
        <>
          <EmptyState
            icon={Bookmark}
            title="Henüz kaydettiğiniz haber yok"
            description="Bir haberi daha sonra okumak için haber sayfasındaki Kaydet düğmesini kullanın."
            action={{ label: "Feed'e git", href: '/feed' }}
          />
          {result && result.hiddenCount > 0 ? (
            <p className="text-sm text-muted-foreground">
              {result.hiddenCount} kaydınız artık yayında olmayan haberlere ait olduğu için gösterilmiyor.
            </p>
          ) : null}
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {result.total} kayıtlı haber
            {result.hiddenCount > 0 ? ` · ${result.hiddenCount} kayıt artık yayında olmadığı için gösterilmiyor` : ''}
          </p>
          <ul className="divide-y divide-border">
            {result.posts.map((post) => (
              <li key={post.id} className="py-1">
                <FeedStoryRow post={post} headingLevel="h2" />
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
                  <span className="text-xs text-muted-foreground">Kaydedildi: {savedLabel(post.savedAt)}</span>
                  <RemoveBookmarkButton postId={post.id} title={post.title} />
                </div>
              </li>
            ))}
          </ul>
          {totalPages > 1 ? (
            <nav aria-label="Kayıt sayfaları" className="flex items-center justify-between gap-3 text-sm">
              {page > 1 ? (
                <Link href={`/profil/kayitlar?sayfa=${page - 1}`} className="inline-flex min-h-11 items-center font-semibold hover:underline">
                  ← Önceki
                </Link>
              ) : (
                <span />
              )}
              <span className="text-muted-foreground">
                Sayfa {Math.min(page, totalPages)} / {totalPages}
              </span>
              {page < totalPages ? (
                <Link href={`/profil/kayitlar?sayfa=${page + 1}`} className="inline-flex min-h-11 items-center font-semibold hover:underline">
                  Sonraki →
                </Link>
              ) : (
                <span />
              )}
            </nav>
          ) : null}
        </>
      )}
    </div>
  );
}
