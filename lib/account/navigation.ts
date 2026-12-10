import type { LucideIcon } from 'lucide-react';
import {
  Bell,
  Bookmark,
  Calendar,
  Heart,
  IdCard,
  LifeBuoy,
  Mail,
  Receipt,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Star,
  Ticket,
  User,
  UserCheck
} from 'lucide-react';
import { isEventJoyEnabled } from '@/lib/config/features';
import type { TranslationKeys } from '@/lib/i18n';

export type AccountMenuItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  isActive?: (pathname: string) => boolean;
  /** Sadece kullanıcı hesabında göster */
  userOnly?: boolean;
  /** Bu path öneklerinde menü öğesini gizle */
  hideOnPathPrefixes?: string[];
};

export type AccountMenuGroup = {
  /** Grup başlığı (ETKİNLİKLERİM, HESABIM, GÜVENLİK) */
  title?: string;
  items: AccountMenuItem[];
};

export function getAccountMenuGroups(t: TranslationKeys): AccountMenuGroup[] {
  return [
    {
      title: 'Etkinliklerim',
      items: [
        {
          href: '/biletlerim',
          label: t.account.myTickets,
          icon: Ticket,
          isActive: (p) => p.startsWith('/biletlerim')
        },
        {
          href: '/siparislerim',
          label: 'Siparişlerim',
          icon: Receipt,
          isActive: (p) => p.startsWith('/siparislerim')
        },
        {
          href: '/favorilerim',
          label: t.account.favorites,
          icon: Heart,
          isActive: (p) => p === '/favorilerim'
        },
        {
          href: '/profil/kayitlar',
          label: 'Kaydedilen Haberler',
          icon: Bookmark,
          isActive: (p) => p === '/profil/kayitlar'
        },
        {
          href: '/takip-ettiklerim',
          label: 'Takip Ettiklerim',
          icon: UserCheck,
          isActive: (p) => p === '/takip-ettiklerim'
        },
        {
          href: '/degerlendirmelerim',
          label: t.account.reviews,
          icon: Star,
          isActive: (p) => p === '/degerlendirmelerim'
        },
        {
          href: '/sepet',
          label: 'Bilet Sepeti',
          icon: ShoppingBag,
          isActive: (p) => p.startsWith('/sepet')
        },
        ...(isEventJoyEnabled
          ? [
              {
                href: '/eventjoy/panel',
                label: 'Event Joy Panel',
                icon: Calendar,
                userOnly: true,
                hideOnPathPrefixes: ['/profil/bilgilerim', '/organizator-panel'],
                isActive: (p: string) => p.startsWith('/eventjoy')
              }
            ]
          : [])
      ]
    },
    {
      title: 'Hesabım',
      items: [
        {
          href: '/profil',
          label: t.account.profile,
          icon: User,
          isActive: (p) => p === '/profil'
        },
        {
          href: '/profil/bilgilerim',
          label: 'Kişisel Bilgilerim',
          icon: IdCard,
          isActive: (p) => p === '/profil/bilgilerim' || p === '/profil/duzenle'
        },
        {
          href: '/bildirimler',
          label: t.account.notifications,
          icon: Bell,
          isActive: (p) => p === '/bildirimler'
        },
        {
          href: '/profil/ayarlar',
          label: 'Bildirim Tercihleri',
          icon: Settings,
          isActive: (p) => p === '/profil/ayarlar'
        }
      ]
    },
    {
      title: 'Güvenlik',
      items: [
        {
          href: '/profil/email',
          label: 'E-posta',
          icon: Mail,
          isActive: (p) => p === '/profil/email'
        },
        {
          href: '/profil/guvenlik',
          label: 'Şifre ve Oturumlar',
          icon: ShieldCheck,
          isActive: (p) => p === '/profil/guvenlik' || p === '/profil/sifre'
        }
      ]
    }
  ];
}

/** Mobil hesap sekmeleri — yalnız sık kullanılanlar; tam liste menüde. */
export const ACCOUNT_MOBILE_QUICK_LINKS: { href: string; label: string }[] = [
  { href: '/profil', label: 'Özet' },
  { href: '/biletlerim', label: 'Biletlerim' },
  { href: '/siparislerim', label: 'Siparişler' },
  { href: '/favorilerim', label: 'Favoriler' },
  { href: '/profil/kayitlar', label: 'Kayıtlar' },
  { href: '/takip-ettiklerim', label: 'Takip' },
  { href: '/bildirimler', label: 'Bildirimler' },
  { href: '/profil/bilgilerim', label: 'Bilgilerim' },
  { href: '/profil/guvenlik', label: 'Güvenlik' },
  { href: '/profil/destek', label: 'Destek' }
];

export function getAccountYardimMenuItem(t: TranslationKeys): AccountMenuItem {
  return {
    href: '/profil/destek',
    label: 'Destek Merkezi',
    icon: LifeBuoy,
    isActive: (p) =>
      p === '/profil/destek' || p === '/yardim' || p === '/iletisim' || p === '/sss'
  };
}

export function isAccountAreaActive(pathname: string): boolean {
  return (
    pathname.startsWith('/profil') ||
    pathname.startsWith('/sepet') ||
    pathname.startsWith('/biletlerim') ||
    pathname.startsWith('/siparislerim') ||
    pathname === '/takip-ettiklerim' ||
    pathname === '/favorilerim' ||
    pathname === '/degerlendirmelerim' ||
    pathname === '/profil/destek' ||
    pathname === '/bildirimler' ||
    pathname.startsWith('/yardim') ||
    pathname.startsWith('/organizator-panel') ||
    (isEventJoyEnabled && pathname.startsWith('/eventjoy'))
  );
}
