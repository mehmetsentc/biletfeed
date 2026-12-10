'use client';

import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { SAFE_FORM_PROPS } from '@/lib/forms/safe-form';

/** Finans filtresi — hydration öncesi gönderim FormGuard ile korunur. */
export function FinanceFilterForm({
  basePath,
  events,
  eventId,
  from,
  to
}: {
  basePath: string;
  events: { id: string; title: string }[];
  eventId?: string;
  from?: string;
  to?: string;
}) {
  const router = useRouter();

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const params = new URLSearchParams();
    for (const key of ['etkinlik', 'baslangic', 'bitis'] as const) {
      const v = String(data.get(key) ?? '').trim();
      if (v) params.set(key, v);
    }
    const qs = params.toString();
    router.push(qs ? `${basePath}?${qs}` : basePath);
  }

  return (
    <form
      {...SAFE_FORM_PROPS}
      onSubmit={onSubmit}
      aria-label="Finans filtresi"
      className="grid gap-3 rounded-lg border bg-card p-3 shadow-sm sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_1fr_1fr_auto] lg:items-end"
    >
      <div className="min-w-0 sm:col-span-2 lg:col-span-1">
        <label htmlFor="fin-event" className="mb-1 block text-xs font-medium text-muted-foreground">
          Etkinlik
        </label>
        <select
          id="fin-event"
          name="etkinlik"
          defaultValue={eventId ?? ''}
          className="h-11 w-full min-w-0 rounded-md border bg-background px-2 text-sm"
        >
          <option value="">Tüm etkinlikler</option>
          {events.map((e) => (
            <option key={e.id} value={e.id}>
              {e.title}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="fin-from" className="mb-1 block text-xs font-medium text-muted-foreground">
          Başlangıç
        </label>
        <input
          id="fin-from"
          name="baslangic"
          type="date"
          defaultValue={from}
          className="h-11 w-full rounded-md border bg-background px-2 text-sm"
        />
      </div>
      <div>
        <label htmlFor="fin-to" className="mb-1 block text-xs font-medium text-muted-foreground">
          Bitiş
        </label>
        <input
          id="fin-to"
          name="bitis"
          type="date"
          defaultValue={to}
          className="h-11 w-full rounded-md border bg-background px-2 text-sm"
        />
      </div>
      <Button type="submit" className="h-11 sm:col-span-2 lg:col-span-1">
        Uygula
      </Button>
    </form>
  );
}
