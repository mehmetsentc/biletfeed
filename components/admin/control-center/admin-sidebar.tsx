'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronsLeft, ChevronsRight, ExternalLink } from 'lucide-react';
import { Logo } from '@/components/brand/logo';
import { findActiveAdminNavItem, type AdminNavGroup } from '@/lib/admin/admin-nav';
import { adminHref, siteHref } from '@/lib/config/domain';
import { cn } from '@/lib/utils';

/**
 * Admin Control Center kenar çubuğu. Her iki temada da koyu (Organizer Studio
 * ile aynı aile); içerik alanı açık/koyu temaya uyar. Gruplar yalnız kullanıcının
 * yetkili olduğu öğeleri içerir (bkz. visibleAdminNavGroups).
 */
export function AdminSidebar({
  groups,
  isSuperAdmin,
  collapsed = false,
  onToggleCollapsed,
  headerSlot,
  className
}: {
  groups: AdminNavGroup[];
  isSuperAdmin: boolean;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  headerSlot?: React.ReactNode;
  className?: string;
}) {
  const pathname = usePathname();
  const active = findActiveAdminNavItem(pathname, groups.flatMap((g) => g.items));

  return (
    <aside
      data-collapsed={collapsed ? 'true' : undefined}
      className={cn(
        'bg-organizer-sidebar text-organizer-chrome flex shrink-0 flex-col border-r border-white/10 transition-[width] duration-200 motion-reduce:transition-none',
        collapsed ? 'w-[4.5rem]' : 'w-[17rem]',
        className
      )}
    >
      <div className={cn('border-b border-white/10', collapsed ? 'p-2' : 'p-4')}>
        {collapsed ? (
          <Link
            href={adminHref('/')}
            className="mx-auto flex size-11 items-center justify-center rounded-xl bg-primary text-sm font-black text-primary-foreground outline-none focus-visible:shadow-[var(--shadow-focus)]"
            aria-label="BiletFeed Admin — Genel Bakış"
            title="BiletFeed Admin"
          >
            BF
          </Link>
        ) : (
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <Logo href={adminHref('/')} variant="on-dark" className="max-w-[140px]" />
              <p className="mt-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-organizer-chrome-muted">
                {isSuperAdmin ? 'Süper Admin' : 'Admin'} · Kontrol Merkezi
              </p>
            </div>
            {headerSlot}
          </div>
        )}
      </div>

      <nav
        aria-label="Admin menüsü"
        className={cn('flex-1 overflow-y-auto', collapsed ? 'space-y-3 p-2' : 'space-y-5 p-3')}
      >
        {groups.map((group) => (
          <div key={group.id} role="group" aria-labelledby={`admin-nav-${group.id}`}>
            <p
              id={`admin-nav-${group.id}`}
              className={cn(
                'mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-organizer-chrome-muted',
                collapsed && 'sr-only'
              )}
            >
              {group.label}
            </p>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const isActive = active?.href === item.href;
                const Icon = item.icon;
                return (
                  <li key={item.href}>
                    <Link
                      href={adminHref(item.href)}
                      aria-current={isActive ? 'page' : undefined}
                      title={collapsed ? item.label : undefined}
                      className={cn(
                        'relative flex min-h-11 items-center gap-3 rounded-xl text-sm font-medium outline-none transition-colors focus-visible:shadow-[var(--shadow-focus)]',
                        collapsed ? 'justify-center px-0' : 'px-3',
                        isActive
                          ? 'bg-white/10 text-white before:absolute before:inset-y-2 before:left-0 before:w-1 before:rounded-full before:bg-primary'
                          : 'text-organizer-chrome hover:bg-[var(--organizer-sidebar-hover)] hover:text-white'
                      )}
                    >
                      <Icon
                        className={cn('size-[18px] shrink-0', isActive && 'text-primary')}
                        strokeWidth={2}
                        aria-hidden
                      />
                      <span className={cn('truncate', collapsed && 'sr-only')}>{item.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div
        className={cn(
          'flex items-center border-t border-white/10 text-[11px] text-organizer-chrome-muted',
          collapsed ? 'justify-center p-2' : 'justify-between gap-2 px-4 py-3'
        )}
      >
        {!collapsed && (
          <a
            href={siteHref('/')}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-lg outline-none hover:text-white focus-visible:shadow-[var(--shadow-focus)]"
          >
            <ExternalLink className="size-3.5" aria-hidden />
            Siteye dön
          </a>
        )}
        {onToggleCollapsed && (
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Menüyü genişlet' : 'Menüyü daralt'}
            title={collapsed ? 'Menüyü genişlet' : 'Menüyü daralt'}
            className="inline-flex size-11 items-center justify-center rounded-xl text-organizer-chrome outline-none hover:bg-[var(--organizer-sidebar-hover)] hover:text-white focus-visible:shadow-[var(--shadow-focus)]"
          >
            {collapsed ? <ChevronsRight className="size-4" aria-hidden /> : <ChevronsLeft className="size-4" aria-hidden />}
          </button>
        )}
      </div>
    </aside>
  );
}
