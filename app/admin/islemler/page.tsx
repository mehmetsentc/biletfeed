import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { AdminOrdersPanel } from '@/components/admin/orders-panel';

export default async function AdminOrdersPage() {
  await enforceAdminPageAccess('/admin/islemler');
  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-bold">İşlemler</h1>
        <p className="text-muted-foreground">
          Ödeme ve iade işlemlerini takip edin.
        </p>
      </div>
      <AdminOrdersPanel />
    </div>
  );
}
