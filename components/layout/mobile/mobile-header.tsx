'use client';

import Link from 'next/link';
import { useRouter, usePathname } from 'next/navigation';
import { ArrowLeft, LayoutDashboard, LogOut, MapPin, Plus, Search, Menu, X } from 'lucide-react';
import { CartNavButton } from '@/components/cart/cart-nav-button';
import { Logo } from '@/components/brand/logo';
import { useAuth } from '@/components/providers/auth-provider';
import { useTranslations } from '@/components/providers';
import { useCity } from '@/components/providers/city-provider';
import { ThemeSelector } from '@/components/theme/theme-selector';
import { toCategoryNavLinks, type CategoryNavItem } from '@/lib/categories/nav-links';
import {
  siteHref
} from '@/lib/config/domain';
import { PanelExternalLink } from '@/components/native/panel-external-link';
import { corporateMobileLinks } from '@/lib/layout/corporate-links';
import { isFeedArticlePath } from '@/lib/layout/navigation';
import { trackClientSearch } from '@/lib/analytics/track-client-search';
import { useState } from 'react';
import { cn } from '@/lib/utils';

import { SAFE_FORM_PROPS } from '@/lib/forms/safe-form';
interface MobileHeaderProps {
  categories: CategoryNavItem[];
}

const MOBILE_HEADER_ROOT_PATHS = ['/', '/feed', '/etkinlikler', '/favorilerim', '/biletlerim', '/profil'];

