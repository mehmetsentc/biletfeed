import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const db = vi.hoisted(() => ({
  user: { findFirst: vi.fn(), update: vi.fn(), findMany: vi.fn() },
  organizer: { findFirst: vi.fn() }
}));
vi.mock('@/lib/db/prisma', () => ({ prisma: db, ensureDbConnection: vi.fn() }));
vi.mock('@/lib/auth/bootstrap-admins', () => ({
  isBootstrapSuperAdminEmail: (e?: string | null) => e === 'root@example.com'
}));

import { assignAdminByEmail, revokeAdminAccess, updateAdminPermissions } from './admin-access';

beforeEach(() => vi.clearAllMocks());

describe('rol güvenliği (FAZ 3 doğrulaması)', () => {
  it('admin atama yalnız ROLE_ADMIN verir, asla süper admin değil', async () => {
    db.user.findFirst.mockResolvedValue({ id: 'u1', email: 'a@example.com', role: 'ROLE_USER' });
    db.user.update.mockResolvedValue({ id: 'u1', email: 'a@example.com', displayName: 'A', role: 'ROLE_ADMIN', adminPermissions: ['dashboard'], createdAt: new Date() });
    await assignAdminByEmail({ email: 'a@example.com', permissions: ['dashboard'], actorUserId: 'x' });
    expect(db.user.update.mock.calls[0][0].data.role).toBe('ROLE_ADMIN');
  });

  it('süper adminin yetkisi kaldırılamaz (son süper admin korunur)', async () => {
    db.user.findFirst.mockResolvedValue({ id: 's1', email: 'other@example.com', role: 'ROLE_SUPER_ADMIN' });
    await expect(revokeAdminAccess({ userId: 's1', actorUserId: 'x' })).rejects.toThrow(/kaldırılamaz/);
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('bootstrap süper admin rolü DB’de admin görünse de kaldırılamaz', async () => {
    db.user.findFirst.mockResolvedValue({ id: 's2', email: 'root@example.com', role: 'ROLE_ADMIN' });
    await expect(revokeAdminAccess({ userId: 's2', actorUserId: 'x' })).rejects.toThrow();
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('kendi yetkisini kaldıramaz', async () => {
    await expect(revokeAdminAccess({ userId: 'me', actorUserId: 'me' })).rejects.toThrow(/Kendi/);
  });

  it('süper adminin görevleri düzenlenemez', async () => {
    db.user.findFirst.mockResolvedValue({ id: 's1', email: 'o@example.com', role: 'ROLE_SUPER_ADMIN' });
    await expect(updateAdminPermissions({ userId: 's1', permissions: ['dashboard'], actorUserId: 'x' })).rejects.toThrow();
  });

  it('yetki API’leri yalnız süper admin oturumu kabul eder', () => {
    for (const f of ['app/api/admin/access/route.ts', 'app/api/admin/access/[userId]/route.ts']) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).toContain('requireSuperAdminSession');
      expect(src, f).toContain('isSameOriginRequest');
    }
  });

  it('servis kodu hiçbir kullanıcıya SUPER_ADMIN rolü yazmaz', () => {
    const src = readFileSync('lib/services/admin-access.ts', 'utf8');
    expect(src).not.toMatch(/data:\s*\{[^}]*role:\s*ROLES\.SUPER_ADMIN/);
  });
});
