import { afterEach, describe, expect, it } from 'vitest';
import { __setSsrfLogSinkForTests, classifySsrfError, logSsrfEvent, safeHostname, SSRF_LOG_WINDOW_MS } from './ssrf-log';
import { pinnedFetch, SsrfBlockedError } from './pinned-fetch';
import { fetchPublicImageBuffer } from './safe-url';

function capture() {
  const lines: string[] = [];
  __setSsrfLogSinkForTests((l) => lines.push(l));
  return lines;
}

afterEach(() => __setSsrfLogSinkForTests(null));

describe('ssrf-log', () => {
  it('yalnızca hostname yazar; yol, sorgu dizesi ve kimlik bilgisi yazmaz', () => {
    const lines = capture();
    logSsrfEvent(new SsrfBlockedError('İç ağ adresi reddedildi'), {
      url: 'https://user:pass@internal.example/path/secret?token=abc123&email=a@b.c',
      redirectCount: 2,
      timeoutMs: 8000,
      context: { policy: 'og-image', sourceId: 'Hürriyet Müzik', requestId: 'req-1' }
    }, Date.parse('2026-12-08T10:00:00Z'));
    expect(lines).toHaveLength(1);
    const ev = JSON.parse(lines[0]);
    expect(ev).toMatchObject({
      event: 'ssrf_guard', outcome: 'blocked', timestamp: '2026-12-08T10:00:00.000Z', requestId: 'req-1',
      sourceId: 'Hürriyet Müzik', hostname: 'internal.example', blockReason: 'PRIVATE_OR_RESERVED_ADDRESS',
      redirectCount: 2, timeoutMs: 8000, policy: 'og-image'
    });
    expect(typeof ev.runtimeEnv).toBe('string');
    for (const leak of ['token', 'abc123', 'secret', 'pass', 'a@b.c', '/path']) expect(lines[0]).not.toContain(leak);
  });

  it('hata mesajını serbest metin yerine sabit koda eşler', () => {
    expect(classifySsrfError(new SsrfBlockedError('Yalnızca https adresler')).reason).toBe('NOT_HTTPS');
    expect(classifySsrfError(new SsrfBlockedError('Ana bilgisayar izin listesinde değil: x.y')).reason).toBe('HOST_NOT_ALLOWLISTED');
    expect(classifySsrfError(new Error('Zaman aşımı'))).toEqual({ reason: 'TIMEOUT', blocked: false });
    expect(classifySsrfError(new Error('Çok fazla yönlendirme')).reason).toBe('TOO_MANY_REDIRECTS');
    expect(classifySsrfError(new Error('Yanıt çok büyük')).reason).toBe('RESPONSE_TOO_LARGE');
    expect(classifySsrfError(new Error('ECONNRESET'))).toEqual({ reason: 'NETWORK_ERROR', blocked: false });
  });

  it('aynı anahtar için pencere içinde tek satır; bastırılanları sonraki satırda sayar', () => {
    const lines = capture();
    const info = { url: 'https://10.0.0.1/', redirectCount: 0, timeoutMs: 1000, context: { policy: 'p' } };
    const err = new SsrfBlockedError('İç ağ adresi reddedildi');
    const t0 = 1_000_000;
    for (let i = 0; i < 50; i++) logSsrfEvent(err, info, t0 + i);
    expect(lines).toHaveLength(1);
    logSsrfEvent(err, info, t0 + SSRF_LOG_WINDOW_MS + 1);
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[1]).suppressed).toBe(49);
    // farklı host ayrı anahtar
    logSsrfEvent(err, { ...info, url: 'https://192.168.1.1/' }, t0 + 5);
    expect(lines).toHaveLength(3);
  });

  it('ayrıştırılamayan adres için hostname null', () => {
    expect(safeHostname('not a url')).toBeNull();
    expect(safeHostname('https://Example.COM/a?b=c')).toBe('example.com');
  });

  it('pinnedFetch reddi loglar ve kararı değiştirmez (hata aynen atılır)', async () => {
    const lines = capture();
    await expect(pinnedFetch('http://example.com/x?q=1', { log: { policy: 'test' } })).rejects.toThrow('Yalnızca https');
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toMatchObject({ blockReason: 'NOT_HTTPS', hostname: 'example.com', policy: 'test', redirectCount: 0 });
    expect(lines[0]).not.toContain('q=1');
  });

  it('pinnedFetch iç ağa çözümlenen adresi reddeder ve loglar', async () => {
    const lines = capture();
    await expect(
      pinnedFetch('https://rebind.example/', { resolver: async () => [{ address: '169.254.169.254', family: 4 }], log: { policy: 'test' } })
    ).rejects.toBeInstanceOf(SsrfBlockedError);
    expect(JSON.parse(lines[0]).blockReason).toBe('PRIVATE_OR_RESERVED_ADDRESS');
  });

  it('fetchPublicImageBuffer erken iç ağ reddi de loglanır (varsayılan politika public-image)', async () => {
    const lines = capture();
    await expect(fetchPublicImageBuffer('https://127.0.0.1/a.png')).rejects.toBeInstanceOf(SsrfBlockedError);
    expect(JSON.parse(lines[0])).toMatchObject({ policy: 'public-image', hostname: '127.0.0.1', blockReason: 'PRIVATE_OR_RESERVED_ADDRESS' });
  });
});
