import { FeedCoverImage } from '@/components/feed/feed-cover-image';
import { FeedCardMeta } from '@/components/feed/feed-card-meta';
import Link from 'next/link';
import { Play } from 'lucide-react';
import { feedBadgeClass, feedStoryShortLabel, isMissingFeedCoverImage } from '@/lib/feed/constants';
import type { FeedPostCard } from '@/lib/feed/types';
import { cn } from '@/lib/utils';

/**
 * Standart kart: görsel üstte, metin altta (overlay yok).
 * `variant="video"`: video içerikli haber (oynatıcı detayda, tıklayınca yüklenir).
 * `variant="compact"`: raflarda dar kart (özet yok).
 */
export function FeedFeatureTile({
  post,
  variant = 'standard'
}: {
  post: FeedPostCard;
  variant?: 'standard' | 'video' | 'compact';
}) {
  const label = feedStoryShortLabel(post.categorySlug, post.categoryName, post.contentType);
  const summary = variant === 'compact' ? '' : post.summary?.trim();
  const showVideo = post.hasVideo || variant === 'video';
  const hasCover = !isMissingFeedCoverImage(post.coverImage);

  return (
    <Link
      href={`/feed/${post.slug}`}
      className="group flex flex-col overflow-hidden rounded-2xl border border-border bg-card transition hover:border-primary/35"
    >
      {hasCover ? (
        <div className="relative aspect-[16/10] overflow-hidden">
          <FeedCoverImage
            src={post.coverImage}
            alt=""
            fill
            className="object-cover transition duration-500 group-hover:scale-[1.03]"
            sizes={variant === 'standard' ? '(max-width: 768px) 100vw, 33vw' : '(max-width: 768px) 75vw, 25vw'}
          />
          {showVideo ? (
            <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-semibold text-white">
              <Play className="size-3 fill-current" aria-hidden />
              Video
            </span>
          ) : null}
        </div>
      ) : (
        <div className="h-12 border-b border-border bg-muted/50" aria-hidden />
      )}
      <div className="flex flex-1 flex-col p-4">
        <span
          className={cn(
            'mb-2 w-fit rounded px-2 py-0.5 text-[10px] font-semibold tracking-wide',
            feedBadgeClass(post.categorySlug, post.contentType)
          )}
        >
          {label}
        </span>
        <h3 className="line-clamp-2 text-base font-bold leading-snug text-foreground transition group-hover:text-[var(--bf-accent-ink)] md:text-[1.0625rem]">
          {post.title}
        </h3>
        {summary ? (
          <p className="mt-2 line-clamp-2 text-sm leading-relaxed text-muted-foreground">
            {summary}
          </p>
        ) : null}
        <FeedCardMeta
          categoryLabel={label}
          readingTimeMinutes={post.readingTimeMinutes}
          publishedAt={post.publishedAt}
          omitCategory
          className="mt-auto pt-3"
        />
      </div>
    </Link>
  );
}
