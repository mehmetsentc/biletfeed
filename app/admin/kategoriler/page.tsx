import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { getAdminCategories } from '@/lib/services/admin-dashboard';
import { TaxonomyAdminPanel } from '@/components/admin/taxonomy-admin-panel';
import { AdminPageHeader } from '@/components/admin/control-center/ui';

export default async function AdminCategoriesPage() {
  await enforceAdminPageAccess('/admin/kategoriler');
  const categories = await getAdminCategories();
  return (
    <div>
      <AdminPageHeader
        eyebrow="Etkinlik Yönetimi"
        title="Kategoriler"
        description={`${categories.length} kategori. Ad, görsel ve açıklama düzenlenebilir; kısa adlar (site adresi) korunur.`}
      />
      <TaxonomyAdminPanel kind="category" rows={categories} />
    </div>
  );
}
