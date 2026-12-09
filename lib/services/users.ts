import type { UserRole } from '@/types';
import { prisma, isDatabaseConfigured, ensureDbConnection } from '@/lib/db/prisma';
import { ROLES } from '@/lib/auth/roles';
import { bootstrapRoleForEmail, isBootstrapSuperAdminEmail } from '@/lib/auth/bootstrap-admins';
import { getAdminAuth, getAdminProjectId, isFirebaseAdminConfigured } from '@/lib/firebase/admin';
import { isFirebaseAdminWriteAllowed } from '@/lib/runtime/deployment-env';

export interface DbUser {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  role: UserRole;
  organizerId?: string;
  favorites: string[];
  following: string[];
  createdAt: Date;
  updatedAt: Date;
}

export interface SyncUserInput {
  firebaseUid: string;
  email: string;
  displayName: string;
  photoURL?: string;
}

export async function syncUserFromFirebase(
  input: SyncUserInput
): Promise<DbUser | null> {
  if (!isDatabaseConfigured()) return null;

  await ensureDbConnection();

  const user = await prisma.user.upsert({
    where: { firebaseUid: input.firebaseUid },
    create: {
      firebaseUid: input.firebaseUid,
      email: input.email,
      displayName: input.displayName,
      photoURL: input.photoURL,
      role: bootstrapRoleForEmail(input.email)
    },
    update: {
      email: input.email,
      displayName: input.displayName,
      photoURL: input.photoURL
    },
    include: {
      favorites: { select: { eventId: true } },
      followers: { select: { organizerId: true } },
      ownedOrganizer: { select: { id: true } }
    }
  });

  let effectiveRole = user.role;
  if (
    isBootstrapSuperAdminEmail(input.email) &&
    user.role !== ROLES.SUPER_ADMIN
  ) {
    const upgraded = await prisma.user.update({
      where: { firebaseUid: input.firebaseUid },
      data: { role: ROLES.SUPER_ADMIN },
      include: {
        favorites: { select: { eventId: true } },
        followers: { select: { organizerId: true } },
        ownedOrganizer: { select: { id: true } }
      }
    });
    effectiveRole = upgraded.role;
    await syncFirebaseCustomClaims(input.firebaseUid, ROLES.SUPER_ADMIN);
    return mapDbUser(upgraded);
  }

  await syncFirebaseCustomClaims(input.firebaseUid, effectiveRole);

  return mapDbUser(user);
}

export async function syncFirebaseCustomClaims(
  firebaseUid: string,
  role: UserRole
): Promise<void> {
  if (!isFirebaseAdminConfigured()) return;
  // L05: Preview production Auth kullanıcılarının claim'lerini değiştiremez.
  if (!isFirebaseAdminWriteAllowed({ projectId: getAdminProjectId() })) return;
  try {
    const adminAuth = getAdminAuth();
    await adminAuth.setCustomUserClaims(firebaseUid, { role });
  } catch {
    // non-blocking
  }
}

export async function getUserByFirebaseUid(
  firebaseUid: string
): Promise<DbUser | null> {
  if (!isDatabaseConfigured()) return null;

  const user = await prisma.user.findFirst({
    where: { firebaseUid, deletedAt: null },
    include: {
      favorites: { select: { eventId: true } },
      followers: { select: { organizerId: true } },
      ownedOrganizer: { select: { id: true } }
    }
  });

  return user ? mapDbUser(user) : null;
}

export async function getUserRoleByFirebaseUid(
  firebaseUid: string
): Promise<UserRole | null> {
  if (!isDatabaseConfigured()) return null;
  const user = await prisma.user.findFirst({
    where: { firebaseUid, deletedAt: null },
    select: { role: true }
  });
  return user?.role ?? null;
}

function mapDbUser(user: {
  firebaseUid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  role: UserRole;
  ownedOrganizer: { id: string } | null;
  favorites: { eventId: string }[];
  followers: { organizerId: string }[];
  createdAt: Date;
  updatedAt: Date;
}): DbUser {
  return {
    uid: user.firebaseUid,
    email: user.email,
    displayName: user.displayName,
    photoURL: user.photoURL ?? undefined,
    role: user.role,
    organizerId: user.ownedOrganizer?.id,
    favorites: user.favorites.map((f) => f.eventId),
    following: user.followers.map((f) => f.organizerId),
    createdAt: user.createdAt,
    updatedAt: user.updatedAt
  };
}
