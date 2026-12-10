import { redirect } from 'next/navigation';
import { requireAdmin } from '@/lib/auth/guards';
import { getAdminAccessByFirebaseUid } from '@/lib/services/admin-access';
import { AdminShell } from '@/app/admin/admin-shell';
import { siteHref } from '@/lib/config/domain';
import { countPendingActions } from '@/lib/services/admin-control-center';

export const dynamic = 'force-dynamic';

export default async function AdminLayout({
  children
}: {
  children: React.ReactNode;
}) {
  const session = await requireAdmin();
  const access = await getAdminAccessByFirebaseUid(session.uid, session.email);

  if (!access || (!access.isSuperAdmin && access.permissions.length === 0)) {
    redirect(`${siteHref('/')}?error=unauthorized`);
  }

  // Rozet için yalnız sayım; hata olursa null (rozet gizlenir, "0" gösterilmez)
  const pendingActions = await countPendingActions(access);

  return (
    <AdminShell
      pendingActions={pendingActions}
      isSuperAdmin={access.isSuperAdmin}
      permissions={access.permissions}
    >
      {children}
    </AdminShell>
  );
}
