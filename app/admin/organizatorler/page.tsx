import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { hasAdminPermission } from '@/lib/auth/admin-permissions';
import { maskDisplayName, maskEmail } from '@/lib/admin/pii';
import { getAdminOrganizers } from '@/lib/services/admin-dashboard';
import { OrganizerAdminPanel } from '@/components/admin/organizer-admin-panel';
import { getDefaultCommissionRate } from '@/lib/services/platform-settings';

export default async function AdminOrganizatorsPage() {
  const access = await enforceAdminPageAccess('/admin/organizatorler');
  // Yazma ve iletişim bilgisi yalnız organizers.manage (API ile aynı yetki)
  const canManage = hasAdminPermission(access, 'organizers.manage');
  const [rawOrganizers, defaultCommissionRate] = await Promise.all([
    getAdminOrganizers(),
    getDefaultCommissionRate()
  ]);
  const organizers = canManage
    ? rawOrganizers
    : rawOrganizers.map((o) => ({
        ...o,
        contactPhone: null,
        owner: {
          ...o.owner,
          displayName: maskDisplayName(o.owner.displayName, o.owner.email),
          email: maskEmail(o.owner.email)
        }
      }));
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Organizatörler</h1>
        <p className="text-muted-foreground">
          {organizers.length} organizatör
          {canManage ? ' — onay, askıya alma ve hizmet bedeli yönetimi' : ' — salt okunur görünüm'}
        </p>
      </div>
      <OrganizerAdminPanel
        organizers={organizers}
        defaultCommissionRate={defaultCommissionRate}
        canManage={canManage}
      />
    </div>
  );
}
