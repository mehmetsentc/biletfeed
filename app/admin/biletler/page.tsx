import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { hasAdminPermission } from '@/lib/auth/admin-permissions';
import { AdminTicketSearch } from '@/components/admin/ticket-search';
import { AdminPageHeader } from '@/components/admin/control-center/ui';
import { createPageMetadata } from '@/lib/seo/metadata';

export const metadata = createPageMetadata({
  title: 'Bilet Yönetimi',
  path: '/admin/biletler'
});

export default async function AdminTicketsPage() {
  const access = await enforceAdminPageAccess('/admin/biletler');
  const canManage = hasAdminPermission(access, 'tickets.manage');
  const sensitive = access.isSuperAdmin || canManage;
  return (
    <div>
      <AdminPageHeader
        eyebrow="Satış ve Bilet"
        title="Biletler"
        description={
          canManage
            ? 'Bileti bulun; elle giriş, QR yenileme ve iptal işlemleri onay ister.'
            : 'Bileti bulun ve durumunu görün. Bilet işlemleri bilet yönetim yetkisi ister.'
        }
      />
      <AdminTicketSearch canManage={canManage} sensitive={sensitive} />
    </div>
  );
}
