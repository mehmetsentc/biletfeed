import { describe, expect, it } from 'vitest';
import { notificationCategory, notificationHref } from './notification-view';

const U = '3f1c2a5e-1111-4222-8333-444455556666';

describe('notification-view', () => {
  it('türleri kategoriye ayırır', () => {
    expect(notificationCategory('ticket_purchase')).toBe('ticket');
    expect(notificationCategory('gate_open')).toBe('event');
    expect(notificationCategory('event_reminder')).toBe('event');
    expect(notificationCategory('security_new_login')).toBe('security');
    expect(notificationCategory('whatever')).toBe('system');
  });

  it('yalnız sabit iç yollar üretir; veri içindeki URL ve geçersiz kimlik yok sayılır', () => {
    expect(notificationHref('ticket_transfer_accepted', { ticketId: U })).toBe(`/biletlerim/${U}`);
    expect(notificationHref('ticket_transfer_accepted', { ticketId: '../../admin' })).toBeNull();
    expect(notificationHref('system', { url: 'https://evil.example' })).toBeNull();
    expect(notificationHref('ticket_purchase', { orderId: U })).toBe('/siparislerim');
    expect(notificationHref('ticket_transfer', { ticketId: U })).toBe(`/biletlerim/${U}`);
  });
});
