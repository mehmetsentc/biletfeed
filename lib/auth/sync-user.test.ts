import { beforeEach, describe, expect, it, vi } from 'vitest';

const findFirst = vi.fn();
const update = vi.fn();
const create = vi.fn();
const orgFindFirst = vi.fn();

vi.mock('@/lib/db/prisma', () => ({
  isDatabaseConfigured: () => true,
  prisma: {
    user: { findFirst, update, create },
    organizer: { findFirst: orgFindFirst }
  }
}));

vi.mock('@/lib/auth/bootstrap-admins', () => ({
  bootstrapRoleForEmail: () => 'SUPER_ADMIN',
  isBootstrapSuperAdminEmail: (e: string) => e === 'boss@example.com'
}));

const { syncUserToDB, EmailVerificationRequiredError } = await import(
  '@/lib/auth/sync-user'
);

beforeEach(() => {
  findFirst.mockReset();
  update.mockReset();
  create.mockReset();
  orgFindFirst.mockReset();
});

describe('syncUserToDB e-posta doğrulama kapısı', () => {
  it('doğrulanmamış e-posta mevcut hesaba bağlanamaz', async () => {
    findFirst
      .mockResolvedValueOnce(null) // byUid
      .mockResolvedValueOnce({ id: 'u1', role: 'ROLE_ORGANIZER', firebaseUid: 'other' });
    await expect(syncUserToDB('attacker', 'victim@example.com', false)).rejects.toBeInstanceOf(
      EmailVerificationRequiredError
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('doğrulanmış e-posta mevcut hesaba bağlanır', async () => {
    findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'u1', role: 'ROLE_ORGANIZER', firebaseUid: 'guest-1' })
      .mockResolvedValueOnce(null); // conflict check
    await expect(syncUserToDB('real', 'victim@example.com', true)).resolves.toBe('ROLE_ORGANIZER');
  });

  it('doğrulanmamış bootstrap e-postası süper admin olamaz', async () => {
    findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    await expect(syncUserToDB('x', 'boss@example.com', false)).resolves.toBe('ROLE_USER');
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ role: 'ROLE_USER' }) })
    );
  });

  it('DB hatasında en düşük yetki döner', async () => {
    findFirst.mockRejectedValueOnce(new Error('db down'));
    await expect(syncUserToDB('x', 'boss@example.com', true)).resolves.toBe('ROLE_USER');
  });
});
