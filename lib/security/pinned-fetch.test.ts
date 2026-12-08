import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  createPinnedLookup,
  hostAllowlistFor,
  isBlockedAddress,
  isHostAllowed,
  pinnedFetch,
  resolvePinnedAddress,
  SsrfBlockedError,
  type Resolver
} from '@/lib/security/pinned-fetch';

const PUBLIC_V4 = '93.184.216.34';
const PUBLIC_V6 = '2606:2800:220:1:248:1893:25c8:1946';

type FakeReply = { status: number; headers?: Record<string, string>; body?: Buffer | string };
type Captured = { url: string; options: Record<string, unknown>; connectedTo?: string };

/** Sahte taşıma katmanı: Node'un yaptığı gibi bağlanmadan önce options.lookup'ı çağırır. */
function fakeTransport(replies: Record<string, FakeReply>, captured: Captured[], opts: { skipLookup?: boolean } = {}) {
  return ((url: URL, options: Record<string, unknown>, cb: (res: unknown) => void) => {
    const req = new EventEmitter() as EventEmitter & { end: () => void; destroy: () => void };
    const entry: Captured = { url: url.toString(), options };
    captured.push(entry);
    req.destroy = () => undefined;
    req.end = () => {
      const respond = (address: string | null) => {
        entry.connectedTo = address ?? undefined;
        const reply = replies[url.toString()] ?? { status: 404 };
        const res = new PassThrough() as PassThrough & Record<string, unknown>;
        res.statusCode = reply.status;
        res.headers = reply.headers ?? {};
        res.socket = { remoteAddress: address };
        cb(res);
        res.end(reply.body ?? '');
      };
      if (opts.skipLookup) return respond('10.0.0.9');
      const lookup = options.lookup as (h: string, o: unknown, c: (e: Error | null, a?: unknown) => void) => void;
      lookup(url.hostname, { all: true }, (err, addrs) => {
        if (err) return req.emit('error', err);
        respond((addrs as Array<{ address: string }>)[0].address);
      });
    };
    return req;
  }) as never;
}

const staticResolver = (map: Record<string, string[]>): Resolver => async (host) =>
  (map[host] ?? []).map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));

describe('isBlockedAddress — IPv4/IPv6 özel, loopback, link-local, metadata', () => {
  it.each([
    '127.0.0.1', '127.255.255.254', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1',
    '169.254.169.254', '169.254.170.2', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '192.0.2.1', '198.18.0.1', '203.0.113.5',
    '::1', '::', '::ffff:127.0.0.1', '::ffff:169.254.169.254', '::ffff:7f00:1', 'fe80::1', 'fe80::1%eth0',
    'fc00::1', 'fd00:ec2::254', 'ff02::1', '64:ff9b::a9fe:a9fe', '2002:7f00:1::1', '2001::1', '2001:db8::1',
    'not-an-ip', ''
  ])('%s yasak', (ip) => {
    expect(isBlockedAddress(ip)).toBe(true);
  });
  it.each([PUBLIC_V4, '8.8.8.8', '1.1.1.1', '172.32.0.1', '100.128.0.1', PUBLIC_V6, '2a00:1450:4001:80b::200e'])('%s izinli', (ip) => {
    expect(isBlockedAddress(ip)).toBe(false);
  });
});

describe('resolvePinnedAddress — tüm DNS sonuçları doğrulanır', () => {
  it('karışık (herkese açık + iç ağ) sonuç reddedilir', async () => {
    await expect(resolvePinnedAddress('mixed.test', staticResolver({ 'mixed.test': [PUBLIC_V4, '10.0.0.1'] }))).rejects.toBeInstanceOf(SsrfBlockedError);
  });
  it('boş sonuç, localhost, .internal reddedilir', async () => {
    await expect(resolvePinnedAddress('none.test', staticResolver({}))).rejects.toThrow(/DNS sonucu yok/);
    await expect(resolvePinnedAddress('localhost', staticResolver({ localhost: [PUBLIC_V4] }))).rejects.toThrow();
    await expect(resolvePinnedAddress('metadata.google.internal', staticResolver({}))).rejects.toThrow();
  });
  it('IP literal çözümleyiciye gitmeden doğrulanır', async () => {
    await expect(resolvePinnedAddress('169.254.169.254')).rejects.toBeInstanceOf(SsrfBlockedError);
    await expect(resolvePinnedAddress('[::1]')).rejects.toBeInstanceOf(SsrfBlockedError);
  });
  it('herkese açık adres sabitlenir', async () => {
    const r = await resolvePinnedAddress('ok.test', staticResolver({ 'ok.test': [PUBLIC_V4] }));
    expect(r).toEqual({ address: PUBLIC_V4, family: 4 });
  });
  it('createPinnedLookup: all=true ve tekli imza', async () => {
    const pinned: string[] = [];
    const lookup = createPinnedLookup(staticResolver({ 'ok.test': [PUBLIC_V6] }), (a) => pinned.push(a.address));
    const all = await new Promise((res) => lookup('ok.test', { all: true }, (_e, a) => res(a)));
    expect(all).toEqual([{ address: PUBLIC_V6, family: 6 }]);
    const single = await new Promise((res) => lookup('ok.test', {}, (_e, a, f) => res([a, f])));
    expect(single).toEqual([PUBLIC_V6, 6]);
    expect(pinned).toEqual([PUBLIC_V6, PUBLIC_V6]);
  });
});

