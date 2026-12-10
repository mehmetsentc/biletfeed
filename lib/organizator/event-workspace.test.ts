import { describe, expect, it } from 'vitest';
import { eventWorkspaceTabs } from './event-workspace';

describe('eventWorkspaceTabs', () => {
  it('mevcut sayfaların etkinlik parametreleriyle eşleşir', () => {
    const tabs = Object.fromEntries(eventWorkspaceTabs('abc').map((t) => [t.id, t.href]));
    expect(tabs).toEqual({
      overview: '/organizator-panel/etkinlik/abc',
      edit: '/organizator-panel/etkinlik/abc/duzenle',
      orders: '/organizator-panel/siparisler?eventId=abc',
      tickets: '/organizator-panel/biletler?event=abc',
      invitations: '/organizator-panel/davetiyeler?eventId=abc'
    });
  });
  it('kimliği kodlar', () => {
    expect(eventWorkspaceTabs('a/b?c')[0].href).toBe('/organizator-panel/etkinlik/a%2Fb%3Fc');
  });
});
