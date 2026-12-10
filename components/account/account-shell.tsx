'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { AccountSidebar } from '@/components/account/account-sidebar';
import { ACCOUNT_MOBILE_QUICK_LINKS } from '@/lib/account/navigation';
import { cn } from '@/lib/utils';

function isQuickActive(href: string, pathname: string): boolean {
  if (href === '/profil') return pathname === '/profil';
  if (href === '/profil/guvenlik') return pathname === '/profil/guvenlik' || pathname === '/profil/email' || pathname === '/profil/sifre';
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * Kullanıcı hesabı kabuğu. Masaüstü: gruplu yan menü. Mobil: içerikle
 * birlikte kayan yatay hızlı sekmeler (sabit değil; sitenin alt menüsüyle
 * çakışmaz). Tam menü başlıktaki hesap menüsünde de var.
 */
export function AccountShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const activeRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [pathname]);

  return (
    <div className="container mx-auto grid gap-6 px-4 py-5 md:py-8 lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-8 lg:py-10">
      <div className="hidden lg:block">
        <AccountSidebar />
      </div>
      {/* Sitenin <main> öğesi zaten sarıyor; ikinci main landmark olmasın. */}
      <div id="hesap-icerik" className="min-w-0">
        <nav aria-label="Hesap bölümleri" className="-mx-4 mb-5 overflow-x-auto px-4 lg:hidden">
          <ul className="flex w-max gap-2">
            {ACCOUNT_MOBILE_QUICK_LINKS.map((item) => {
              const active = isQuickActive(item.href, pathname);
              return (
                <li key={item.href}>
                  <Link
                    ref={active ? activeRef : undefined}
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'inline-flex min-h-10 items-center rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]',
                      active
                        ? 'border-foreground bg-foreground text-background'
                        : 'border-border bg-card text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        {children}
      </div>
    </div>
  );
}
