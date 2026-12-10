import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { AdminPageHeader } from '@/components/admin/control-center/ui';
import { FeedAdminDashboard } from '@/components/admin/feed-admin-dashboard';
import { FeedReviewCenter } from '@/components/admin/feed-review-center';
import { listFeedCategoriesForAdmin } from '@/lib/services/feed';
import { resolveAutoPublishPolicy } from '@/lib/feed/publish-policy';

export const metadata = {
  title: 'Feed Yönetimi'
};

export default async function AdminFeedPage() {
  await enforceAdminPageAccess('/admin/feed');
  const categories = await listFeedCategoriesForAdmin().catch(() => []);
  // Yalnız okunur: koruma değiştirilmez, durum gösterilir.
  const autoPublish = resolveAutoPublishPolicy();
  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="İçerik Yönetimi"
        title="BiletFeed Feed"
        description={`Haberler, taslaklar, inceleme kuyruğu, yayındaki ve reddedilen içerikler. ${autoPublish.enabled ? 'Otomatik yayın bu ortamda açık (opt-in).' : 'Otomatik yayın kapalı; yayın editör onayı ister.'}`}
      />
      <FeedReviewCenter categories={categories.map((c) => ({ id: c.id, name: c.name }))} />
      <FeedAdminDashboard />
    </div>
  );
}