export function MobileHeader({ categories }: MobileHeaderProps) {
  const t = useTranslations();
  const router = useRouter();
  const pathname = usePathname();
  const { user, signOut } = useAuth();
  const { citySlug, cities, openCityPicker } = useCity();
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState('');

  async function handleSignOut() {
    setMenuOpen(false);
    await signOut();
    window.location.assign(siteHref('/giris'));
  }

  const isRootPage = MOBILE_HEADER_ROOT_PATHS.includes(pathname);
  const readingMode = isFeedArticlePath(pathname);

  const currentCity = cities.find((c) => c.slug === citySlug);
  const cityName = currentCity?.name ?? t.location.selectCity;

  function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = query.trim();
    if (q) trackClientSearch(q);
    router.push(q ? `/etkinlikler?q=${encodeURIComponent(q)}` : '/etkinlikler');
  }

  const menuLinks = toCategoryNavLinks(categories);

  return (
    <>
      <header
        className={cn(
          'glass-header sticky top-0 z-50 border-b pt-[env(safe-area-inset-top)]',
          'text-[var(--header-fg)]'
        )}
      >
        {/* Üst bar — logo ortada, kompakt header */}
        <div className="relative flex h-12 items-center justify-center px-3">
          {isRootPage ? (
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              className="absolute left-3 flex size-11 items-center justify-center text-[var(--bf-accent-ink)]"
              aria-label={t.common.menu}
            >
              <Menu className="size-6" strokeWidth={2.5} />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => router.back()}
              className="absolute left-3 flex size-11 items-center justify-center rounded-full bg-[var(--muted)] text-[var(--bf-accent-ink)]"
              aria-label={t.common.back}
            >
              <ArrowLeft className="size-6" strokeWidth={2.5} />
            </button>
          )}

          <Logo variant="auto" className="pointer-events-auto" />

          {!readingMode && (
            <div className="absolute right-3 flex items-center gap-0.5">
              <CartNavButton className="size-9" />
            <button
              type="button"
              onClick={() => {
                const input = document.getElementById('mobile-search-input');
                input?.focus();
              }}
              className="flex size-9 items-center justify-center text-[var(--header-fg)]"
              aria-label={t.common.search}
            >
              <Search className="size-5" />
            </button>
            </div>
          )}
        </div>

        {/* Arama — şehir header’da değil; menü / şehir çubuğundan değişir */}
        {!readingMode && (
          <div className="border-t border-[var(--header-border)] px-3 py-2">
            <form {...SAFE_FORM_PROPS} onSubmit={handleSearch} className="flex flex-1">
              <div className="relative flex flex-1 items-center">
                <Search
                  className="pointer-events-none absolute left-3 size-4 text-[var(--header-fg-muted)]"
                  aria-hidden
                />
                <input
                  id="mobile-search-input"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t.home.heroSearchPlaceholder}
                  aria-label={t.common.search}
                  className={cn(
                    'h-9 w-full rounded-full border border-[var(--header-border)] pl-9 pr-3 text-sm outline-none',
                    'bg-[var(--muted)] text-[var(--foreground)] placeholder:text-[var(--header-fg-muted)]',
                    'focus:border-primary/50 focus:ring-2 focus:ring-primary/20'
                  )}
                />
              </div>
            </form>
          </div>
        )}
      </header>

      {menuOpen && (
        <div className="fixed inset-0 z-[100]">
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setMenuOpen(false)}
            aria-hidden
          />
          <div
            className={cn(
              'absolute inset-y-0 left-0 w-[75vw] max-w-xs overflow-y-auto',
              'border-r border-[var(--border)] bg-[var(--background)] text-[var(--foreground)]'
            )}
          >
            <div className="flex items-center justify-between px-5 pt-6 pb-4">
              <Logo variant="auto" href="/" />
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                className="flex size-8 items-center justify-center rounded-full bg-[var(--muted)] text-[var(--muted-foreground)]"
                aria-label={t.common.close}
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="px-5 pb-4">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  openCityPicker();
                }}
                className="flex w-full items-center gap-3 rounded-xl border border-border bg-muted/40 px-4 py-3 text-left transition-colors hover:bg-muted"
              >
                <MapPin className="size-5 shrink-0 text-[var(--bf-accent-ink)]" />
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                    {t.filters.changeCity}
                  </p>
                  <p className="truncate text-sm font-semibold">{cityName}</p>
                </div>
              </button>
            </div>

            {!user && (
              <div className="flex gap-2 px-5 pb-5">
                <Link
                  href="/giris"
                  onClick={() => setMenuOpen(false)}
                  className="flex flex-1 items-center justify-center rounded-lg border border-[var(--border)] py-2.5 text-sm font-semibold"
                >
                  {t.nav.login}
                </Link>
                <Link
                  href="/kayit"
                  onClick={() => setMenuOpen(false)}
                  className="flex flex-1 items-center justify-center rounded-lg bg-primary py-2.5 text-sm font-bold text-primary-foreground"
                >
                  {t.nav.register}
                </Link>
              </div>
            )}

            {user && (
              <div className="px-5 pb-5">
                <div className="flex items-center gap-2 rounded-xl bg-[var(--muted)] px-4 py-3">
                  <Link
                    href="/profil"
                    onClick={() => setMenuOpen(false)}
                    className="flex min-w-0 flex-1 items-center gap-3"
                  >
                    {user.photoURL ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={user.photoURL} alt="" className="size-9 rounded-full object-cover" />
                    ) : (
                      <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-bold text-[var(--bf-accent-ink)]">
                        {user.displayName?.[0]?.toUpperCase() ?? 'U'}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{user.displayName ?? t.account.profile}</p>
                      <p className="truncate text-xs text-[var(--muted-foreground)]">{user.email}</p>
                    </div>
                  </Link>
                  <button
                    type="button"
                    onClick={handleSignOut}
                    aria-label={t.nav.logout}
                    className="flex size-9 shrink-0 items-center justify-center rounded-full text-[var(--muted-foreground)] transition-colors hover:bg-background hover:text-foreground"
                  >
                    <LogOut className="size-4" strokeWidth={1.75} />
                  </button>
                </div>
              </div>
            )}

            <div className="px-5 pb-5">
              <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-[var(--muted-foreground)]">
                {t.nav.organizer}
              </p>
              <div className="space-y-0.5">
                {user ? (
                  <>
                    <PanelExternalLink
                      path="/organizator-panel/etkinlik/yeni"
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-3 rounded-lg px-3 py-3 text-sm font-semibold text-[var(--bf-accent-ink)] transition-colors hover:bg-[var(--muted)]"
                    >
                      <Plus className="size-4 shrink-0" strokeWidth={2} />
                      {t.account.createEvent}
                    </PanelExternalLink>
                    <PanelExternalLink
                      path="/organizator-panel/baslangic"
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-3 rounded-lg px-3 py-3 text-sm font-medium transition-colors hover:bg-[var(--muted)] hover:text-[var(--bf-accent-ink)]"
                    >
                      <LayoutDashboard className="size-4 shrink-0" strokeWidth={1.75} />
                      {t.account.organizerPanel}
                    </PanelExternalLink>
                  </>
                ) : (
                  <>
                    <PanelExternalLink
                      path="/organizator-panel/giris"
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-3 rounded-lg px-3 py-3 text-sm font-semibold text-[var(--bf-accent-ink)] transition-colors hover:bg-[var(--muted)]"
                    >
                      <LayoutDashboard className="size-4 shrink-0" strokeWidth={2} />
                      {t.chrome.panelLogin}
                    </PanelExternalLink>
                    <PanelExternalLink
                      path="/organizator-panel/etkinlik/yeni"
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-3 rounded-lg px-3 py-3 text-sm font-medium transition-colors hover:bg-[var(--muted)] hover:text-[var(--bf-accent-ink)]"
                    >
                      <Plus className="size-4 shrink-0" strokeWidth={1.75} />
                      {t.account.createEvent}
                    </PanelExternalLink>
                  </>
                )}
              </div>
            </div>

            <div className="px-5">
              <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-[var(--muted-foreground)]">
                {t.nav.discover}
              </p>
              <div className="space-y-0.5">
                <Link
                  href="/feed"
                  onClick={() => setMenuOpen(false)}
                  className="flex items-center rounded-lg px-3 py-3 text-sm font-semibold text-[var(--bf-accent-ink)]"
                >
                  {t.chrome.feed}
                </Link>
                <Link
                  href="/etkinlikler"
                  onClick={() => setMenuOpen(false)}
                  className="flex items-center rounded-lg px-3 py-3 text-sm font-medium transition-colors hover:bg-[var(--muted)] hover:text-[var(--bf-accent-ink)]"
                >
                  {t.nav.allEvents}
                </Link>
              </div>
            </div>

            <div className="mt-6 px-5">
              <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-[var(--muted-foreground)]">
                {t.nav.categories}
              </p>
              <div className="space-y-0.5">
                {menuLinks.map((link) => (
                  <Link
                    key={link.slug}
                    href={link.href}
                    onClick={() => setMenuOpen(false)}
                    className="flex items-center rounded-lg px-3 py-3 text-sm font-medium transition-colors hover:bg-[var(--muted)] hover:text-[var(--bf-accent-ink)]"
                  >
                    {link.label}
                  </Link>
                ))}
                <Link
                  href="/kategoriler"
                  onClick={() => setMenuOpen(false)}
                  className="mt-1 flex items-center rounded-lg px-3 py-3 text-sm font-semibold text-[var(--bf-accent-ink)]"
                >
                  {t.common.viewAll}
                </Link>
              </div>
            </div>

            <div className="mt-6 border-t border-[var(--border)] px-5 pt-5">
              <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-[var(--muted-foreground)]">
                Görünüm
              </p>
              <ThemeSelector />
            </div>

            <div className="mt-6 border-t border-[var(--border)] px-5 pt-5 pb-8">
              <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-[var(--muted-foreground)]">
                Kurumsal
              </p>
              {corporateMobileLinks.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  onClick={() => setMenuOpen(false)}
                  className="flex items-center rounded-lg px-3 py-2.5 text-sm text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                >
                  {link.label}
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
