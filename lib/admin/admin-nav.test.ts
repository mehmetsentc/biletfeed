import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import {
  ADMIN_NAV_GROUPS,
  adminBreadcrumbs,
  allAdminNavItems,
  findActiveAdminNavItem,
  searchAdminNav,
  visibleAdminNavGroups
} from './admin-nav';
import { ADMIN_NAV_PERMISSIONS, resolveAdminPathPermission } from '@/lib/auth/admin-permissions';

const pageFile = (href: string) =>
  href === '/admin' ? 'app/admin/page.tsx' : `app${href}/page.tsx`;

describe('admin menü bilgi mimarisi', () => {
  it('her menü öğesinin gerçek bir sayfası var (kırık bağlantı yok)', () => {
    for (const item of allAdminNavItems()) {
      expect(existsSync(pageFile(item.href)), item.href).toBe(true);
    }
  });

  it('her öğe ya yetkiye ya da yalnız süper admine bağlı', () => {
    for (const item of allAdminNavItems()) {
      expect(Boolean(item.permission) || item.superAdminOnly === true, item.href).toBe(true);
    }
  });

  it('menü yetkisi sayfa koruma yetkisiyle aynı', () => {
    for (const item of allAdminNavItems()) {
      if (item.superAdminOnly) continue;
      expect(resolveAdminPathPermission(item.href), item.href).toBe(item.permission);
    }
  });

  it('yeni sayfalar yetki haritasında', () => {
    expect(ADMIN_NAV_PERMISSIONS['/admin/islem-merkezi']).toBe('dashboard');
    expect(ADMIN_NAV_PERMISSIONS['/admin/sistem-durumu']).toBe('settings.manage');
  });

  it('feed alt sayfaları feed.view ister (önceden yetkisiz açılıyordu)', () => {
    expect(resolveAdminPathPermission('/admin/feed/kaynaklar')).toBe('feed.view');
    expect(resolveAdminPathPermission('/admin/feed/yeni')).toBe('feed.view');
    expect(resolveAdminPathPermission('/admin/feed/abc')).toBe('feed.view');
  });

  it('aynı href iki kez yok', () => {
    const hrefs = allAdminNavItems().map((i) => i.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });
});

describe('yetkiye göre görünürlük', () => {
  it('normal admin yalnız yetkili öğeleri görür, süper admin öğelerini görmez', () => {
    const groups = visibleAdminNavGroups({ isSuperAdmin: false, permissions: ['feed.view'] });
    const hrefs = groups.flatMap((g) => g.items.map((i) => i.href));
    expect(hrefs).toEqual(['/admin/feed', '/admin/feed/kaynaklar']);
    expect(groups.map((g) => g.id)).toEqual(['icerik']);
  });

  it('süper admin her şeyi görür', () => {
    const count = visibleAdminNavGroups({ isSuperAdmin: true, permissions: [] }).flatMap((g) => g.items).length;
    expect(count).toBe(allAdminNavItems().length);
  });

  it('erişim yoksa hiçbir şey görünmez', () => {
    expect(visibleAdminNavGroups(null)).toEqual([]);
  });
});

describe('etkin sayfa ve breadcrumb', () => {
  it('en uzun eşleşme kazanır', () => {
    expect(findActiveAdminNavItem('/admin/feed/kaynaklar')?.href).toBe('/admin/feed/kaynaklar');
    expect(findActiveAdminNavItem('/admin/feed/123')?.href).toBe('/admin/feed');
  });
  it('admin alt alanındaki önekisiz yollar da çalışır', () => {
    expect(findActiveAdminNavItem('/etkinlikler/abc')?.href).toBe('/admin/etkinlikler');
    expect(findActiveAdminNavItem('/')?.href).toBe('/admin');
  });
  it('Genel Bakış alt sayfalarda etkin değil', () => {
    expect(findActiveAdminNavItem('/admin/bilinmeyen')).toBeNull();
  });
  it('breadcrumb grup › sayfa › detay', () => {
    expect(adminBreadcrumbs('/admin/etkinlikler/abc').map((c) => c.label)).toEqual([
      'Etkinlik Yönetimi',
      'Tüm Etkinlikler',
      'Detay'
    ]);
    expect(adminBreadcrumbs('/admin').map((c) => c.label)).toEqual(['Genel Bakış']);
    // Grup adı sayfa adıyla aynıysa tekrar edilmez
    expect(adminBreadcrumbs('/admin/organizatorler').map((c) => c.label)).toEqual(['Organizatörler']);
  });
  it('arama Türkçe büyük/küçük harften bağımsız', () => {
    const r = searchAdminNav(ADMIN_NAV_GROUPS, 'İADE');
    expect(r[0]?.item.href).toBe('/admin/iade-islemleri');
  });
});