describe('pinnedFetch — DNS rebinding, yönlendirme, izin listesi, sınırlar', () => {
  it('DNS rebinding: ilk çözümleme herkese açık, sonraki iç ağ → yönlendirme adımında reddedilir; bağlantı yalnızca doğrulanan IP', async () => {
    let calls = 0;
    const rebinding: Resolver = async () => {
      calls += 1;
      return [{ address: calls === 1 ? PUBLIC_V4 : '169.254.169.254', family: 4 }];
    };
    const captured: Captured[] = [];
    const transport = fakeTransport(
      { 'https://rebind.test/feed': { status: 302, headers: { location: 'https://rebind.test/feed2' } } },
      captured
    );
    await expect(pinnedFetch('https://rebind.test/feed', { resolver: rebinding, transport })).rejects.toBeInstanceOf(SsrfBlockedError);
    expect(captured[0].connectedTo).toBe(PUBLIC_V4);
    expect(captured[1].connectedTo).toBeUndefined();
  });

  it('TLS doğrulaması açık, SNI ana bilgisayar adı, bağlantı havuzu yok', async () => {
    const captured: Captured[] = [];
    const transport = fakeTransport({ 'https://ok.test/a': { status: 200, headers: { 'content-type': 'text/xml' }, body: '<rss/>' } }, captured);
    const res = await pinnedFetch('https://ok.test/a', { resolver: staticResolver({ 'ok.test': [PUBLIC_V4] }), transport });
    expect(res.body.toString()).toBe('<rss/>');
    expect(res.remoteAddress).toBe(PUBLIC_V4);
    expect(captured[0].options.rejectUnauthorized).toBe(true);
    expect(captured[0].options.servername).toBe('ok.test');
    expect(captured[0].options.agent).toBe(false);
    expect(typeof captured[0].options.lookup).toBe('function');
  });

  it('yönlendirme iç ağ IP literaline / http / farklı porta → reddedilir', async () => {
    for (const location of ['https://127.0.0.1/x', 'http://ok.test/x', 'https://ok.test:8443/x', 'https://user:pw@ok.test/x']) {
      const transport = fakeTransport({ 'https://ok.test/a': { status: 301, headers: { location } } }, []);
      await expect(pinnedFetch('https://ok.test/a', { resolver: staticResolver({ 'ok.test': [PUBLIC_V4] }), transport })).rejects.toBeInstanceOf(SsrfBlockedError);
    }
  });

  it('alternatif IPv4 gösterimleri (ondalık, onaltılık, sekizlik, kısaltılmış) ve IPv4-eşlemeli IPv6 literal reddedilir; bağlantı kurulmaz', async () => {
    const captured: Captured[] = [];
    const transport = fakeTransport({}, captured);
    const never: Resolver = async () => { throw new Error('çözümleyici çağrılmamalı'); };
    for (const raw of [
      'https://2130706433/', 'https://0x7f000001/', 'https://0x7f.0.0.1/', 'https://0177.0.0.1/', 'https://127.1/',
      'https://[::ffff:127.0.0.1]/', 'https://[::ffff:a9fe:a9fe]/', 'https://169.254.169.254/', 'https://[fd00:ec2::254]/'
    ]) {
      await expect(pinnedFetch(raw, { resolver: never, transport })).rejects.toBeInstanceOf(SsrfBlockedError);
    }
    expect(captured).toHaveLength(0);
  });

  it('zaman aşımı: yanıt gelmezse istek iptal edilir', async () => {
    const hanging = ((url: URL, options: Record<string, unknown>) => {
      const req = new EventEmitter() as EventEmitter & { end: () => void; destroy: (e?: Error) => void };
      req.end = () => {};
      req.destroy = (e?: Error) => { queueMicrotask(() => req.emit('error', e ?? new Error('destroyed'))); };
      return req;
    }) as unknown as NonNullable<Parameters<typeof pinnedFetch>[1]>['transport'];
    await expect(
      pinnedFetch('https://ok.test/slow', { resolver: staticResolver({ 'ok.test': [PUBLIC_V4] }), transport: hanging, timeoutMs: 50 })
    ).rejects.toThrow();
  });

  it('kaynak bazlı izin listesi: başka ana bilgisayara yönlendirme reddedilir, alt alan adı kabul', async () => {
    const allowedHosts = hostAllowlistFor('https://www.kaynak.test/rss');
    expect(isHostAllowed('kaynak.test', allowedHosts)).toBe(true);
    expect(isHostAllowed('cdn.kaynak.test', allowedHosts)).toBe(true);
    expect(isHostAllowed('kaynak.test.evil.test', allowedHosts)).toBe(false);
    const resolver = staticResolver({ 'www.kaynak.test': [PUBLIC_V4], 'evil.test': [PUBLIC_V4] });
    const transport = fakeTransport({ 'https://www.kaynak.test/rss': { status: 302, headers: { location: 'https://evil.test/rss' } } }, []);
    await expect(pinnedFetch('https://www.kaynak.test/rss', { resolver, transport, allowedHosts })).rejects.toThrow(/izin listesinde değil/);
  });

  it('en fazla 3 yönlendirme', async () => {
    const replies: Record<string, FakeReply> = {};
    for (let i = 0; i < 5; i++) replies[`https://ok.test/${i}`] = { status: 302, headers: { location: `/${i + 1}` } };
    await expect(
      pinnedFetch('https://ok.test/0', { resolver: staticResolver({ 'ok.test': [PUBLIC_V4] }), transport: fakeTransport(replies, []) })
    ).rejects.toThrow(/Çok fazla yönlendirme/);
  });

  it('boyut sınırı akışta ve açılmış gövdede (gzip bombası) uygulanır', async () => {
    const resolver = staticResolver({ 'ok.test': [PUBLIC_V4] });
    const big = fakeTransport({ 'https://ok.test/a': { status: 200, body: Buffer.alloc(5000) } }, []);
    await expect(pinnedFetch('https://ok.test/a', { resolver, transport: big, maxBytes: 1000 })).rejects.toThrow(/çok büyük/);
    const bomb = zlib.gzipSync(Buffer.alloc(5_000_000));
    expect(bomb.length).toBeLessThan(10_000);
    const gz = fakeTransport({ 'https://ok.test/a': { status: 200, headers: { 'content-encoding': 'gzip' }, body: bomb } }, []);
    await expect(pinnedFetch('https://ok.test/a', { resolver, transport: gz, maxBytes: 100_000 })).rejects.toThrow(/çok büyük/);
  });

  it('beklenmeyen içerik türü reddedilir', async () => {
    const transport = fakeTransport({ 'https://ok.test/a': { status: 200, headers: { 'content-type': 'application/octet-stream' }, body: 'x' } }, []);
    await expect(
      pinnedFetch('https://ok.test/a', { resolver: staticResolver({ 'ok.test': [PUBLIC_V4] }), transport, acceptContentType: (t) => t.startsWith('text/') })
    ).rejects.toThrow(/içerik türü/);
  });

  it('fail-closed: sabitleme yapılmadan bağlanılırsa yanıt kullanılmaz', async () => {
    const transport = fakeTransport({ 'https://ok.test/a': { status: 200, body: 'gizli' } }, [], { skipLookup: true });
    await expect(pinnedFetch('https://ok.test/a', { resolver: staticResolver({ 'ok.test': [PUBLIC_V4] }), transport })).rejects.toThrow(/sabitleme/);
  });

  it('gerçek https.request bizim lookup fonksiyonumuzu kullanır (iç ağ çözümlemesi bağlanmadan reddedilir)', async () => {
    const resolver: Resolver = async () => [{ address: '127.0.0.1', family: 4 }];
    await expect(pinnedFetch('https://pin-check.invalid/x', { resolver, timeoutMs: 3000 })).rejects.toBeInstanceOf(SsrfBlockedError);
  });
});
