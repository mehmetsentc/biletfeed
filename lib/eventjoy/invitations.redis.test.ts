import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * EventJoy davetiye — merkezi Redis istemcisi (fix/eventjoy-upstash-client).
 * Gerçek Upstash'e bağlanılmaz: SET/GET/NX/EX semantiğini taklit eden bellek içi sahte istemci.
 */
const TTL = 60 * 60 * 24 * 365;
const store = new Map<string, { value: unknown; ex?: number; expired?: boolean }>();
const client = {
  get: vi.fn(async (k: string) => {
    const e = store.get(k);
    return e && !e.expired ? e.value : null;
  }),
  set: vi.fn(async (k: string, v: unknown, o?: { ex?: number; nx?: boolean }) => {
    const e = store.get(k);
    if (o?.nx && e && !e.expired) return null;
    // Upstash JSON serileştirir — referans paylaşımını önlemek için kopya.
    store.set(k, { value: JSON.parse(JSON.stringify(v)), ex: o?.ex });
    return 'OK' as const;
  })
};
let configured = true;
vi.mock('@/lib/redis', () => ({ getRedisClient: () => (configured ? client : null) }));

const input = {
  eventId: 'e1', title: ' Doğum günü ', type: 'party', date: '2027-01-01', time: '20:00',
  location: 'İstanbul', description: 'x', coverColor: '#000', hostName: 'Ali'
};

async function load() {
  return import('@/lib/eventjoy/invitations');
}

