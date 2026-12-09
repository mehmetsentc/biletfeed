import { prisma, isDatabaseConfigured, ensureDbConnection } from '@/lib/db/prisma';
import { SUPPORT_SUBJECTS, type SupportCategory } from '@/lib/support/subjects';

export { SUPPORT_SUBJECTS, type SupportCategory };

async function resolveUserId(firebaseUid: string): Promise<string | null> {
  await ensureDbConnection();
  const user = await prisma.user.findUnique({
    where: { firebaseUid },
    select: { id: true }
  });
  return user?.id ?? null;
}

export async function createUserSupportTicket(
  firebaseUid: string,
  input: { category: SupportCategory; body: string }
) {
  if (!isDatabaseConfigured()) {
    throw new Error('Veritabanı yapılandırılmamış');
  }

  const userId = await resolveUserId(firebaseUid);
  if (!userId) throw new Error('Kullanıcı bulunamadı');

  const subject = SUPPORT_SUBJECTS[input.category].label;

  return prisma.userSupportTicket.create({
    data: {
      userId,
      subject,
      category: input.category,
      body: input.body.trim()
    }
  });
}
