import { randomUUID } from 'crypto';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';

export const REGISTERED_ACCOUNT_LOGIN_REQUIRED_MESSAGE =
  'Bu e-posta adresiyle kayıtlı bir hesap var. Devam etmek için lütfen giriş yapın.';

/**
 * Oturumsuz checkout'ta girilen e-posta kayıtlı (misafir olmayan) bir hesaba ait.
 * Doğrulanmamış e-posta ile hesap sahipliği kurulmaz; o hesabın fatura profili,
 * siparişleri veya biletleri misafir akışından değiştirilemez / bağlanamaz.
 */
export class RegisteredAccountLoginRequiredError extends Error {
  constructor() {
    super(REGISTERED_ACCOUNT_LOGIN_REQUIRED_MESSAGE);
    this.name = 'RegisteredAccountLoginRequiredError';
  }
}

/**
 * Oturumsuz checkout için alıcı kullanıcısı. Misafir gölge kullanıcının Firebase
 * uid'i `guest-` ile başlar. E-posta kayıtlı (misafir olmayan)
 * bir hesaba aitse reddeder; aksi halde misafir gölge kullanıcıyı bulur/oluşturur.
 * Davetiye ve baskı biletleri organizatör akışıdır; onlar `findOrCreateGuestUser` kullanır.
 */
export async function findOrCreateCheckoutGuestUser(name: string, email: string) {
  await ensureDbConnection();
  const normalizedEmail = email.trim().toLowerCase();
  if (normalizedEmail) {
    const registered = await prisma.user.findFirst({
      where: {
        email: { equals: normalizedEmail, mode: 'insensitive' },
        NOT: { firebaseUid: { startsWith: 'guest-' } }
      },
      select: { id: true }
    });
    if (registered) throw new RegisteredAccountLoginRequiredError();
  }
  return findOrCreateGuestUser(name, normalizedEmail);
}

/** Checkout veya davetiye için e-posta ile misafir kullanıcı */
export async function findOrCreateGuestUser(name: string, email?: string) {
  await ensureDbConnection();

  const normalizedEmail =
    email?.trim().toLowerCase() ||
    `misafir+${randomUUID()}@davetiye.biletfeed.local`;
  const displayName = name.trim();

  const existing = await prisma.user.findUnique({
    where: { email: normalizedEmail }
  });
  if (existing) {
    if (
      existing.firebaseUid.startsWith('guest-') &&
      displayName &&
      existing.displayName !== displayName
    ) {
      return prisma.user.update({
        where: { id: existing.id },
        data: { displayName }
      });
    }
    return existing;
  }

  return prisma.user.create({
    data: {
      firebaseUid: `guest-${randomUUID()}`,
      email: normalizedEmail,
      displayName,
      role: 'ROLE_USER'
    }
  });
}
