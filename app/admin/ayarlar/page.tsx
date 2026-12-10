import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { AdminPageHeader } from '@/components/admin/control-center/ui';
import { SystemSettingsPanel } from '@/components/admin/system-settings-panel';
import { getAdminSettingsSnapshot } from '@/lib/config/admin-settings-snapshot';
import { getDefaultCommissionRate } from '@/lib/services/platform-settings';

export default async function AdminSettingsPage() {
  await enforceAdminPageAccess('/admin/ayarlar');
  const defaultCommissionRate = await getDefaultCommissionRate();
  const snapshot = getAdminSettingsSnapshot(defaultCommissionRate);

  return (
    <div>
      <AdminPageHeader
        eyebrow="Platform Yönetimi"
        title="Sistem Ayarları"
        description="Varsayılan hizmet bedeli, ortam yapılandırma durumu ve bakım işlemleri. Gizli değerler gösterilmez."
      />
      <SystemSettingsPanel
        snapshot={snapshot}
        defaultCommissionRate={defaultCommissionRate}
      />
    </div>
  );
}
