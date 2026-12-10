/**
 * Bilet aktarımı iş kuralları — saf fonksiyonlar (DB yok, birim testli).
 *
 * Kabul ve iptal, kilitli satırlar üzerinde bu kurallarla yeniden doğrulanır
 * (`lib/services/ticket-transfers.ts`). Şema değişmedi: `ticket_transfers.status`
 * serbest metin olduğundan `cancelled` / `expired` değerleri migration gerektirmez.
 */

/** Bekleyen aktarım bu süreden sonra kabul edilemez. */
export const TRANSFER_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type TransferStatus = 'pending' | 'completed' | 'cancelled' | 'expired';

export type TransferErrorCode =
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'ALREADY_COMPLETED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'TICKET_NOT_TRANSFERABLE'
  | 'EVENT_NOT_ACTIVE'
  | 'SELF_TRANSFER';

export class TransferError extends Error {
  constructor(
    public readonly code: TransferErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'TransferError';
  }
}

export function transferErrorStatus(code: TransferErrorCode): number {
  switch (code) {
    case 'NOT_FOUND':
      return 404;
    case 'FORBIDDEN':
      return 403;
    default:
      return 409;
  }
}

export function isTransferExpired(createdAt: Date, now: number = Date.now()): boolean {
  return now - createdAt.getTime() > TRANSFER_TTL_MS;
}

export type AcceptCheckInput = {
  transfer: { status: string; fromUserId: string; toEmail: string | null; createdAt: Date };
  ticket: {
    userId: string;
    status: string;
    deletedAt: Date | null;
    entryCount: number;
    hasInvitation: boolean;
  };
  event: { status: string; endDate: Date; deletedAt: Date | null };
  recipient: { id: string; email: string };
  now?: number;
};

/** Kabul anında, kilitli satırlar üzerinde çağrılır. Uygun değilse TransferError fırlatır. */
export function assertTransferAcceptable(input: AcceptCheckInput): void {
  const { transfer, ticket, event, recipient } = input;
  const now = input.now ?? Date.now();

  if (transfer.status === 'completed') {
    throw new TransferError('ALREADY_COMPLETED', 'Bu aktarım zaten tamamlanmış');
  }
  if (transfer.status === 'cancelled') {
    throw new TransferError('CANCELLED', 'Bu aktarım gönderen tarafından iptal edilmiş');
  }
  if (transfer.status !== 'pending' || isTransferExpired(transfer.createdAt, now)) {
    throw new TransferError('EXPIRED', 'Aktarımın süresi dolmuş');
  }
  if (!transfer.toEmail || transfer.toEmail.toLowerCase() !== recipient.email.toLowerCase()) {
    throw new TransferError('FORBIDDEN', 'Bu aktarım sizin e-posta adresinize ait değil');
  }
  if (recipient.id === transfer.fromUserId) {
    throw new TransferError('SELF_TRANSFER', 'Kendi gönderdiğiniz aktarımı kabul edemezsiniz');
  }
  if (ticket.userId !== transfer.fromUserId) {
    throw new TransferError('TICKET_NOT_TRANSFERABLE', 'Bilet artık gönderende değil');
  }
  if (
    ticket.deletedAt ||
    ticket.status !== 'VALID' ||
    ticket.entryCount > 0 ||
    ticket.hasInvitation
  ) {
    throw new TransferError(
      'TICKET_NOT_TRANSFERABLE',
      'Bu bilet kullanılmış, iptal veya iade edilmiş; aktarılamaz'
    );
  }
  if (
    event.deletedAt ||
    event.status === 'cancelled' ||
    event.status === 'completed' ||
    event.endDate.getTime() < now
  ) {
    throw new TransferError('EVENT_NOT_ACTIVE', 'Etkinlik aktif değil; bilet aktarılamaz');
  }
}

export type CancelCheckInput = {
  transfer: { status: string; fromUserId: string };
  ticketOwnerId: string;
  requesterId: string;
};

/**
 * İptal kuralı. Dönen değer `noop` ise aynı kullanıcının tekrar eden iptal
 * isteğidir; kayıt değiştirilmez.
 */
export function checkTransferCancellable(input: CancelCheckInput): 'cancel' | 'noop' {
  const { transfer, ticketOwnerId, requesterId } = input;
  if (transfer.fromUserId !== requesterId || ticketOwnerId !== requesterId) {
    throw new TransferError('FORBIDDEN', 'Bu aktarımı yalnız biletin sahibi iptal edebilir');
  }
  if (transfer.status === 'cancelled') return 'noop';
  if (transfer.status === 'completed') {
    throw new TransferError('ALREADY_COMPLETED', 'Tamamlanmış aktarım geri alınamaz');
  }
  if (transfer.status !== 'pending') {
    throw new TransferError('EXPIRED', 'Aktarımın süresi dolmuş');
  }
  return 'cancel';
}
