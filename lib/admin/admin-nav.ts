import type { LucideIcon } from 'lucide-react';
import {
  Activity,
  BarChart3,
  Building2,
  Calendar,
  Clock,
  CreditCard,
  FileText,
  Image,
  Inbox,
  LayoutDashboard,
  LayoutGrid,
  LifeBuoy,
  MapPin,
  Rss,
  RotateCcw,
  Settings,
  Shield,
  ShoppingCart,
  Ticket,
  Users,
  UsersRound,
  Webhook
} from 'lucide-react';
import {
  hasAdminPermission,
  type AdminAccessContext,
  type AdminPermission
} from '@/lib/auth/admin-permissions';

/**
 * BiletFeed Admin Control Center — bilgi mimarisi (saf; client + server).
 *
 * Yalnız gerçekten var olan admin sayfaları menüde yer alır. Hedef mimarideki
 * henüz backend'i olmayan modüller (ör. Şirket Doğrulama, Oturumlar,
 * Kampanyalar) burada YOKTUR; tamamlanmış gibi gösterilmez.
 *
 * Yetki: her öğe ya mevcut bir AdminPermission anahtarına ya da yalnız süper
 * admine bağlıdır. Menü görünürlüğü yalnız kolaylıktır; asıl koruma her
 * sayfadaki enforceAdminPageAccess / enforceSuperAdminPageAccess çağrısıdır.
 */

export interface AdminNavItem {
  /** /admin ile başlayan iç yol */
  href: string;
  label: string;
  icon: LucideIcon;
  /** Gerekli yetki; superAdminOnly ise yok sayılır */
  permission?: AdminPermission;
  superAdminOnly?: boolean;
  /** Arama için ek anahtar kelimeler */
  keywords?: string[];
}

export interface AdminNavGroup {
  id: string;
  label: string;
  items: AdminNavItem[];
}

export const ADMIN_NAV_GROUPS: AdminNavGroup[] = [
  {
    id: 'kontrol',
    label: 'Kontrol Merkezi',
    items: [
      { href: '/admin', label: 'Genel Bakış', icon: LayoutDashboard, permission: 'dashboard', keywords: ['dashboard', 'özet'] },
      { href: '/admin/islem-merkezi', label: 'İşlem Merkezi', icon: Inbox, permission: 'dashboard', keywords: ['action center', 'bekleyen', 'onay', 'görev'] },
      { href: '/admin/analitik', label: 'Platform Analitiği', icon: BarChart3, permission: 'analytics.view', keywords: ['trafik', 'istatistik'] },
      { href: '/admin/sistem-durumu', label: 'Sistem Durumu', icon: Activity, permission: 'settings.manage', keywords: ['sağlık', 'entegrasyon', 'health', 'cron'] }
    ]
  },
  {
    id: 'etkinlik',
    label: 'Etkinlik Yönetimi',
    items: [
      { href: '/admin/etkinlikler', label: 'Tüm Etkinlikler', icon: Calendar, permission: 'events.view', keywords: ['etkinlik', 'düzenle'] },
      { href: '/admin/etkinlik-onay', label: 'Onay Bekleyenler', icon: Clock, permission: 'events.approve', keywords: ['onay', 'pending'] },
      { href: '/admin/kategoriler', label: 'Kategoriler', icon: LayoutGrid, permission: 'categories.manage' },
      { href: '/admin/sehirler', label: 'Şehirler', icon: MapPin, permission: 'cities.manage' },
      { href: '/admin/mekanlar', label: 'Mekânlar', icon: Building2, permission: 'venues.manage', keywords: ['mekan', 'salon'] }
    ]
  },
  {
    id: 'organizator',
    label: 'Organizatörler',
    items: [
      { href: '/admin/organizatorler', label: 'Organizatörler', icon: UsersRound, permission: 'organizers.view', keywords: ['başvuru', 'komisyon'] }
    ]
  },
  {
    id: 'kullanici',
    label: 'Kullanıcılar ve Güvenlik',
    items: [
      { href: '/admin/kullanicilar', label: 'Kullanıcılar', icon: Users, permission: 'users.view', keywords: ['üye', 'hesap'] },
      { href: '/admin/yoneticiler', label: 'Yöneticiler ve Yetkiler', icon: Shield, superAdminOnly: true, keywords: ['rol', 'yetki', 'admin'] }
    ]
  },
  {
    id: 'biletleme',
    label: 'Biletleme',
    items: [
      { href: '/admin/siparisler', label: 'Siparişler', icon: ShoppingCart, permission: 'orders.view', keywords: ['order'] },
      { href: '/admin/biletler', label: 'Biletler', icon: Ticket, permission: 'tickets.view', keywords: ['bilet kodu', 'qr'] },
      { href: '/admin/iade-islemleri', label: 'İade İncelemeleri', icon: RotateCcw, permission: 'orders.refund', keywords: ['iade', 'refund'] },
      { href: '/admin/islemler', label: 'Ödeme İşlemleri', icon: CreditCard, permission: 'transactions.view', keywords: ['işlem', 'transaction'] }
    ]
  },
  {
    id: 'finans',
    label: 'Finans ve Muhasebe',
    items: [
      { href: '/admin/muhasebe', label: 'Muhasebe ve Hakedişler', icon: FileText, permission: 'accounting.view', keywords: ['hakediş', 'fatura', 'komisyon', 'mutabakat'] }
    ]
  },
  {
    id: 'icerik',
    label: 'İçerik Yönetimi',
    items: [
      { href: '/admin/feed', label: 'BiletFeed Feed', icon: Rss, permission: 'feed.view', keywords: ['haber', 'dergi', 'içerik'] },
      { href: '/admin/feed/kaynaklar', label: 'Feed Kaynakları', icon: Webhook, permission: 'feed.view', keywords: ['kaynak', 'rss'] },
      { href: '/admin/bannerlar', label: 'Bannerlar', icon: Image, permission: 'banners.manage', keywords: ['ana sayfa', 'slider'] }
    ]
  },
  {
    id: 'platform',
    label: 'Platform Yönetimi',
    items: [
      { href: '/admin/destek', label: 'Destek Talepleri', icon: LifeBuoy, superAdminOnly: true, keywords: ['destek', 'ticket', 'talep'] },
      { href: '/admin/ayarlar', label: 'Sistem Ayarları', icon: Settings, permission: 'settings.manage', keywords: ['ayar', 'komisyon oranı'] }
    ]
  }
];

