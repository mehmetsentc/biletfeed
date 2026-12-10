import Link from 'next/link';
import type { LucideIcon } from 'lucide-react';
import { CalendarSearch } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface EmptyStateAction {
  label: string;
  href: string;
}

export interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: LucideIcon;
  /** Birincil eylem (neon) */
  action?: EmptyStateAction;
  /** İkincil eylem (nötr) */
  secondaryAction?: EmptyStateAction;
  className?: string;
  /** Liste yerine sayfa ortasında daha geniş görünüm */
  size?: 'default' | 'compact';
}

/**
 * BiletFeed ortak boş durum. Liste/tablo boş kaldığında kullanıcıyı
 * çıkmaz sokakta bırakmaz: ne olduğunu söyler, bir sonraki adımı sunar.
 * Sunucu bileşeni — istemci JS'i yok.
 */
export function EmptyState({
  title,
  description,
  icon: Icon = CalendarSearch,
  action,
  secondaryAction,
  className,
  size = 'default'
}: EmptyStateProps) {
  return (
    <div
      role="status"
      className={cn(
        'mx-auto flex max-w-xl flex-col items-center rounded-[var(--radius-card)] border border-dashed border-border bg-[var(--surface)] text-center',
        size === 'compact' ? 'gap-2 px-5 py-8' : 'gap-3 px-6 py-12 md:py-16',
        className
      )}
    >
      <span
        className="mb-1 inline-flex size-12 items-center justify-center rounded-full bg-[var(--bf-muted-surface)] text-foreground"
        aria-hidden
      >
        <Icon className="size-5" />
      </span>
      <h2 className="text-lg font-bold tracking-tight text-foreground">{title}</h2>
      {description && (
        <p className="max-w-md text-sm leading-relaxed text-muted-foreground">{description}</p>
      )}
      {(action || secondaryAction) && (
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          {action && (
            <Link
              href={action.href}
              className="inline-flex h-10 items-center rounded-[var(--radius-button)] bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-[var(--primary-hover)] focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]"
            >
              {action.label}
            </Link>
          )}
          {secondaryAction && (
            <Link
              href={secondaryAction.href}
              className="inline-flex h-10 items-center rounded-[var(--radius-button)] border border-border px-5 text-sm font-semibold text-foreground transition-colors hover:bg-[var(--hover)] focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]"
            >
              {secondaryAction.label}
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
