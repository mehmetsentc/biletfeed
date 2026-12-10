import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { AdminPageHeader } from '@/components/admin/control-center/ui';
import { FeedSourcesCenter } from '@/components/admin/feed-sources-center';

export const metadata = {
  title: 'Feed Kaynakları ve AI Maliyeti'
};

export default async function AdminFeedSourcesPage() {
  await enforceAdminPageAccess('/admin/feed/kaynaklar');
  return (
    <div>
      <AdminPageHeader
        eyebrow="İçerik Yönetimi"
        title="Haber Kaynakları ve AI Maliyeti"
        description="Kaynak izinleri, çalıştırma durumu, hat istatistikleri ve AI bütçesi. RSS’e erişebilmek yeniden yayın hakkı değildir: izin sınıfı değerlendirilmeden kaynak açılmamalıdır."
      />
      <FeedSourcesCenter />
    </div>
  );
}
