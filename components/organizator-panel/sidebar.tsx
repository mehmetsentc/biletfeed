'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Building2,
  Calendar,
  ChevronsLeft,
  ChevronsRight,
  HelpCircle,
  Home,
  MapPin,
  MessageCircle,
  MessageSquareText,
  Plus,
  ScanLine,
  Send,
  Settings,
  ShoppingBag,
  Tag,
  Ticket,
  Wallet,
  type LucideIcon
} from 'lucide-react';
import { Logo } from '@/components/brand/logo';
import { cn } from '@/lib/utils';
import { isPanelNavActive, panelNavHref } from '@/lib/organizer/panel-nav';

export const ORGANIZATOR_BRAND = 'Biletfeed Organizatör';
/** Ürün alanı adı — Biletfeed markası altında, ayrı marka değil */
export const ORGANIZER_STUDIO_NAME = 'Organizer Studio';

type NavItem = { href: string; label: string; icon: LucideIcon };
type NavGroup = { id: string; label: string; items: NavItem[] };

/**
 * Menü yalnız panelde gerçekten var olan route'ları içerir. Hedef bilgi
 * mimarisindeki Takvim, Kampanyalar, Hakedişler, Faturalar, Raporlar ve
 * Güvenlik modüllerinin panel sayfası henüz yok; tamamlanmış gibi
 * gösterilmezler (docs: FAZ 2 raporu "Kalan eksikler").
 */
export const ORGANIZER_NAV_GROUPS: NavGroup[] = [
  {
    id: 'workspace',
    label: 'Çalışma alanı',
    items: [
      { href: '/organizator-panel/baslangic', label: 'Genel Bakış', icon: Home },
      { href: '/organizator-panel/etkinlikler', label: 'Etkinliklerim', icon: Calendar }
    ]
  },
  {
    id: 'operations',
    label: 'Biletleme ve operasyon',
    items: [
      { href: '/organizator-panel/siparisler', label: 'Siparişler', icon: ShoppingBag },
      { href: '/organizator-panel/finans', label: 'Finansal Özet', icon: Wallet },
      { href: '/organizator-panel/biletler', label: 'Biletler ve Katılımcılar', icon: Ticket },
      { href: '/organizator-panel/davetiyeler', label: 'Davetiyeler', icon: Send },
      { href: '/organizator-panel/tarayici', label: 'QR Giriş Kontrolü', icon: ScanLine },
      { href: '/organizator-panel/mekanlar', label: 'Mekanlar', icon: MapPin }
    ]
  },
  {
    id: 'marketing',
    label: 'Pazarlama',
    items: [
      { href: '/organizator-panel/kuponlar', label: 'Kuponlar', icon: Tag },
      { href: '/organizator-panel/moderasyon', label: 'Yorumlar', icon: MessageSquareText }
    ]
  },
  {
    id: 'admin',
    label: 'Yönetim',
    items: [
      { href: '/organizator-panel/organizasyon', label: 'Şirket ve Profil', icon: Building2 },
      { href: '/organizator-panel/ayarlar', label: 'Ayarlar', icon: Settings },
      { href: '/organizator-panel/iletisim', label: 'İletişim', icon: MessageCircle },
      { href: '/organizator-panel/yardim', label: 'Destek', icon: HelpCircle }
    ]
  }
];

