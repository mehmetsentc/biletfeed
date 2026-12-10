import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Admin ortak tablo yapı taşları. Her sayfa kendi tablo stilini yazmaz:
 * - AdminTableShell: kart çerçevesi (araç çubuğu + gövde + alt bilgi)
 * - AdminTable: masaüstü tablo; yalnız tablo alanı yatay kayar, sayfa kaymaz
 *   (kapsayıcı `relative`: sr-only başlıklar dışarı taşmaz)
 * - AdminCardList: mobil kart görünümü
 * - AdminTableError / AdminTableLoading: hata ≠ boş; yükleniyor durumu
 * Sunucu ve istemci bileşenlerinde kullanılabilir (hook yok).
 */

export function AdminTableShell({
  toolbar,
  footer,
  children,
  className
}: {
  toolbar?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        'overflow-hidden rounded-[var(--radius-card)] border border-border bg-card shadow-[var(--shadow-sm)]',
        className
      )}
    >
      {toolbar && <div className="border-b border-border p-4">{toolbar}</div>}
      {children}
      {footer}
    </section>
  );
}

export type AdminColumn = {
  /** Görünen başlık; boşsa yalnız ekran okuyucuya `srLabel` okunur */
  label?: string;
  srLabel?: string;
  align?: 'left' | 'right' | 'center';
  className?: string;
};

/**
 * Masaüstü tablo. `breakpoint` altında gizlenir; aynı veri `AdminCardList` ile
 * kart olarak verilmelidir. `breakpoint="none"` her genişlikte tablo gösterir
 * (yoğun finans tabloları) ve yalnız tablo alanı kayar.
 */
export function AdminTable({
  caption,
  columns,
  children,
  breakpoint = 'lg',
  minWidth
}: {
  caption: string;
  columns: AdminColumn[];
  children: React.ReactNode;
  breakpoint?: 'md' | 'lg' | 'none';
  /** Yatay kaydırma gerektiren yoğun tablolar için (px) */
  minWidth?: number;
}) {
  const visibility =
    breakpoint === 'none' ? 'block' : breakpoint === 'md' ? 'hidden md:block' : 'hidden lg:block';
  return (
    <div className={cn('relative overflow-x-auto', visibility)}>
      <table className="w-full text-sm" style={minWidth ? { minWidth } : undefined}>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-border bg-[var(--bf-muted-surface)]/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            {columns.map((c, i) => (
              <th
                key={i}
                scope="col"
                className={cn(
                  'whitespace-nowrap px-4 py-3 font-semibold',
                  c.align === 'right' && 'text-right',
                  c.align === 'center' && 'text-center',
                  c.className
                )}
              >
                {c.label ?? <span className="sr-only">{c.srLabel ?? ''}</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function AdminTr({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <tr className={cn('border-b border-border last:border-0 hover:bg-[var(--bf-muted-surface)]/40', className)}>
      {children}
    </tr>
  );
}

export function AdminTd({
  children,
  align,
  muted,
  nowrap,
  className,
  colSpan
}: {
  children?: React.ReactNode;
  align?: 'left' | 'right' | 'center';
  muted?: boolean;
  nowrap?: boolean;
  className?: string;
  colSpan?: number;
}) {
  return (
    <td
      colSpan={colSpan}
      className={cn(
        'px-4 py-3 align-middle',
        align === 'right' && 'text-right tabular-nums',
        align === 'center' && 'text-center',
        muted && 'text-muted-foreground',
        nowrap && 'whitespace-nowrap',
        className
      )}
    >
      {children}
    </td>
  );
}

/** Mobil kart listesi (tablonun `breakpoint` altındaki karşılığı) */
export function AdminCardList({
  children,
  breakpoint = 'lg'
}: {
  children: React.ReactNode;
  breakpoint?: 'md' | 'lg';
}) {
  return <ul className={cn('divide-y divide-border', breakpoint === 'md' ? 'md:hidden' : 'lg:hidden')}>{children}</ul>;
}

export function AdminCard({
  title,
  href,
  meta,
  badges,
  actions,
  media
}: {
  title: React.ReactNode;
  href?: string;
  meta?: React.ReactNode;
  badges?: React.ReactNode;
  actions?: React.ReactNode;
  media?: React.ReactNode;
}) {
  const head = (
    <div className="flex min-w-0 gap-3">
      {media}
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-sm font-semibold text-foreground">{title}</p>
        {meta && <div className="mt-0.5 space-y-0.5 text-xs text-muted-foreground">{meta}</div>}
        {badges && <div className="mt-2 flex flex-wrap items-center gap-1.5">{badges}</div>}
      </div>
    </div>
  );
  return (
    <li className="p-4">
      {href ? (
        <Link href={href} className="block rounded-lg outline-none focus-visible:shadow-[var(--shadow-focus)]">
          {head}
        </Link>
      ) : (
        head
      )}
      {actions && <div className="mt-3 flex flex-wrap items-center gap-2">{actions}</div>}
    </li>
  );
}

/** Hata ≠ boş liste. */
export function AdminTableError({ children }: { children?: React.ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-2 p-6 text-sm text-[var(--warning-text)]">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{children ?? 'Veri okunamadı. Bu bir “kayıt yok” durumu değildir; biraz sonra tekrar deneyin.'}</span>
    </p>
  );
}

export function AdminTableLoading({ rows = 5, label = 'Yükleniyor' }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-2 p-4">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-10 animate-pulse rounded-lg bg-[var(--bf-muted-surface)]" />
      ))}
      <span className="sr-only">{label}…</span>
    </div>
  );
}

/** Tablo içi eylem bağlantısı / düğmesi için ortak sınıf */
export const adminActionClass =
  'inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-foreground outline-none transition-colors hover:bg-[var(--bf-muted-surface)] focus-visible:shadow-[var(--shadow-focus)] disabled:pointer-events-none disabled:opacity-50';

export const adminDangerActionClass =
  'inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--bf-danger)]/40 px-3 text-xs font-semibold text-[var(--danger-text)] outline-none transition-colors hover:bg-[var(--bf-danger)]/10 focus-visible:shadow-[var(--shadow-focus)] disabled:pointer-events-none disabled:opacity-50';

/** Sekme şeridi (URL ile; sunucu bileşeninde çalışır) */
export function AdminTabs({
  tabs,
  active,
  label
}: {
  tabs: Array<{ key: string; label: string; href: string; count?: number }>;
  active: string;
  label: string;
}) {
  return (
    <nav aria-label={label} className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
      {tabs.map((t) => {
        const on = t.key === active;
        return (
          <Link
            key={t.key}
            href={t.href}
            aria-current={on ? 'page' : undefined}
            className={cn(
              'inline-flex h-10 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-semibold outline-none transition-colors focus-visible:shadow-[var(--shadow-focus)]',
              on
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:bg-[var(--bf-muted-surface)] hover:text-foreground'
            )}
          >
            {t.label}
            {typeof t.count === 'number' && (
              <span className={cn('rounded-full px-1.5 text-xs tabular-nums', on ? 'bg-black/15' : 'bg-[var(--bf-muted-surface)]')}>
                {t.count}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
