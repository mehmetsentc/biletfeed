import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { getAdminCities } from '@/lib/services/admin-dashboard';
import { TaxonomyAdminPanel } from '@/components/admin/taxonomy-admin-panel';
import { AdminPageHeader } from '@/components/admin/control-center/ui';

export default async function AdminCitiesPage() {
  await enforceAdminPageAccess('/admin/sehirler');
  const cities = await getAdminCities();
  return (
    <div>
      <AdminPageHeader
        eyebrow="Etkinlik Yönetimi"
        title="Şehirler"
        description={`${cities.length} şehir. Ad ve görsel düzenlenebilir; kısa adlar (site adresi) korunur.`}
      />
      <TaxonomyAdminPanel kind="city" rows={cities} />
    </div>
  );
}
