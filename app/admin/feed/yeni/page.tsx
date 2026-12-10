import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { AdminPageHeader } from '@/components/admin/control-center/ui';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { FeedEditorForm } from '@/components/admin/feed-editor-form';
import { listFeedCategoriesForAdmin } from '@/lib/services/feed';
import { adminHref } from '@/lib/config/domain';

export const metadata = { title: 'Yeni Feed Haberi' };

export default async function AdminFeedNewPage() {
  await enforceAdminPageAccess('/admin/feed');
  const categories = await listFeedCategoriesForAdmin();

  return (
    <div>
      <AdminPageHeader
        eyebrow="İçerik Yönetimi"
        title="Yeni Haber"
        description="Kapak görseli, galeri, video ve metin. Kaydedilen haber taslak olarak kalır; yayın editör onayı ister."
        actions={
          <Button variant="outline" asChild>
            <Link href={adminHref('/feed')}>← Feed listesi</Link>
          </Button>
        }
      />
      <FeedEditorForm mode="create" categories={categories} />
    </div>
  );
}