/** Menüdeki bütün öğeler (düz liste). */
export function allAdminNavItems(): AdminNavItem[] {
  return ADMIN_NAV_GROUPS.flatMap((g) => g.items);
}

export function canSeeAdminNavItem(
  access: Pick<AdminAccessContext, 'isSuperAdmin' | 'permissions'> | null | undefined,
  item: AdminNavItem
): boolean {
  if (!access) return false;
  if (item.superAdminOnly) return access.isSuperAdmin;
  if (!item.permission) return access.isSuperAdmin;
  return hasAdminPermission(access as AdminAccessContext, item.permission);
}

/** Yetkiye göre süzülmüş gruplar; boş gruplar çıkarılır. */
export function visibleAdminNavGroups(
  access: Pick<AdminAccessContext, 'isSuperAdmin' | 'permissions'> | null | undefined
): AdminNavGroup[] {
  return ADMIN_NAV_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((item) => canSeeAdminNavItem(access, item))
  })).filter((g) => g.items.length > 0);
}

/** /admin ön ekini ve sondaki eğik çizgiyi atarak karşılaştırma için normalleştirir. */
function canonical(path: string): string {
  const clean = (path.split(/[?#]/)[0] || '/').replace(/\/+$/, '') || '/';
  const withAdmin = clean === '/' ? '/admin' : clean.startsWith('/admin') ? clean : `/admin${clean}`;
  return withAdmin;
}

/**
 * Etkin menü öğesi: en uzun eşleşen yol kazanır (ör. /admin/feed/kaynaklar,
 * /admin/feed'i değil kendisini işaretler). Genel Bakış yalnız kendisinde.
 * Admin alt alanında yollar /admin önekisiz gelir; ikisi de desteklenir.
 */
export function findActiveAdminNavItem(
  pathname: string | null | undefined,
  items: AdminNavItem[] = allAdminNavItems()
): AdminNavItem | null {
  if (!pathname) return null;
  const current = canonical(pathname);
  let best: AdminNavItem | null = null;
  for (const item of items) {
    const target = canonical(item.href);
    const match =
      current === target || (target !== '/admin' && current.startsWith(`${target}/`));
    if (match && (!best || target.length > canonical(best.href).length)) best = item;
  }
  return best;
}

export interface AdminBreadcrumb {
  label: string;
  href?: string;
}

/** Üst bilgi çubuğu için: Admin › Grup › Sayfa (› Detay). */
export function adminBreadcrumbs(pathname: string | null | undefined): AdminBreadcrumb[] {
  const active = findActiveAdminNavItem(pathname);
  if (!active) return [{ label: 'Admin', href: '/admin' }];
  const group = ADMIN_NAV_GROUPS.find((g) => g.items.includes(active));
  const crumbs: AdminBreadcrumb[] = [];
  if (group && active.href !== '/admin' && group.label !== active.label) crumbs.push({ label: group.label });
  crumbs.push({ label: active.label, href: active.href });
  if (pathname && canonical(pathname) !== canonical(active.href)) {
    crumbs.push({ label: 'Detay' });
  }
  return crumbs;
}

/** Merkezi arama: menü öğelerinde etiket, grup ve anahtar kelimeye göre süzer. */
export function searchAdminNav(groups: AdminNavGroup[], query: string, limit = 8) {
  const q = query.trim().toLocaleLowerCase('tr-TR');
  const out: Array<{ item: AdminNavItem; group: string }> = [];
  for (const g of groups) {
    for (const item of g.items) {
      const hay = [item.label, g.label, ...(item.keywords ?? [])]
        .join(' ')
        .toLocaleLowerCase('tr-TR');
      if (!q || hay.includes(q)) out.push({ item, group: g.label });
    }
  }
  return out.slice(0, limit);
}

