import { enforceSuperAdminPageAccess } from '@/lib/auth/admin-api';
import { AdminPageHeader } from '@/components/admin/control-center/ui';
import { listManagedAdmins } from '@/lib/services/admin-access';
import { AdminAccessPanel } from '@/components/admin/admin-access-panel';

export default async function AdminManagersPage() {
  await enforceSuperAdminPageAccess();
  const admins = await listManagedAdmins();

  const rows = admins.map((admin) => ({
    ...admin,
    createdAt: admin.createdAt.toISOString()
  }));

  return (
    <div>
      <AdminPageHeader
        eyebrow="Kullanıcılar ve Güvenlik"
        title="Yöneticiler ve Yetkiler"
        description="Yalnız süper admin: kayıtlı kullanıcıyı admin yapın, görev tanımı seçin ve modül yetkilerini belirleyin. Yetki vermek erişimi genişletir; en dar yetkiyle başlayın."
      />
      <AdminAccessPanel initialAdmins={rows} />
    </div>
  );
}
