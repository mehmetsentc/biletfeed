import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { AdminPageHeader } from '@/components/admin/control-center/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { FeedEditorForm } from '@/components/admin/feed-editor-form';
import { getAdminFeedPostById, listFeedCategoriesForAdmin } from '@/lib/services/feed';
import { adminHref } from '@/lib/config/domain';

interface PageProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: PageProps) {
  const { id } = await params;
  const post = await getAdminFeedPostById(id);
  return { title: post ? `Düzenle: ${post.title}` : 'Haber bulunamadı' };
}

export default async function AdminFeedEditPage({ params }: PageProps) {
  await enforceAdminPageAccess('/admin/feed');
  const { id } = await params;
  const [post, categories] = await Promise.all([
    getAdminFeedPostById(id),
    listFeedCategoriesForAdmin()
  ]);

  if (!post) notFound();

  return (
    <div>
      <AdminPageHeader
        eyebrow="İçerik Yönetimi"
        title="Haberi Düzenle"
        description={<span className="font-mono text-xs">{post.slug}</span>}
        actions={
          <Button variant="outline" asChild>
            <Link href={adminHref('/feed')}>← Feed listesi</Link>
          </Button>
        }
      />
      <FeedEditorForm mode="edit" post={post} categories={categories} />
    </div>
  );
}
