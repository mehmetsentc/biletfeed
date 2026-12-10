import Link from 'next/link';
import type { LucideIcon } from 'lucide-react';
import { AlertTriangle } from 'lucide-react';
import type { Metric } from '@/lib/services/admin-control-center';
import { cn } from '@/lib/utils';

/** Admin sayfa başlığı: başlık, açıklama, sağda eylemler. */
export function AdminPageHeader({
  title,
  description,
  eyebrow,
  actions
}: {
  title: string;
  description?: React.ReactNode;
  eyebrow?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && (
          <p className="mb-1 text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">{eyebrow}</p>
        )}
        <h1 className="text-2xl font-bold tracking-tight text-foreground md:text-3xl">{title}</h1>
        {description && <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Bölüm kartı */
export function AdminSection({
  title,
  description,
  actions,
  children,
  className
}: {
  title?: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('rounded-[var(--radius-card)] border border-border bg-card shadow-[var(--shadow-sm)]', className)}>
      {(title || actions) && (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            {title && <h2 className="text-base font-semibold text-foreground">{title}</h2>}
            {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
          </div>
          {actions}
        </div>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

export type MetricKind = 'verified' | 'recorded' | 'calculated';

const KIND_LABEL: Record<MetricKind, string> = {
  verified: 'Doğrulanmış',
  recorded: 'Kayıtlı veri',
  calculated: 'Hesaplanmış'
};

/**
 * Gösterge kartı. Sorgu hatası "0" olarak gösterilmez: "Veri alınamadı"
 * uyarısı çıkar. Gerçek sıfır, sıfır olarak gösterilir. Trend/yüzde yoktur;
 * karşılaştırma için doğrulanmış geçmiş veri tutulmuyor.
 */
export function MetricCard({
  label,
  metric,
  format = (n) => n.toLocaleString('tr-TR'),
  hint,
  icon: Icon,
  href,
  kind = 'recorded',
  emphasis = false
}: {
  label: string;
  metric: Metric | null;
  format?: (n: number) => string;
  hint?: string;
  icon: LucideIcon;
  href?: string;
  kind?: MetricKind;
  emphasis?: boolean;
}) {
  const failed = !metric || !metric.ok;
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        <span
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-lg',
            emphasis ? 'bg-primary text-primary-foreground' : 'bg-[var(--bf-muted-surface)] text-foreground'
          )}
          aria-hidden
        >
          <Icon className="size-4" />
        </span>
      </div>
      {failed ? (
        <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-[var(--warning-text)]">
          <AlertTriangle className="size-4" aria-hidden />
          Veri alınamadı
        </p>
      ) : (
        <p className="mt-2 text-3xl font-bold tracking-tight text-foreground tabular-nums">{format(metric.value)}</p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span className="rounded-full border border-border px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide">
          {KIND_LABEL[kind]}
        </span>
        {hint && <span>{hint}</span>}
      </div>
    </>
  );
  const cls =
    'block rounded-[var(--radius-card)] border border-border bg-card p-4 shadow-[var(--shadow-sm)] outline-none transition-colors focus-visible:shadow-[var(--shadow-focus)]';
  return href ? (
    <Link href={href} className={cn(cls, 'hover:border-primary/50')}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export type StatusTone = 'ok' | 'warn' | 'error' | 'neutral' | 'info';

const TONE: Record<StatusTone, string> = {
  ok: 'border-[var(--bf-success)]/30 bg-[var(--bf-success)]/10 text-[var(--bf-success)]',
  warn: 'border-[var(--bf-warning)]/40 bg-[var(--bf-warning)]/10 text-[var(--warning-text)]',
  error: 'border-[var(--bf-danger)]/30 bg-[var(--bf-danger)]/10 text-[var(--danger-text)]',
  neutral: 'border-border bg-[var(--bf-muted-surface)] text-muted-foreground',
  info: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300'
};

export function StatusPill({ tone, children }: { tone: StatusTone; children: React.ReactNode }) {
  return (
    <span className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold', TONE[tone])}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden />
      {children}
    </span>
  );
}

export function formatTRY(n: number): string {
  return n.toLocaleString('tr-TR', { style: 'currency', currency: 'TRY', maximumFractionDigits: 2 });
}

export function formatDateTime(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return d.toLocaleString('tr-TR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Istanbul'
  });
}