describe('EventJoy davetiye — merkezi Redis istemcisi', () => {
  beforeEach(() => {
    vi.resetModules();
    store.clear();
    configured = true;
    client.get.mockClear();
    client.set.mockClear();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('oluşturma: anahtar biçimi eventjoy:invite:<token>, TTL 31536000 sn, SET NX', async () => {
    const { publishEventJoyInvitation } = await load();
    const inv = await publishEventJoyInvitation(input, 'uidA');
    expect(inv.token).toMatch(/^[0-9a-f]{32}$/);
    expect(client.set).toHaveBeenCalledWith(
      `eventjoy:invite:${inv.token}`,
      expect.objectContaining({ token: inv.token, title: 'Doğum günü', ownerUid: 'uidA' }),
      { ex: TTL, nx: true }
    );
    expect(TTL).toBe(31536000);
  });

  it('görüntüleme: kayıt okunur, ownerUid herkese açık çıktıda yok', async () => {
    const { publishEventJoyInvitation, getEventJoyInvitation } = await load();
    const inv = await publishEventJoyInvitation(input, 'uidA');
    expect('ownerUid' in inv).toBe(false);
    const read = await getEventJoyInvitation(inv.token);
    expect(read?.title).toBe('Doğum günü');
    expect(read && 'ownerUid' in read).toBe(false);
  });

  it('yayınlama (güncelleme): sahibi aynı token ile günceller, TTL yenilenir', async () => {
    const { publishEventJoyInvitation, getEventJoyInvitation } = await load();
    const inv = await publishEventJoyInvitation(input, 'uidA');
    const upd = await publishEventJoyInvitation(
      { ...input, title: 'Yeni başlık', existingToken: inv.token },
      'uidA'
    );
    expect(upd.token).toBe(inv.token);
    expect(client.set).toHaveBeenLastCalledWith(`eventjoy:invite:${inv.token}`, expect.any(Object), { ex: TTL });
    expect((await getEventJoyInvitation(inv.token))?.title).toBe('Yeni başlık');
  });

  it('geçersiz token: okuma null, Redis çağrılmaz', async () => {
    const { getEventJoyInvitation } = await load();
    for (const t of ['', '   ', 'kısa', 'a'.repeat(65), '../../etc', 'abc def ghi', 'x*y*z*1234']) {
      expect(await getEventJoyInvitation(t)).toBeNull();
    }
    expect(client.get).not.toHaveBeenCalled();
  });

  it('süresi dolmuş kayıt: okuma null; sahibi aynı token ile yeniden yayınlayabilir', async () => {
    const { publishEventJoyInvitation, getEventJoyInvitation } = await load();
    const inv = await publishEventJoyInvitation(input, 'uidA');
    store.get(`eventjoy:invite:${inv.token}`)!.expired = true;
    expect(await getEventJoyInvitation(inv.token)).toBeNull();
    const again = await publishEventJoyInvitation({ ...input, existingToken: inv.token }, 'uidA');
    expect(again.token).toBe(inv.token);
    expect((await getEventJoyInvitation(inv.token))?.title).toBe('Doğum günü');
  });

  it('yetkisiz erişim: başka kullanıcı linkteki token ile içeriği değiştiremez', async () => {
    const { publishEventJoyInvitation, getEventJoyInvitation } = await load();
    const inv = await publishEventJoyInvitation(input, 'uidA');
    const attack = await publishEventJoyInvitation(
      { ...input, title: 'Sahte içerik', existingToken: inv.token },
      'uidB'
    );
    expect(attack.token).not.toBe(inv.token);
    expect((await getEventJoyInvitation(inv.token))?.title).toBe('Doğum günü');
    expect((await getEventJoyInvitation(attack.token))?.title).toBe('Sahte içerik');
  });

  it('yetkisiz erişim: oturum kimliği boşsa yayın reddedilir', async () => {
    const { publishEventJoyInvitation } = await load();
    await expect(publishEventJoyInvitation(input, '')).rejects.toThrow('Davetiye kaydedilemedi');
    expect(client.set).not.toHaveBeenCalled();
  });

  it('eski kayıt uyumluluğu: ownerUid olmayan kayıt okunur, üzerine yazılmaz', async () => {
    const legacyToken = 'a'.repeat(32);
    store.set(`eventjoy:invite:${legacyToken}`, {
      value: { ...input, token: legacyToken, title: 'Eski', createdAt: '2026-01-01T00:00:00.000Z' },
      ex: TTL
    });
    const { publishEventJoyInvitation, getEventJoyInvitation } = await load();
    expect((await getEventJoyInvitation(legacyToken))?.title).toBe('Eski');
    const pub = await publishEventJoyInvitation({ ...input, existingToken: legacyToken }, 'uidA');
    expect(pub.token).not.toBe(legacyToken);
    expect((await getEventJoyInvitation(legacyToken))?.title).toBe('Eski');
  });

  it('eşzamanlı işlemler: aynı boş token için iki kullanıcıdan yalnızca biri sahiplenir', async () => {
    const { publishEventJoyInvitation, getEventJoyInvitation } = await load();
    const t = 'b'.repeat(32);
    const [r1, r2] = await Promise.all([
      publishEventJoyInvitation({ ...input, title: 'A', existingToken: t }, 'uidA'),
      publishEventJoyInvitation({ ...input, title: 'B', existingToken: t }, 'uidB')
    ]);
    const winners = [r1, r2].filter((r) => r.token === t);
    expect(winners).toHaveLength(1);
    const stored = await getEventJoyInvitation(t);
    expect(stored?.title).toBe(winners[0].title);
  });

  it('eşzamanlı işlemler: 20 paralel yayında benzersiz token ve kayıt', async () => {
    const { publishEventJoyInvitation } = await load();
    const res = await Promise.all(
      Array.from({ length: 20 }, (_, i) => publishEventJoyInvitation({ ...input, title: `t${i}` }, `u${i}`))
    );
    expect(new Set(res.map((r) => r.token)).size).toBe(20);
    expect(store.size).toBe(20);
  });

  it('eksik env (production): yayın fail-closed, okuma null, bellek içi kayıt yok', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    configured = false;
    const { publishEventJoyInvitation, getEventJoyInvitation } = await load();
    await expect(publishEventJoyInvitation(input, 'uidA')).rejects.toThrow('Davetiye kaydedilemedi');
    expect(await getEventJoyInvitation('c'.repeat(32))).toBeNull();
  });

  it('eksik env (geliştirme): bellek içi devStore, sahiplik kuralı yine geçerli', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    configured = false;
    const { publishEventJoyInvitation, getEventJoyInvitation } = await load();
    const inv = await publishEventJoyInvitation(input, 'uidA');
    expect((await getEventJoyInvitation(inv.token))?.title).toBe('Doğum günü');
    const other = await publishEventJoyInvitation({ ...input, title: 'X', existingToken: inv.token }, 'uidB');
    expect(other.token).not.toBe(inv.token);
  });

  it('Redis bağlantı hatası (production): okuma null, yayın hata; sahte veri üretilmez', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const { publishEventJoyInvitation, getEventJoyInvitation } = await load();
    client.get.mockRejectedValueOnce(new Error('ECONNRESET'));
    expect(await getEventJoyInvitation('d'.repeat(32))).toBeNull();
    client.set.mockRejectedValueOnce(new Error('ECONNRESET'));
    await expect(publishEventJoyInvitation(input, 'uidA')).rejects.toThrow('Davetiye kaydedilemedi');
    // Güncellemede okuma hatası → üzerine yazma denenmez
    client.get.mockRejectedValueOnce(new Error('ECONNRESET'));
    const before = client.set.mock.calls.length;
    await expect(
      publishEventJoyInvitation({ ...input, existingToken: 'e'.repeat(32) }, 'uidA')
    ).rejects.toThrow('Davetiye kaydedilemedi');
    expect(client.set.mock.calls.length).toBe(before);
  });

  it('timeout (production): yanıt vermeyen Redis 4 sn sonra fail-closed', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.useFakeTimers();
    const { publishEventJoyInvitation, getEventJoyInvitation } = await load();
    client.get.mockImplementationOnce(() => new Promise(() => {}));
    const read = getEventJoyInvitation('f'.repeat(32));
    await vi.advanceTimersByTimeAsync(4_001);
    expect(await read).toBeNull();

    client.set.mockImplementationOnce(() => new Promise(() => {}));
    const pub = publishEventJoyInvitation(input, 'uidA');
    const assertion = expect(pub).rejects.toThrow('Davetiye kaydedilemedi');
    await vi.advanceTimersByTimeAsync(4_001);
    await assertion;
  });
});

describe('subdomains — merkezi Redis istemcisi', () => {
  beforeEach(() => {
    vi.resetModules();
    store.clear();
  });

  it('Redis yoksa null / boş liste (hata fırlatmaz)', async () => {
    configured = false;
    const { getSubdomainData, getAllSubdomains } = await import('@/lib/subdomains');
    expect(await getSubdomainData('demo')).toBeNull();
    expect(await getAllSubdomains()).toEqual([]);
  });

  it('subdomain:<ad> anahtarı temizlenmiş adla okunur', async () => {
    configured = true;
    store.set('subdomain:demo-1', { value: { emoji: '🎉', createdAt: 1 } });
    const { getSubdomainData } = await import('@/lib/subdomains');
    expect(await getSubdomainData('DeMo-1!')).toEqual({ emoji: '🎉', createdAt: 1 });
    expect(client.get).toHaveBeenCalledWith('subdomain:demo-1');
  });
});
