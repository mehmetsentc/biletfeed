import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { AdminPageHeader, AdminSection } from '@/components/admin/control-center/ui';
import { FeedShelfSettings } from '@/components/admin/feed-shelf-settings';
import { hasAdminPermission } from '@/lib/auth/admin-permissions';
import { FeedAdminDashboard } from '@/components/admin/feed-admin-dashboard';
import { FeedReviewCenter } from '@/components/admin/feed-review-center';
import { listFeedCategoriesForAdmin, listFeedShelfSettings } from '@/lib/services/feed';
import { resolveAutoPublishPolicy } from '@/lib/feed/publish-policy';

export const metadata = {
  title: 'Feed Yönetimi'
};

export default async function AdminFeedPage() {
  const access = await enforceAdminPageAccess('/admin/feed');
  const [categories, shelves] = await Promise.all([
    listFeedCategoriesForAdmin().catch(() => []),
    listFeedShelfSettings().catch(() => null)
  ]);
  const canManage = hasAdminPermission(access, 'feed.manage');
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
      <AdminSection
        title="Feed rafları"
        description="Ana sayfadaki kategori raflarının sırası ve görünürlüğü. Öne çıkanlar, haber listesindeki yıldız (öne çıkar) işaretinden gelir."
      >
        {shelves ? (
          <FeedShelfSettings initial={shelves} canManage={canManage} />
        ) : (
          <p role="alert" className="text-sm text-[var(--danger-text)]">Raf ayarları yüklenemedi.</p>
        )}
      </AdminSection>
    </div>
  );
}
