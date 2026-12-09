import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { FeedAdminDashboard } from '@/components/admin/feed-admin-dashboard';
import { FeedReviewCenter } from '@/components/admin/feed-review-center';
import { listFeedCategoriesForAdmin } from '@/lib/services/feed';

export const metadata = {
  title: 'Feed Yönetimi'
};

export default async function AdminFeedPage() {
  await enforceAdminPageAccess('/admin/feed');
  const categories = await listFeedCategoriesForAdmin().catch(() => []);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Feed Yönetimi</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Haber oluşturma, görsel/video yükleme, AI kuyruğu ve yayın
        </p>
      </div>
      <FeedReviewCenter categories={categories.map((c) => ({ id: c.id, name: c.name }))} />
      <FeedAdminDashboard />
    </div>
  );
}
