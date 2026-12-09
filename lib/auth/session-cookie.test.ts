import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { appendClearedAuthCookie } from './session-cookie';

function prodEnv() {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('NEXT_PUBLIC_ROOT_DOMAIN', 'biletfeed.com');
  vi.stubEnv('NEXT_PUBLIC_CANONICAL_HOST', 'www.biletfeed.com');
}

function req(method: string) {
  return new NextRequest('https://www.biletfeed.com/api/auth/x', {
    method,
    headers: { origin: 'https://www.biletfeed.com', host: 'www.biletfeed.com' }
  });
}

afterEach(() => vi.unstubAllEnvs());

describe('appendClearedAuthCookie', () => {
  it('production kök alanında hem Domain hem host-only silme başlığı üretir', () => {
    prodEnv();
    const res = { headers: new Headers() };
    appendClearedAuthCookie(res, 'session');
    const sc = res.headers.getSetCookie();
    expect(sc).toHaveLength(2);
    expect(sc[0]).toMatch(/^session=; .*Max-Age=0.*Secure; Domain=\.biletfeed\.com$/);
    expect(sc[1]).not.toMatch(/Domain=/);
  });

  it('kök alan yokken (vercel.app / yerel) yalnızca host-only siler', () => {
    vi.stubEnv('NEXT_PUBLIC_ROOT_DOMAIN', '');
    vi.stubEnv('NEXT_PUBLIC_CANONICAL_HOST', '');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', '');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', '');
    const res = { headers: new Headers() };
    appendClearedAuthCookie(res, 'session');
    expect(res.headers.getSetCookie()).toEqual([
      expect.stringMatching(/^session=; Path=\/; Max-Age=0/)
    ]);
  });
});

describe('çıkış uçları Domain çerezini de siler (regresyon)', () => {
  it('logout-all: session, panel_session, scanner_gate_scope için Domain + host-only', async () => {
    prodEnv();
    const { POST } = await import('@/app/api/auth/logout-all/route');
    const sc = (await POST(req('POST'))).headers.getSetCookie();
    for (const name of ['session', 'panel_session', 'scanner_gate_scope']) {
      const mine = sc.filter((c) => c.startsWith(`${name}=`));
      expect(mine).toHaveLength(2);
      expect(mine.some((c) => c.includes('Domain=.biletfeed.com'))).toBe(true);
      expect(mine.some((c) => !c.includes('Domain='))).toBe(true);
    }
  });

  it('session DELETE: yalnızca session çerezi, iki kopya', async () => {
    prodEnv();
    const { DELETE } = await import('@/app/api/auth/session/route');
    const sc = (await DELETE(req('DELETE'))).headers.getSetCookie();
    expect(sc).toHaveLength(2);
    expect(sc.every((c) => c.startsWith('session='))).toBe(true);
    expect(sc.some((c) => c.includes('Domain=.biletfeed.com'))).toBe(true);
  });

  it('panel-session DELETE: panel_session + scanner_gate_scope, session çerezine dokunmaz', async () => {
    prodEnv();
    const { DELETE } = await import('@/app/api/auth/panel-session/route');
    const sc = (await DELETE(req('DELETE'))).headers.getSetCookie();
    expect(sc.filter((c) => c.startsWith('session='))).toHaveLength(0);
    expect(sc.filter((c) => c.startsWith('panel_session=') && c.includes('Domain=.biletfeed.com'))).toHaveLength(1);
    expect(sc).toHaveLength(4);
  });
});
