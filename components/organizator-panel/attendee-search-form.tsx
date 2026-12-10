'use client';

import { useRouter } from 'next/navigation';
import { Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SAFE_FORM_PROPS } from '@/lib/forms/safe-form';

type Option = { value: string; label: string };

/**
 * Katılımcı arama/filtre formu. Hydration öncesi gönderim FormGuard ile
 * durdurulur (SAFE_FORM_PROPS); sonrasında URL istemcide kurulur ve sunucu
 * sayfası yeni sorguyla render edilir.
 */
export function AttendeeSearchForm({
  basePath,
  baseParams,
  q,
  status,
  sort,
  statusOptions,
  sortOptions
}: {
  basePath: string;
  baseParams: Record<string, string | undefined>;
  q: string;
  status: string;
  sort: string;
  statusOptions: Option[];
  sortOptions: Option[];
}) {
  const router = useRouter();

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(baseParams)) if (v) params.set(k, v);
    const nextQ = String(data.get('q') ?? '').trim().slice(0, 80);
    const nextStatus = String(data.get('durum') ?? 'all');
    const nextSort = String(data.get('sirala') ?? 'created_desc');
    if (nextQ) params.set('q', nextQ);
    if (nextStatus !== 'all') params.set('durum', nextStatus);
    if (nextSort !== 'created_desc') params.set('sirala', nextSort);
    const qs = params.toString();
    router.push(qs ? `${basePath}?${qs}` : basePath);
  }

  return (
    <form
      {...SAFE_FORM_PROPS}
      onSubmit={onSubmit}
      role="search"
      className="flex flex-col gap-3 rounded-lg border bg-card p-3 shadow-sm md:flex-row md:items-end"
    >
      <div className="min-w-0 flex-1">
        <label htmlFor="attendee-q" className="mb-1 block text-xs font-medium text-muted-foreground">
          Ara
        </label>
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <input
            id="attendee-q"
            name="q"
            type="search"
            defaultValue={q}
            maxLength={80}
            placeholder="Ad, bilet kodu veya bilet türü"
            className="h-11 w-full rounded-md border bg-background pl-9 pr-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-[var(--bf-neon-focus-ring)]"
          />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 md:flex">
        <div>
          <label htmlFor="attendee-status" className="mb-1 block text-xs font-medium text-muted-foreground">
            Durum
          </label>
          <select
            id="attendee-status"
            name="durum"
            defaultValue={status}
            className="h-11 w-full rounded-md border bg-background px-2 text-sm md:w-44"
          >
            {statusOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="attendee-sort" className="mb-1 block text-xs font-medium text-muted-foreground">
            Sırala
          </label>
          <select
            id="attendee-sort"
            name="sirala"
            defaultValue={sort}
            className="h-11 w-full rounded-md border bg-background px-2 text-sm md:w-48"
          >
            {sortOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      <Button type="submit" className="h-11 md:w-auto">
        Uygula
      </Button>
    </form>
  );
}
