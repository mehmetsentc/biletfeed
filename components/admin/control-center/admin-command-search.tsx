'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CornerDownLeft, Search } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { searchAdminNav, type AdminNavGroup } from '@/lib/admin/admin-nav';
import { adminHref } from '@/lib/config/domain';
import { cn } from '@/lib/utils';

/**
 * Merkezi arama (⌘K / Ctrl+K): yalnız kullanıcının yetkili olduğu admin
 * sayfalarında gezinir. Kayıt araması her modülün kendi sunucu taraflı
 * arama kutusundadır; burada kişisel veri sorgulanmaz.
 */
export function AdminCommandSearch({ groups }: { groups: AdminNavGroup[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const results = useMemo(() => searchAdminNav(groups, query, 10), [groups, query]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (open) {
      setQuery('');
      setCursor(0);
    }
  }, [open]);

  useEffect(() => setCursor(0), [query]);

  const go = (href: string) => {
    setOpen(false);
    router.push(adminHref(href));
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-10 min-w-10 items-center gap-2 rounded-full border border-border bg-[var(--surface)] px-3 text-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:shadow-[var(--shadow-focus)] md:w-64"
      >
        <Search className="size-4 shrink-0" aria-hidden />
        <span className="sr-only md:hidden">Admin içinde ara</span>
        <span className="hidden flex-1 text-left md:inline">Sayfa veya modül ara…</span>
        <kbd aria-hidden className="hidden rounded border border-border px-1.5 font-mono text-[10px] md:inline">⌘K</kbd>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent showCloseButton={false} className="gap-0 overflow-hidden p-0 sm:max-w-xl" aria-describedby={undefined}>
          <DialogTitle className="sr-only">Admin içinde ara</DialogTitle>
          <div className="flex items-center gap-2 border-b border-border px-4">
            <Search className="size-4 text-muted-foreground" aria-hidden />
            <input
              ref={inputRef}
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setCursor((c) => Math.min(c + 1, results.length - 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setCursor((c) => Math.max(c - 1, 0));
                } else if (e.key === 'Enter' && results[cursor]) {
                  e.preventDefault();
                  go(results[cursor].item.href);
                }
              }}
              role="combobox"
              aria-expanded
              aria-controls="admin-search-results"
              aria-activedescendant={results[cursor] ? `admin-search-${cursor}` : undefined}
              placeholder="Etkinlik, sipariş, feed, ayar…"
              className="h-12 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
            />
          </div>
          <ul id="admin-search-results" role="listbox" className="max-h-80 overflow-y-auto p-2">
            {results.length === 0 && (
              <li className="px-3 py-6 text-center text-sm text-muted-foreground">Eşleşen sayfa yok.</li>
            )}
            {results.map(({ item, group }, i) => {
              const Icon = item.icon;
              return (
                <li
                  key={item.href}
                  id={`admin-search-${i}`}
                  role="option"
                  aria-selected={i === cursor}
                  onMouseEnter={() => setCursor(i)}
                  onClick={() => go(item.href)}
                  className={cn(
                    'flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 text-sm',
                    i === cursor ? 'bg-[var(--bf-muted-surface)] text-foreground' : 'text-muted-foreground'
                  )}
                >
                  <Icon className="size-4 shrink-0" aria-hidden />
                  <span className="flex-1 font-medium text-foreground">{item.label}</span>
                  <span className="text-xs">{group}</span>
                  {i === cursor && <CornerDownLeft className="size-3.5" aria-hidden />}
                </li>
              );
            })}
          </ul>
        </DialogContent>
      </Dialog>
    </>
  );
}
