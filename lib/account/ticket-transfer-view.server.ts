import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { getTransferredTicketsForUser } from '@/lib/services/ticket-transfers';
import { buildTransferView, type TransferRecord, type TransferView } from './ticket-transfer-view';

export async function getTicketTransferView(firebaseUid: string): Promise<TransferView> {
  await ensureDbConnection();
  const user = await prisma.user.findFirst({
    where: { firebaseUid, deletedAt: null },
    select: { id: true }
  });
  if (!user) return buildTransferView('', []);
  const transfers = await getTransferredTicketsForUser(firebaseUid);
  return buildTransferView(user.id, transfers as unknown as TransferRecord[]);
}
