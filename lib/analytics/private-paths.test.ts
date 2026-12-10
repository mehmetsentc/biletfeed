import { describe, expect, it } from 'vitest';
import { isPrivateTicketPath, sanitizeAnalyticsUrl } from './private-paths';

describe('analitik özel bilet yolları', () => {
  it('bilet, davetiye ve hesap bilet yolları özeldir', () => {
    expect(isPrivateTicketPath('/bilet/BF-ABC')).toBe(true);
    expect(isPrivateTicketPath('/bilet/BF-ABC/print')).toBe(true);
    expect(isPrivateTicketPath('/davetiye/xyz')).toBe(true);
    expect(isPrivateTicketPath('/biletlerim/uuid/yazdir')).toBe(true);
    expect(isPrivateTicketPath('/etkinlik/konser')).toBe(false);
    expect(isPrivateTicketPath('/biletler')).toBe(false);
  });

  it('özel sayfa adresinde kod ve token kalmaz', () => {
    const out = sanitizeAnalyticsUrl('https://biletfeed.com/bilet/BF-ABC?token=deadbeef&id=1');
    expect(out).toBe('https://biletfeed.com/bilet/[gizli]');
    expect(out).not.toContain('deadbeef');
    expect(out).not.toContain('BF-ABC');
  });

  it('diğer sayfalarda hassas parametreler silinir, utm korunur', () => {
    const out = sanitizeAnalyticsUrl('https://biletfeed.com/etkinlik/x?token=t&utm_source=ig#a');
    expect(out).toBe('https://biletfeed.com/etkinlik/x?utm_source=ig');
  });
});
