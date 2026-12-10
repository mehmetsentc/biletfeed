'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Search, X } from 'lucide-react';
import { SAFE_FORM_PROPS } from '@/lib/forms/safe-form';

export interface ToolbarSelect {
  name: string;
  label: string;
  value?: string;
  options: Array<{ value: string; label: string }>;
}

/**
 * Sunucu taraflı tablo araç çubuğu. Gönderimde dolu alanlar URL'ye yazılır ve
 * sayfa 1'e döner; veri sunucuda yeniden okunur. Form SAFE_FORM_PROPS taşır:
 * sayfa henüz etkileşimli değilken gönderilirse değerler adres çubuğuna
 * düşmez, form koruma ucuna POST edilir. Ek gizli alanlar `keep` ile korunur.
 */
export function AdminListToolbar({
  action,
  query,
  searchPlaceholder = 'Ara…',
  selects = [],
  keep = {},
  hasFilters,
  children
}: {
  action: string;
  query?: string;
  searchPlaceholder?: string;
  selects?: ToolbarSelect[];
  keep?: Record<string, string | undefined>;
  hasFilters: boolean;
  /** Ek alanlar (ör. tarih aralığı) */
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const params = new URLSearchParams();
    for (const [k, v] of new FormData(e.currentTarget).entries()) {
      if (typeof v === 'string' && v.trim()) params.set(k, v.trim());
    }
    const qs = params.toString();
    router.push(qs ? `${action}?${qs}` : action);
  };
  const field =
    'h-11 rounded-xl border border-border bg-background px-3 text-sm text-foreground outline-none focus-visible:shadow-[var(--shadow-focus)]';
  return (
    <form {...SAFE_FORM_PROPS} onSubmit={onSubmit} role="search" className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-end">
      {Object.entries(keep).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
      <label className="flex min-w-0 flex-1 flex-col gap-1 md:min-w-[16rem]">
        <span className="text-xs font-medium text-muted-foreground">Arama</span>
        <span className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input type="search" name="q" defaultValue={query} placeholder={searchPlaceholder} maxLength={120} className={`${field} w-full pl-9`} />
        </span>
      </label>
      {selects.map((s) => (
        <label key={s.name} className="flex flex-col gap-1 md:w-48">
          <span className="text-xs font-medium text-muted-foreground">{s.label}</span>
          <select name={s.name} defaultValue={s.value ?? ''} className={field}>
            <option value="">Tümü</option>
            {s.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      ))}
      {children}
      <div className="flex gap-2">
        <button
          type="submit"
          className="inline-flex h-11 items-center justify-center rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground outline-none hover:bg-[var(--bf-neon-pressed)] focus-visible:shadow-[var(--shadow-focus)]"
        >
          Uygula
        </button>
        {hasFilters && (
          <Link
            href={action}
            className="inline-flex h-11 items-center justify-center gap-1 rounded-xl border border-border px-4 text-sm font-medium text-foreground outline-none hover:bg-[var(--bf-muted-surface)] focus-visible:shadow-[var(--shadow-focus)]"
          >
            <X className="size-4" aria-hidden />
            Temizle
          </Link>
        )}
      </div>
    </form>
  );
}

