'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronRight, Inbox, Menu, X } from 'lucide-react';
import { Logo } from '@/components/brand/logo';
import { ProfileDropdown } from '@/components/layout/profile-dropdown';
import { ThemeToggle } from '@/components/theme/theme-toggle';
import { AdminSidebar } from '@/components/admin/control-center/admin-sidebar';
import { AdminCommandSearch } from '@/components/admin/control-center/admin-command-search';
import { Sheet, SheetClose, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { adminBreadcrumbs, visibleAdminNavGroups } from '@/lib/admin/admin-nav';
import type { AdminPermission } from '@/lib/auth/admin-permissions';
import { adminHref } from '@/lib/config/domain';
import { cn } from '@/lib/utils';

const SIDEBAR_COLLAPSED_KEY = 'bf_admin_sidebar_collapsed';

interface AdminShellProps {
  children: React.ReactNode;
  isSuperAdmin: boolean;
  permissions: AdminPermission[];
  /** Yetkili kuyruklarda bekleyen iş sayısı; null = bilinmiyor (sorgu hatası) */
  pendingActions?: number | null;
}

export function AdminShell({ children, isSuperAdmin, permissions, pendingActions = null }: AdminShellProps) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const groups = useMemo(
    () => visibleAdminNavGroups({ isSuperAdmin, permissions }),
    [isSuperAdmin, permissions]
  );
  const crumbs = adminBreadcrumbs(pathname);
  const canSeeActions = groups.some((g) => g.items.some((i) => i.href === '/admin/islem-merkezi'));

  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1');
    } catch {
      /* depolama kapalı olabilir */
    }
  }, []);
  useEffect(() => setMobileOpen(false), [pathname]);

  const toggleCollapsed = () =>
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        /* yok say */
      }
      return next;
    });

  return (
    <div className="flex min-h-screen bg-background">
      <a
        href="#admin-main"
        className="sr-only z-[60] rounded-md bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        İçeriğe geç
      </a>

      <AdminSidebar
        groups={groups}
        isSuperAdmin={isSuperAdmin}
        collapsed={collapsed}
        onToggleCollapsed={toggleCollapsed}
        className="sticky top-0 hidden h-screen lg:flex"
      />

      {/* Mobil/tablet: odak tuzaklı çekmece; Esc ve dış tıklamayla kapanır */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent
          side="left"
          showCloseButton={false}
          aria-describedby={undefined}
          className="w-[17rem] border-0 bg-transparent p-0 lg:hidden"
        >
          <SheetTitle className="sr-only">Admin menüsü</SheetTitle>
          <AdminSidebar
            groups={groups}
            isSuperAdmin={isSuperAdmin}
            className="h-full"
            headerSlot={
              <SheetClose
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-white/80 outline-none hover:bg-white/10 hover:text-white focus-visible:shadow-[var(--shadow-focus)]"
                aria-label="Menüyü kapat"
              >
                <X className="size-5" aria-hidden />
              </SheetClose>
            }
          />
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-2 border-b border-border bg-background/95 px-3 backdrop-blur supports-[backdrop-filter]:bg-background/80 sm:gap-3 md:px-6">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-foreground outline-none hover:bg-[var(--bf-muted-surface)] focus-visible:shadow-[var(--shadow-focus)] lg:hidden"
            aria-label="Menüyü aç"
            aria-expanded={mobileOpen}
          >
            <Menu className="size-5" aria-hidden />
          </button>
          <div className="sm:hidden">
            <Logo href={adminHref('/')} variant="auto" className="max-w-[96px]" />
          </div>

          <nav aria-label="Konum" className="hidden min-w-0 flex-1 sm:block">
            <ol className="flex min-w-0 items-center gap-1 text-sm">
              {crumbs.map((c, i) => {
                const last = i === crumbs.length - 1;
                return (
                  <li key={`${c.label}-${i}`} className="flex min-w-0 items-center gap-1">
                    {i > 0 && <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
                    {c.href && !last ? (
                      <Link href={adminHref(c.href)} className="truncate text-muted-foreground hover:text-foreground">
                        {c.label}
                      </Link>
                    ) : (
                      <span
                        className={cn('truncate', last ? 'font-semibold text-foreground' : 'text-muted-foreground')}
                        aria-current={last ? 'page' : undefined}
                      >
                        {c.label}
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          </nav>

          <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
            <AdminCommandSearch groups={groups} />
            {canSeeActions && (
              <Link
                href={adminHref('/islem-merkezi')}
                className="relative inline-flex size-10 items-center justify-center rounded-full text-foreground outline-none hover:bg-[var(--bf-muted-surface)] focus-visible:shadow-[var(--shadow-focus)]"
                aria-label={
                  pendingActions == null
                    ? 'İşlem Merkezi'
                    : `İşlem Merkezi, ${pendingActions} bekleyen iş`
                }
                title="İşlem Merkezi"
              >
                <Inbox className="size-5" aria-hidden />
                {pendingActions != null && pendingActions > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold leading-5 text-primary-foreground">
                    {pendingActions > 99 ? '99+' : pendingActions}
                  </span>
                )}
              </Link>
            )}
            <div className="hidden sm:block [--header-fg:var(--foreground)] [--header-hover:var(--bf-muted-surface)]">
              <ThemeToggle />
            </div>
            <ProfileDropdown />
          </div>
        </header>
        <main id="admin-main" tabIndex={-1} className="flex-1 bg-[var(--bf-surface)] outline-none">
          <div className="mx-auto w-full max-w-[1600px] p-4 md:p-6 lg:p-8">{children}</div>
        </main>
      </div>
    </div>
  );
}
