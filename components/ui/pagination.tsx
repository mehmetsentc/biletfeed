import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';

import { cn } from '@/lib/utils';
import { getPageItems } from '@/lib/ui/pagination';

/**
 * Bağlantı tabanlı sayfalama (sunucu bileşeni; JS gerektirmez, SEO dostu).
 * `hrefFor(page)` hedef adresi üretir — mevcut sorgu parametrelerini korumak
 * çağıranın sorumluluğundadır.
 */
export function Pagination({
  page,
  totalPages,
  hrefFor,
  className,
  label = 'Sayfalama'
}: {
  page: number;
  totalPages: number;
  hrefFor: (page: number) => string;
  className?: string;
  label?: string;
}) {
  if (totalPages <= 1) return null;
  const items = getPageItems(page, totalPages);
  const cell =
    'inline-flex size-11 items-center justify-center rounded-full text-sm font-semibold outline-none transition-colors focus-visible:shadow-[var(--shadow-focus)]';

  return (
    <nav aria-label={label} className={cn('flex justify-center', className)}>
      <ul className="flex items-center gap-1">
        <li>
          {page > 1 ? (
            <Link href={hrefFor(page - 1)} rel="prev" className={cn(cell, 'hover:bg-[var(--bf-muted-surface)]')}>
              <ChevronLeft className="size-5" aria-hidden />
              <span className="sr-only">Önceki sayfa</span>
            </Link>
          ) : (
            <span className={cn(cell, 'opacity-40')} aria-hidden>
              <ChevronLeft className="size-5" />
            </span>
          )}
        </li>
        {items.map((item, i) =>
          item === 'ellipsis' ? (
            <li key={`e${i}`} aria-hidden className="px-1 text-[var(--bf-text-muted)]">
              …
            </li>
          ) : (
            <li key={item} className={i > 0 && i < items.length - 1 && item !== page ? 'max-sm:hidden' : undefined}>
              <Link
                href={hrefFor(item)}
                aria-current={item === page ? 'page' : undefined}
                className={cn(
                  cell,
                  item === page
                    ? 'bg-[var(--bf-neon)] text-[var(--bf-neon-on)]'
                    : 'text-foreground hover:bg-[var(--bf-muted-surface)]'
                )}
              >
                <span className="sr-only">Sayfa </span>
                {item}
              </Link>
            </li>
          )
        )}
        <li>
          {page < totalPages ? (
            <Link href={hrefFor(page + 1)} rel="next" className={cn(cell, 'hover:bg-[var(--bf-muted-surface)]')}>
              <ChevronRight className="size-5" aria-hidden />
              <span className="sr-only">Sonraki sayfa</span>
            </Link>
          ) : (
            <span className={cn(cell, 'opacity-40')} aria-hidden>
              <ChevronRight className="size-5" />
            </span>
          )}
        </li>
      </ul>
    </nav>
  );
}
