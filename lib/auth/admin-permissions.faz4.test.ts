import { describe, expect, it } from 'vitest';
import {
  ADMIN_NAV_PERMISSIONS,
  ADMIN_PERMISSION_GROUPS,
  buildAdminAccessContext,
  hasAdminPermission
} from './admin-permissions';

describe('FAZ 3 yetki kapanışı', () => {
  it('eski /admin/islemler adresi sipariş verisinin yetkisini ister', () => {
    expect(ADMIN_NAV_PERMISSIONS['/admin/islemler']).toBe('orders.view');
  });

  it('transactions.view artık atanabilir yetki olarak sunulmaz ve hiçbir sayfayı açmaz', () => {
    const assignable = ADMIN_PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => p.key));
    expect(assignable).not.toContain('transactions.view');
    expect(Object.values(ADMIN_NAV_PERMISSIONS)).not.toContain('transactions.view');
  });

  it('tam IBAN yalnız açık yetkiyle; orders.refund / accounting.manage yeterli değil', () => {
    const refundAdmin = buildAdminAccessContext({
      userId: 'u',
      role: 'ROLE_ADMIN' as never,
      adminPermissions: ['orders.refund', 'accounting.view', 'accounting.manage']
    });
    expect(hasAdminPermission(refundAdmin, 'finance.iban.view')).toBe(false);
    const granted = buildAdminAccessContext({
      userId: 'u',
      role: 'ROLE_ADMIN' as never,
      adminPermissions: ['orders.refund', 'finance.iban.view']
    });
    expect(hasAdminPermission(granted, 'finance.iban.view')).toBe(true);
  });

  it('muhasebe dışa aktarma accounting.view ile açılmaz', () => {
    const viewer = buildAdminAccessContext({ userId: 'u', role: 'ROLE_ADMIN' as never, adminPermissions: ['accounting.view'] });
    expect(hasAdminPermission(viewer, 'accounting.manage')).toBe(false);
  });
});
