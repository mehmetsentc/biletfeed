import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { FeedFeatureTile } from '@/components/feed/feed-feature-tile';
import type { FeedPostCard } from '@/lib/feed/types';

/**
 * Kategori / video / trend rafı. Telefonda yatay kaydırma (dokunma + klavye
 * odağıyla), tablet ve üstünde ızgara. Boş raf render edilmez.
 */
export function FeedRailSection({
  id,
  title,
  href,
  posts,
  variant = 'compact'
}: {
  id: string;
  title: string;
  href?: string;
  posts: FeedPostCard[];
  variant?: 'compact' | 'video';
}) {
  if (posts.length === 0) return null;
  const headingId = `${id}-baslik`;
  return (
    <section aria-labelledby={headingId}>
      <div className="mb-3 flex items-end justify-between gap-3">
        <h2 id={headingId} className="text-sm font-bold uppercase tracking-[0.14em] text-muted-foreground">
          {title}
        </h2>
        {href ? (
          <Link
            href={href}
            className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-[var(--bf-accent-ink)] hover:underline"
          >
            Tümü <span className="sr-only">— {title}</span>
            <ArrowRight className="size-4" aria-hidden />
          </Link>
        ) : null}
      </div>
      <ul className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 [-ms-overflow-style:none] [scrollbar-width:none] md:mx-0 md:grid md:grid-cols-2 md:overflow-visible md:px-0 lg:grid-cols-4 [&::-webkit-scrollbar]:hidden">
        {posts.map((post) => (
          <li key={post.id} className="w-[72vw] max-w-[260px] shrink-0 snap-start md:w-auto md:max-w-none">
            <FeedFeatureTile post={post} variant={variant === 'video' ? 'video' : 'compact'} />
          </li>
        ))}
      </ul>
    </section>
  );
}
