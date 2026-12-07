import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { AdminRefundOpsPanel } from '@/components/admin/admin-refund-ops-panel';
import { AdminFinanceQueuePanel } from '@/components/admin/admin-finance-queue-panel';

export default async function AdminRefundOpsPage() {
  await enforceAdminPageAccess('/admin/iade-islemleri');
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">İade işlemleri</h1>
        <p className="text-muted-foreground">
          Finansal inceleme kuyruğu, organizatör iade talepleri ve banka EFT iade kuyruğu
        </p>
      </div>
      <AdminFinanceQueuePanel />
      <AdminRefundOpsPanel />
    </div>
  );
}
