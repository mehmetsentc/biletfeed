import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const store = new Map<string, { value: unknown; ex?: number }>();
const client = {
  get: vi.fn(async (k: string) => store.get(k)?.value ?? null),
  set: vi.fn(async (k: string, v: unknown, o?: { ex?: number }) => {
    store.set(k, { value: v, ex: o?.ex });
    return 'OK';
  })
};
let configured = true;
vi.mock('@/lib/redis', () => ({ getRedisClient: () => (configured ? client : null) }));

const input = {
  eventId: 'e1', title: ' Doğum günü ', type: 'party', date: '2027-01-01', time: '20:00',
  location: 'İstanbul', description: 'x', coverColor: '#000', hostName: 'Ali'
};

describe('EventJoy davetiye — merkezi Redis istemcisi (GÖREV 08.1)', () => {
  const env = process.env.NODE_ENV;
  beforeEach(() => { store.clear(); configured = true; client.get.mockClear(); client.set.mockClear(); });
  afterEach(() => { vi.stubEnv('NODE_ENV', env ?? 'test'); vi.unstubAllEnvs(); });

  it('anahtar biçimi ve TTL korunur (eventjoy:invite:<token>, 365 gün)', async () => {
    const { publishEventJoyInvitation, getEventJoyInvitation } = await import('@/lib/eventjoy/invitations');
    const inv = await publishEventJoyInvitation(input);
    expect(client.set).toHaveBeenCalledWith(`eventjoy:invite:${inv.token}`, expect.any(Object), { ex: 60 * 60 * 24 * 365 });
    expect((await getEventJoyInvitation(inv.token))?.title).toBe('Doğum günü');
  });

  it('production + Redis yok: yayın fail-closed (hata), okuma null', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    configured = false;
    const { publishEventJoyInvitation, getEventJoyInvitation } = await import('@/lib/eventjoy/invitations');
    await expect(publishEventJoyInvitation(input)).rejects.toThrow('Davetiye kaydedilemedi');
    expect(await getEventJoyInvitation('abc')).toBeNull();
  });

  it('production + Redis hatası: okuma null döner, sahte veri üretilmez', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    client.get.mockRejectedValueOnce(new Error('network'));
    const { getEventJoyInvitation } = await import('@/lib/eventjoy/invitations');
    expect(await getEventJoyInvitation('abc')).toBeNull();
  });
});
