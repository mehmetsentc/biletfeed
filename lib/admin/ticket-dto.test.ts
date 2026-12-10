import { describe, expect, it } from 'vitest';
import { toAdminTicketDto } from './ticket-dto';

const raw = {
  id: 't1',
  ticketCode: 'BF-1',
  status: 'VALID',
  entryCount: 0,
  attendeeName: null,
  attendeeEmail: null,
  event: { title: 'Konser' },
  ticketType: { name: 'Genel' },
  user: { displayName: 'ornekkisi', email: 'ornekkisi@example.com' },
  validationToken: 'gizli-qr-anahtari'
};

describe('toAdminTicketDto', () => {
  it('QR anahtarını ve iç alanları istemciye göndermez', () => {
    const dto = toAdminTicketDto(raw, { fullPii: true });
    expect(JSON.stringify(dto)).not.toContain('gizli-qr-anahtari');
    expect(Object.keys(dto)).not.toContain('validationToken');
  });

  it('hassas yetki yoksa e-postayı ve e-postadan türetilmiş adı maskeler', () => {
    const dto = toAdminTicketDto(raw, { fullPii: false });
    expect(dto.holderEmail).toBe('o•••@example.com');
    expect(dto.holderName).toBe('o•••');
    expect(JSON.stringify(dto)).not.toContain('ornekkisi');
  });

  it('süper admin tam bilgiyi görür', () => {
    const dto = toAdminTicketDto({ ...raw, attendeeName: 'Ayşe Yılmaz' }, { fullPii: true });
    expect(dto.holderName).toBe('Ayşe Yılmaz');
    expect(dto.holderEmail).toBe('ornekkisi@example.com');
  });
});
