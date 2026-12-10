import { BannerAdminPanel } from '@/components/admin/banner-admin-panel';
import { AdminPageHeader } from '@/components/admin/control-center/ui';
import { enforceAdminPageAccess } from '@/lib/auth/admin-api';

export default async function AdminBannersPage() {
  await enforceAdminPageAccess('/admin/bannerlar');

  return (
    <div>
      <AdminPageHeader
        eyebrow="İçerik Yönetimi"
        title="Bannerlar"
        description="Ana sayfadaki öne çıkan bannerlar: şehir seçimi, sabit öne çıkarma ve mobil / tablet / masaüstü görselleri."
      />
      <BannerAdminPanel />
    </div>
  );
}
