import Image from 'next/image';
import Link from 'next/link';
import { PlayCircle } from 'lucide-react';
import { listFeedPostsForArtist, listFeedPostsForEvent } from '@/lib/services/feed-entities';

/**
 * Sanatçı / etkinlik sayfasında ilgili haberler (GÖREV 07).
 * Yalnızca yayındaki ve kesin bağlanmış haberler; yoksa bölüm hiç gösterilmez.
 * Sahte görüntülenme/beğeni sayısı gösterilmez.
 */
export async function RelatedFeedPosts({
  artistId,
  eventId,
  title = 'İlgili Haberler'
}: {
  artistId?: string;
  eventId?: string;
  title?: string;
}) {
  const posts = artistId
    ? await listFeedPostsForArtist(artistId)
    : eventId
      ? await listFeedPostsForEvent(eventId)
      : [];
  if (posts.length === 0) return null;

  return (
    <section className="rounded-2xl border border-border bg-card p-5 md:p-6" data-testid="related-feed-posts">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-bold">{title}</h2>
        <Link href="/feed" className="text-sm font-medium text-[var(--bf-accent-ink)] hover:underline">
          Tüm haberler
        </Link>
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {posts.map((p) => (
          <Link key={p.id} href={`/feed/${p.slug}`} className="group flex gap-3 rounded-xl p-2 transition-colors hover:bg-muted/50">
            <div className="relative aspect-square w-20 shrink-0 overflow-hidden rounded-lg bg-muted">
              <Image src={p.coverImage} alt="" fill className="object-cover" sizes="80px" />
              {p.hasVideo && (
                <PlayCircle className="absolute bottom-1 right-1 size-5 text-white drop-shadow" aria-label="Video içerir" />
              )}
            </div>
            <div className="min-w-0 space-y-1">
              <p className="line-clamp-2 text-sm font-medium leading-snug group-hover:underline">{p.title}</p>
              {p.publishedAt && (
                <p className="text-xs text-muted-foreground">
                  {p.publishedAt.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })}
                </p>
              )}
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
