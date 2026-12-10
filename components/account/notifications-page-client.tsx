'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Bell, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import {
  NOTIFICATION_CATEGORY_LABEL,
  type NotificationCategory
} from '@/lib/account/notification-view';
import { cn } from '@/lib/utils';

export type NotificationItem = {
  id: string;
  title: string;
  body: string;
  time: string;
  read: boolean;
  type: string;
  category: NotificationCategory;
  href: string | null;
};

type Filter = 'all' | 'unread' | NotificationCategory;

async function patch(body: object): Promise<boolean> {
  const res = await fetch('/api/notifications', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(body)
  }).catch(() => null);
  return Boolean(res?.ok);
}

/**
 * Bildirim listesi. Okundu durumu yalnız sunucu onayından sonra değişir.
 * Tarayıcı bildirim izni burada istenmez (Bildirim Tercihleri'nde, kullanıcı
 * anahtarı açınca).
 */
export function NotificationsPageClient({ initialNotifications }: { initialNotifications: NotificationItem[] }) {
  const [items, setItems] = useState(initialNotifications);
  const [filter, setFilter] = useState<Filter>('all');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const unread = items.filter((n) => !n.read).length;
  const presentCategories = useMemo(
    () => (Object.keys(NOTIFICATION_CATEGORY_LABEL) as NotificationCategory[]).filter((c) => items.some((n) => n.category === c)),
    [items]
  );
  const filters: { key: Filter; label: string; count?: number }[] = [
    { key: 'all', label: 'Tümü', count: items.length },
    { key: 'unread', label: 'Okunmamış', count: unread },
    ...presentCategories.map((c) => ({ key: c as Filter, label: NOTIFICATION_CATEGORY_LABEL[c] }))
  ];
  const visible = items.filter((n) => (filter === 'all' ? true : filter === 'unread' ? !n.read : n.category === filter));

  async function markAllRead() {
    setBusy(true);
    setError(null);
    if (await patch({ all: true })) setItems((prev) => prev.map((n) => ({ ...n, read: true })));
    else setError('Bildirimler okundu olarak işaretlenemedi. Lütfen tekrar deneyin.');
    setBusy(false);
  }

  async function markRead(id: string) {
    if (await patch({ id })) setItems((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
  }

  if (items.length === 0) {
    return (
      <EmptyState
        icon={Bell}
        title="Henüz bildiriminiz yok"
        description="Bilet satın alma, aktarım ve etkinlik hatırlatmaları burada görünür."
        action={{ label: 'Bildirim tercihleri', href: '/profil/ayarlar' }}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Bildirim filtresi" className="-mx-1 flex gap-2 overflow-x-auto px-1">
          {filters.map((f) => (
            <button
              key={f.key}
              type="button"
              role="tab"
              aria-selected={filter === f.key}
              onClick={() => setFilter(f.key)}
              className={cn(
                'inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border px-4 text-sm font-medium focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]',
                filter === f.key ? 'border-foreground bg-foreground text-background' : 'border-border bg-card text-muted-foreground hover:text-foreground'
              )}
            >
              {f.label}
              {f.count !== undefined && <span className="tabular-nums opacity-70">{f.count}</span>}
            </button>
          ))}
        </div>
        {unread > 0 && (
          <Button variant="outline" size="sm" className="min-h-10" disabled={busy} onClick={() => void markAllRead()}>
            {busy ? 'İşaretleniyor…' : 'Tümünü okundu işaretle'}
          </Button>
        )}
      </div>

      {error && (
        <p role="alert" className="rounded-xl bg-[var(--bf-danger-soft)] px-4 py-3 text-sm text-[var(--danger-text)]">
          {error}
        </p>
      )}

      {visible.length === 0 ? (
        <p className="rounded-[var(--radius-card)] border border-dashed border-border py-10 text-center text-sm text-muted-foreground">
          Bu filtrede bildirim yok.
        </p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-[var(--radius-card)] border border-border bg-card shadow-[var(--shadow-sm)]">
          {visible.map((n) => {
            const inner = (
              <>
                <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.read ? 'bg-transparent' : 'bg-[var(--bf-info)]')} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className={cn('text-sm', n.read ? 'font-medium' : 'font-semibold')}>{n.title}</span>
                    <span className="rounded-full bg-[var(--bf-muted-surface)] px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                      {NOTIFICATION_CATEGORY_LABEL[n.category]}
                    </span>
                    {!n.read && <span className="sr-only">(okunmamış)</span>}
                  </span>
                  <span className="mt-1 block text-sm text-muted-foreground">{n.body}</span>
                  <span className="mt-1.5 block text-xs text-muted-foreground">{n.time}</span>
                </span>
                {n.href && <ChevronRight className="mt-1 size-4 shrink-0 text-muted-foreground" aria-hidden />}
              </>
            );
            const cls = 'flex w-full items-start gap-3 px-4 py-4 text-left transition-colors hover:bg-[var(--bf-muted-surface)]/60 focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]';
            return (
              <li key={n.id}>
                {n.href ? (
                  <Link href={n.href} className={cls} onClick={() => !n.read && void markRead(n.id)}>
                    {inner}
                  </Link>
                ) : (
                  <button type="button" className={cls} onClick={() => !n.read && void markRead(n.id)} aria-label={n.read ? undefined : `${n.title} — okundu işaretle`}>
                    {inner}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
