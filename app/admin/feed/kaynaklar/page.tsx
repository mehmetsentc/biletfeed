import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { FeedSourcesCenter } from '@/components/admin/feed-sources-center';

export const metadata = {
  title: 'Feed Kaynakları ve AI Maliyeti'
};

export default async function AdminFeedSourcesPage() {
  await enforceAdminPageAccess('/admin/feed/kaynaklar');
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Haber Kaynakları ve AI Maliyeti</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Kaynak izinleri, çalıştırma durumu, hat istatistikleri ve AI bütçesi. RSS’e erişebilmek yeniden yayın hakkı
          değildir: izin sınıfı değerlendirilmeden kaynak açılmamalıdır.
        </p>
      </div>
      <FeedSourcesCenter />
    </div>
  );
}
