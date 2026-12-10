import { describe, expect, it } from 'vitest';
import { buildTransferView, type TransferRecord } from './ticket-transfer-view';

const rec = (over: Partial<TransferRecord>): TransferRecord => ({
  id: 'tr', ticketId: 'tk', fromUserId: 'me', toUserId: null, toEmail: 'alici@example.com',
  status: 'pending', createdAt: new Date(Date.now() - 3_600_000), completedAt: null,
  ticket: { event: { title: 'Konser' } }, ...over
});

describe('buildTransferView', () => {
  it('yönleri ayırır; devralınan bilet aktarılmış sayılmaz', () => {
    const v = buildTransferView('me', [
      rec({ id: '1', ticketId: 'a' }),
      rec({ id: '2', ticketId: 'b', status: 'completed', toUserId: 'other', completedAt: new Date('2026-12-02T10:00:00Z') }),
      rec({ id: '3', ticketId: 'c', fromUserId: 'other', toUserId: 'me', status: 'completed' }),
      rec({ id: '4', ticketId: 'd', fromUserId: 'other', toUserId: null, status: 'pending', toEmail: 'me@example.com' })
    ]);
    expect(v.pendingOutgoingIds).toEqual(['a']);
    expect(v.completedOutgoing.map((x) => x.ticketId)).toEqual(['b']);
    expect(v.receivedIds).toEqual(['c']);
    expect(v.pendingOutgoing[0]).toMatchObject({ eventTitle: 'Konser', counterpart: 'alici@example.com' });
  });
});

describe('buildTransferView süre', () => {
  it('süresi dolmuş bekleyen aktarım "bekliyor" sayılmaz', () => {
    const view = buildTransferView('u1', [
      rec({ fromUserId: 'u1', createdAt: new Date(Date.now() - 8 * 24 * 3_600_000) })
    ]);
    expect(view.pendingOutgoingIds).toEqual([]);
  });
});
