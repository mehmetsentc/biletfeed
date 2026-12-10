'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMemo } from 'react';
import {
  Building2,
  Calendar,
  HelpCircle,
  Home,
  MapPin,
  MessageCircle,
  Plus,
  ScanLine,
  Send,
  Settings,
  ShoppingBag,
  Sparkles,
  Star,
  Tag,
  Ticket,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Logo } from '@/components/brand/logo';
import { useTranslations } from '@/components/providers';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { isPanelNavActive, panelNavHref } from '@/lib/organizer/panel-nav';

export const ORGANIZATOR_BRAND = 'Biletfeed Organizatör';

type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  external?: boolean;
};

export function OrganizatorSidebar({
  organizationName,
  className,
  onPanelHost = false,
  headerSlot,
}: {
  organizationName: string;
  className?: string;
  /** Panel alt alanında temiz yollar (yönlendirme turu olmadan) */
  onPanelHost?: boolean;
  /** Mobil çekmecede kapat düğmesi gibi ek başlık öğesi */
  headerSlot?: React.ReactNode;
}) {
  const pathname = usePathname();
  const t = useTranslations();
  const navItems = useMemo(
    (): NavItem[] => [
      { href: '/organizator-panel/baslangic', label: t.organizerNav.overview, icon: Home },
      { href: '/organizator-panel/etkinlikler', label: t.organizerNav.events, icon: Calendar },
      {
        href: '/organizator-panel/tarayici',
        label: t.organizerNav.scanner,
        icon: ScanLine
      },
      { href: '/organizator-panel/siparisler', label: t.organizerNav.sales, icon: ShoppingBag },
      { href: '/organizator-panel/biletler', label: t.organizerNav.tickets, icon: Ticket },
      { href: '/organizator-panel/davetiyeler', label: t.organizerNav.invitations, icon: Send },
      { href: '/organizator-panel/kuponlar', label: t.organizerNav.coupons, icon: Tag },
      { href: '/organizator-panel/organizasyon', label: t.organizerNav.organization, icon: Star },
      { href: '/organizator-panel/mekanlar', label: t.organizerNav.venues, icon: MapPin },
      { href: '/organizator-panel/moderasyon', label: t.organizerNav.moderation, icon: Sparkles },
      { href: '/organizator-panel/iletisim', label: t.organizerNav.contact, icon: MessageCircle },
      { href: '/organizator-panel/yardim', label: t.organizerNav.help, icon: HelpCircle },
      { href: '/organizator-panel/ayarlar', label: t.organizerNav.settings, icon: Settings },
    ],
    [t]
  );

  return (
    <aside
      className={cn(
        'bg-organizer-sidebar text-organizer-chrome flex w-[17.5rem] shrink-0 flex-col border-r border-white/10',
        className
      )}
    >
      <div className="border-b border-white/10 p-4">
        <div className="mb-4 flex items-start justify-between gap-2">
          <Logo
            href={panelNavHref('/organizator-panel/baslangic', onPanelHost)}
            variant="on-dark"
            className="max-w-[160px]"
          />
          {headerSlot}
        </div>
        <p className="text-[10px] font-semibold uppercase tracking-widest text-organizer-chrome-muted">
          {t.organizerNav.organization}
        </p>
        {/* Tek organizasyon: bilgi amaçlı (tıklanabilir görünüm yanıltıcıydı) */}
        <p className="mt-2 flex w-full items-center gap-2 rounded-xl bg-white/5 px-3 py-2.5 text-sm font-medium text-white">
          <Building2 className="size-4 shrink-0 opacity-70" aria-hidden />
          <span className="truncate" title={organizationName}>
            {organizationName}
          </span>
        </p>
        <Button
          asChild
          className="mt-3 h-10 w-full gap-2 bg-primary font-semibold text-primary-foreground shadow-sm hover:bg-primary/90"
        >
          <Link href={panelNavHref('/organizator-panel/etkinlik/yeni', onPanelHost)}>
            <Plus className="size-4" strokeWidth={2} aria-hidden />
            {t.organizerNav.newEvent}
          </Link>
        </Button>
      </div>

      <nav aria-label="Organizatör paneli" className="flex-1 space-y-1 overflow-y-auto p-3">
        {navItems.map((item) => {
          const active = isPanelNavActive(pathname, item.href);

          const linkClassName = cn(
            'flex min-h-11 items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium outline-none transition-colors focus-visible:shadow-[var(--shadow-focus)]',
            active
              ? 'bg-primary text-primary-foreground shadow-sm'
              : 'text-organizer-chrome hover:bg-[var(--organizer-sidebar-hover)] hover:text-white'
          );

          const Icon = item.icon;

          if (item.external) {
            return (
              <a
                key={item.href}
                href={item.href}
                className={linkClassName}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Icon className="size-[18px] shrink-0" strokeWidth={2} aria-hidden />
                {item.label}
              </a>
            );
          }

          return (
            <Link
              key={item.href}
              href={panelNavHref(item.href, onPanelHost)}
              className={linkClassName}
              aria-current={active ? 'page' : undefined}
            >
              <Icon className="size-[18px] shrink-0" strokeWidth={2} aria-hidden />
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-white/10 p-4 text-[11px] text-organizer-chrome-muted">
        © BiletFeed {new Date().getFullYear()}
      </div>
    </aside>
  );
}