export function OrganizatorSidebar({
  organizationName,
  className,
  onPanelHost = false,
  headerSlot,
  collapsed = false,
  onToggleCollapsed
}: {
  organizationName: string;
  className?: string;
  /** Panel alt alanında temiz yollar (yönlendirme turu olmadan) */
  onPanelHost?: boolean;
  /** Mobil çekmecede kapat düğmesi gibi ek başlık öğesi */
  headerSlot?: React.ReactNode;
  /** Masaüstü: yalnız ikonlar */
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
}) {
  const pathname = usePathname();
  const href = (route: string) => panelNavHref(route, onPanelHost);

  return (
    <aside
      data-collapsed={collapsed ? 'true' : undefined}
      className={cn(
        'bg-organizer-sidebar text-organizer-chrome flex shrink-0 flex-col border-r border-white/10 transition-[width] duration-200 motion-reduce:transition-none',
        collapsed ? 'w-[4.5rem]' : 'w-[17.5rem]',
        className
      )}
    >
      <div className={cn('border-b border-white/10', collapsed ? 'p-2' : 'p-4')}>
        {collapsed ? (
          <Link
            href={href('/organizator-panel/baslangic')}
            className="mx-auto flex size-11 items-center justify-center rounded-xl bg-primary text-sm font-black text-primary-foreground outline-none focus-visible:shadow-[var(--shadow-focus)]"
            aria-label={`${ORGANIZER_STUDIO_NAME} — Genel Bakış`}
            title={ORGANIZER_STUDIO_NAME}
          >
            BF
          </Link>
        ) : (
          <>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <Logo
                  href={href('/organizator-panel/baslangic')}
                  variant="on-dark"
                  className="max-w-[150px]"
                />
                <p className="mt-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-organizer-chrome-muted">
                  {ORGANIZER_STUDIO_NAME}
                </p>
              </div>
              {headerSlot}
            </div>
            {/* Tek organizasyon: bilgi amaçlı. Organizasyonlar arası geçiş
                altyapısı yok (bir kullanıcı = bir organizatör). */}
            <p className="mt-4 flex w-full items-center gap-2 rounded-xl bg-white/5 px-3 py-2.5 text-sm font-medium text-white">
              <Building2 className="size-4 shrink-0 opacity-70" aria-hidden />
              <span className="sr-only">Organizasyon: </span>
              <span className="truncate" title={organizationName}>
                {organizationName}
              </span>
            </p>
          </>
        )}
        <Link
          href={href('/organizator-panel/etkinlik/yeni')}
          className={cn(
            'mt-3 flex h-11 items-center justify-center gap-2 rounded-xl bg-primary text-sm font-semibold text-primary-foreground outline-none transition-colors hover:bg-[var(--bf-neon-pressed)] focus-visible:shadow-[var(--shadow-focus)]',
            collapsed ? 'mx-auto w-11' : 'w-full'
          )}
          aria-label={collapsed ? 'Etkinlik Oluştur' : undefined}
          title={collapsed ? 'Etkinlik Oluştur' : undefined}
        >
          <Plus className="size-4" strokeWidth={2.25} aria-hidden />
          {!collapsed && 'Etkinlik Oluştur'}
        </Link>
      </div>

      <nav
        aria-label="Organizer Studio menüsü"
        className={cn('flex-1 overflow-y-auto', collapsed ? 'space-y-3 p-2' : 'space-y-5 p-3')}
      >
        {ORGANIZER_NAV_GROUPS.map((group) => (
          <div key={group.id} role="group" aria-labelledby={`nav-group-${group.id}`}>
            <p
              id={`nav-group-${group.id}`}
              className={cn(
                'mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-organizer-chrome-muted',
                collapsed && 'sr-only'
              )}
            >
              {group.label}
            </p>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const active = isPanelNavActive(pathname, item.href);
                const Icon = item.icon;
                return (
                  <li key={item.href}>
                    <Link
                      href={href(item.href)}
                      aria-current={active ? 'page' : undefined}
                      title={collapsed ? item.label : undefined}
                      className={cn(
                        'relative flex min-h-11 items-center gap-3 rounded-xl text-sm font-medium outline-none transition-colors focus-visible:shadow-[var(--shadow-focus)]',
                        collapsed ? 'justify-center px-0' : 'px-3',
                        active
                          ? 'bg-white/10 text-white before:absolute before:inset-y-2 before:left-0 before:w-1 before:rounded-full before:bg-primary'
                          : 'text-organizer-chrome hover:bg-[var(--organizer-sidebar-hover)] hover:text-white'
                      )}
                    >
                      <Icon
                        className={cn('size-[18px] shrink-0', active && 'text-primary')}
                        strokeWidth={2}
                        aria-hidden
                      />
                      <span className={cn(collapsed && 'sr-only')}>{item.label}</span>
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
        {!collapsed && <span>© BiletFeed {new Date().getFullYear()}</span>}
        {onToggleCollapsed && (
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Menüyü genişlet' : 'Menüyü daralt'}
            title={collapsed ? 'Menüyü genişlet' : 'Menüyü daralt'}
            className="inline-flex size-11 items-center justify-center rounded-xl text-organizer-chrome outline-none hover:bg-[var(--organizer-sidebar-hover)] hover:text-white focus-visible:shadow-[var(--shadow-focus)]"
          >
            {collapsed ? (
              <ChevronsRight className="size-4" aria-hidden />
            ) : (
              <ChevronsLeft className="size-4" aria-hidden />
            )}
          </button>
        )}
      </div>
    </aside>
  );
}
