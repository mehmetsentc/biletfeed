import {
  bootstrapRoleForEmail,
  isBootstrapSuperAdminEmail
} from '@/lib/auth/bootstrap-admins';
import { ROLES } from '@/lib/auth/roles';
import { prisma, isDatabaseConfigured } from '@/lib/db/prisma';

/**
 * Doğrulanmamış e-posta ile, aynı e-postaya sahip başka bir DB hesabına
 * (misafir alıcı, organizatör sahibi, admin) bağlanma denemesi.
 * Hesap ele geçirmeyi önlemek için oturum açılmaz; kullanıcı e-postasını doğrulamalı.
 */
export class EmailVerificationRequiredError extends Error {
  readonly code = 'EMAIL_NOT_VERIFIED';
  constructor() {
    super('E-posta doğrulaması gerekli');
    this.name = 'EmailVerificationRequiredError';
  }
}

function isGuestFirebaseUid(uid: string | null | undefined): boolean {
  return Boolean(uid?.startsWith('guest-'));
}

/**
 * Misafir checkout sonrası gerçek Firebase girişi — guest-* uid'yi gerçek uid ile değiştir.
 * Aksi halde Biletlerim boş kalır (biletler guest kullanıcıda kalır).
 */
async function claimGuestAccountIfNeeded(
  existing: { id: string; firebaseUid: string },
  uid: string
): Promise<void> {
  if (!uid || existing.firebaseUid === uid) return;
  if (!isGuestFirebaseUid(existing.firebaseUid)) return;

  const conflict = await prisma.user.findFirst({
    where: { firebaseUid: uid, deletedAt: null, NOT: { id: existing.id } },
    select: { id: true }
  });
  if (conflict) return;

  await prisma.user.update({
    where: { id: existing.id },
    data: { firebaseUid: uid }
  });
}

/**
 * Firebase uid + e-posta ile DB kullanıcısını eşleştir / oluştur.
 *
 * Güvenlik: E-posta ile mevcut bir hesaba bağlanma (misafir sipariş hesabını
 * devralma, organizatör/admin hesabına erişim) ve bootstrap süper admin rolü
 * YALNIZCA Firebase'de doğrulanmış e-postalarda yapılır. Aksi halde
 * `EmailVerificationRequiredError` fırlatılır.
 */
export async function syncUserToDB(
  uid: string,
  email: string,
  emailVerified: boolean
): Promise<string> {
  if (!isDatabaseConfigured()) {
    return emailVerified ? bootstrapRoleForEmail(email) : ROLES.USER;
  }
  const normalizedEmail = email.trim().toLowerCase();
  try {

    // Önce gerçek oturum uid, yoksa e-posta (misafir sipariş hesabı)
    const byUid = await prisma.user.findFirst({
      where: { firebaseUid: uid, deletedAt: null },
      select: { id: true, role: true, firebaseUid: true }
    });
    const byEmail = byUid
      ? null
      : await prisma.user.findFirst({
          where: { email: normalizedEmail, deletedAt: null },
          select: { id: true, role: true, firebaseUid: true }
        });
    if (byEmail && !emailVerified) {
      throw new EmailVerificationRequiredError();
    }
    const existing = byUid ?? byEmail;
    const isBootstrapAdmin =
      emailVerified && isBootstrapSuperAdminEmail(normalizedEmail);

    if (existing) {
      await claimGuestAccountIfNeeded(existing, uid);

      const role = isBootstrapAdmin ? ROLES.SUPER_ADMIN : existing.role;

      if (isBootstrapAdmin && existing.role !== ROLES.SUPER_ADMIN) {
        await prisma.user.update({
          where: { id: existing.id },
          data: { role: ROLES.SUPER_ADMIN }
        });
        return ROLES.SUPER_ADMIN;
      }

      // Organizatör sahibi ama rol USER kaldıysa (admin iptali sonrası) paneli aç
      if (existing.role === ROLES.USER) {
        const ownsOrganizer = await prisma.organizer.findFirst({
          where: { ownerId: existing.id, deletedAt: null },
          select: { id: true }
        });
        if (ownsOrganizer) {
          await prisma.user.update({
            where: { id: existing.id },
            data: { role: ROLES.ORGANIZER }
          });
          return ROLES.ORGANIZER;
        }
      }

      if (!existing.firebaseUid && uid) {
        await prisma.user.update({
          where: { id: existing.id },
          data: { firebaseUid: uid }
        });
      }
      return role;
    }

    const role = isBootstrapAdmin ? ROLES.SUPER_ADMIN : ROLES.USER;
    await prisma.user.create({
      data: {
        firebaseUid: uid,
        email: normalizedEmail,
        displayName: normalizedEmail.split('@')[0] || 'Kullanıcı',
        role
      }
    });
    return role;
  } catch (err) {
    if (err instanceof EmailVerificationRequiredError) throw err;
    // DB hatasında rol yükseltme yok — en düşük yetki
    return ROLES.USER;
  }
}
