import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { AdminPageHeader } from '@/components/admin/control-center/ui';
import { AdminRefundOpsPanel } from '@/components/admin/admin-refund-ops-panel';
import { AdminFinanceQueuePanel } from '@/components/admin/admin-finance-queue-panel';

export default async function AdminRefundOpsPage() {
  await enforceAdminPageAccess('/admin/iade-islemleri');
  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="Biletleme"
        title="İade İncelemeleri"
        description="Finansal inceleme kuyruğu, organizatör iade talepleri ve banka EFT iade kuyruğu. Her işlem onay ister; ödeme ve iade kuralları değişmez."
      />
      <AdminFinanceQueuePanel />
      <AdminRefundOpsPanel />
    </div>
  );
}
