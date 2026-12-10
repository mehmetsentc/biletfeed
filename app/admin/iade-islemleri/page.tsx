import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { AdminPageHeader } from '@/components/admin/control-center/ui';
import { AdminRefundOpsPanel } from '@/components/admin/admin-refund-ops-panel';

export default async function AdminRefundOpsPage() {
  await enforceAdminPageAccess('/admin/iade-islemleri');
  return (
    <div>
      <AdminPageHeader
        eyebrow="Biletleme"
        title="İade İncelemeleri"
        description="Organizatör iade talepleri ve banka EFT iade kuyruğu. Her işlem onay ister; ödeme ve iade kuralları değişmez."
      />
      <AdminRefundOpsPanel />
    </div>
  );
}
