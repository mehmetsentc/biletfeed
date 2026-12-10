import { describe, expect, it } from 'vitest';
import {
  TRANSFER_TTL_MS,
  TransferError,
  assertTransferAcceptable,
  checkTransferCancellable,
  type AcceptCheckInput
} from './transfer-policy';

const NOW = Date.parse('2026-12-10T12:00:00Z');

function base(over: Partial<{
  transfer: Partial<AcceptCheckInput['transfer']>;
  ticket: Partial<AcceptCheckInput['ticket']>;
  event: Partial<AcceptCheckInput['event']>;
  recipient: Partial<AcceptCheckInput['recipient']>;
}> = {}): AcceptCheckInput {
  return {
    now: NOW,
    transfer: { status: 'pending', fromUserId: 'A', toEmail: 'b@x.test', createdAt: new Date(NOW - 1000), ...over.transfer },
    ticket: { userId: 'A', status: 'VALID', deletedAt: null, entryCount: 0, hasInvitation: false, ...over.ticket },
    event: { status: 'published', endDate: new Date(NOW + 86_400_000), deletedAt: null, ...over.event },
    recipient: { id: 'B', email: 'B@X.test', ...over.recipient }
  };
}

function codeOf(fn: () => void): string | null {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof TransferError ? e.code : 'OTHER';
  }
}

describe('aktarım kabul kuralları', () => {
  it('geçerli bekleyen aktarım kabul edilir (e-posta büyük/küçük harf duyarsız)', () => {
    expect(codeOf(() => assertTransferAcceptable(base()))).toBeNull();
  });
  it('tamamlanmış aktarım ikinci kez kabul edilemez', () => {
    expect(codeOf(() => assertTransferAcceptable(base({ transfer: { status: 'completed' } })))).toBe('ALREADY_COMPLETED');
  });
  it('iptal edilmiş aktarım kabul edilemez', () => {
    expect(codeOf(() => assertTransferAcceptable(base({ transfer: { status: 'cancelled' } })))).toBe('CANCELLED');
  });
  it('süresi dolmuş aktarım kabul edilemez', () => {
    const old = new Date(NOW - TRANSFER_TTL_MS - 1);
    expect(codeOf(() => assertTransferAcceptable(base({ transfer: { createdAt: old } })))).toBe('EXPIRED');
  });
  it('yetkisiz alıcı kabul edemez', () => {
    expect(codeOf(() => assertTransferAcceptable(base({ recipient: { email: 'c@x.test' } })))).toBe('FORBIDDEN');
  });
  it('alıcı e-postası olmayan aktarım kimse tarafından kabul edilemez', () => {
    expect(codeOf(() => assertTransferAcceptable(base({ transfer: { toEmail: null } })))).toBe('FORBIDDEN');
  });
  it('gönderen kendi aktarımını kabul edemez', () => {
    expect(codeOf(() => assertTransferAcceptable(base({ recipient: { id: 'A' } })))).toBe('SELF_TRANSFER');
  });
  it('bilet artık gönderende değilse kabul edilemez', () => {
    expect(codeOf(() => assertTransferAcceptable(base({ ticket: { userId: 'Z' } })))).toBe('TICKET_NOT_TRANSFERABLE');
  });
  for (const status of ['USED', 'CANCELLED', 'REFUNDED']) {
    it(`${status} bilet aktarımla yeniden geçerli olmaz`, () => {
      expect(codeOf(() => assertTransferAcceptable(base({ ticket: { status } })))).toBe('TICKET_NOT_TRANSFERABLE');
    });
  }
  it('girişte okutulmuş (entryCount>0) bilet aktarılamaz', () => {
    expect(codeOf(() => assertTransferAcceptable(base({ ticket: { entryCount: 1 } })))).toBe('TICKET_NOT_TRANSFERABLE');
  });
  it('davetiye ve silinmiş bilet aktarılamaz', () => {
    expect(codeOf(() => assertTransferAcceptable(base({ ticket: { hasInvitation: true } })))).toBe('TICKET_NOT_TRANSFERABLE');
    expect(codeOf(() => assertTransferAcceptable(base({ ticket: { deletedAt: new Date() } })))).toBe('TICKET_NOT_TRANSFERABLE');
  });
  it('iptal edilmiş, tamamlanmış veya bitmiş etkinlikte aktarım yapılamaz', () => {
    expect(codeOf(() => assertTransferAcceptable(base({ event: { status: 'cancelled' } })))).toBe('EVENT_NOT_ACTIVE');
    expect(codeOf(() => assertTransferAcceptable(base({ event: { status: 'completed' } })))).toBe('EVENT_NOT_ACTIVE');
    expect(codeOf(() => assertTransferAcceptable(base({ event: { endDate: new Date(NOW - 1) } })))).toBe('EVENT_NOT_ACTIVE');
  });
});

describe('aktarım iptal kuralları', () => {
  it('bilet sahibi bekleyen aktarımı iptal eder', () => {
    expect(checkTransferCancellable({ transfer: { status: 'pending', fromUserId: 'A' }, ticketOwnerId: 'A', requesterId: 'A' })).toBe('cancel');
  });
  it('alıcı veya üçüncü kişi iptal edemez', () => {
    expect(codeOf(() => checkTransferCancellable({ transfer: { status: 'pending', fromUserId: 'A' }, ticketOwnerId: 'A', requesterId: 'B' }))).toBe('FORBIDDEN');
  });
  it('tamamlanmış aktarım gönderen tarafından geri alınamaz', () => {
    expect(codeOf(() => checkTransferCancellable({ transfer: { status: 'completed', fromUserId: 'A' }, ticketOwnerId: 'B', requesterId: 'A' }))).toBe('FORBIDDEN');
    expect(codeOf(() => checkTransferCancellable({ transfer: { status: 'completed', fromUserId: 'A' }, ticketOwnerId: 'A', requesterId: 'A' }))).toBe('ALREADY_COMPLETED');
  });
  it('tekrar eden iptal kayıt değiştirmez', () => {
    expect(checkTransferCancellable({ transfer: { status: 'cancelled', fromUserId: 'A' }, ticketOwnerId: 'A', requesterId: 'A' })).toBe('noop');
  });
});
