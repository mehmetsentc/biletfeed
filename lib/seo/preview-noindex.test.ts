import { afterEach, describe, expect, it, vi } from 'vitest';

describe('Preview noindex', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('preview robots.txt her şeyi kapatır ve site haritası ilan etmez', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    const robots = (await import('@/app/robots')).default();
    expect(robots.rules).toEqual([{ userAgent: '*', disallow: '/' }]);
    expect(robots.sitemap).toBeUndefined();
  });

  it('production robots.txt herkese açık sayfalara izin verir, özel alanları kapatır', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    const robots = (await import('@/app/robots')).default();
    const rule = Array.isArray(robots.rules) ? robots.rules[0]! : robots.rules;
    expect(rule.allow).toBe('/');
    expect(rule.disallow).toEqual(expect.arrayContaining(['/admin/', '/organizator-panel/', '/profil', '/api/']));
    expect(robots.sitemap).toMatch(/sitemap\.xml$/);
  });

  it('preview dağıtımında her yanıta X-Robots-Tag noindex eklenir; production\'da eklenmez', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    const preview = await (await import('@/next.config')).default.headers!();
    expect(preview.some((h) => h.headers.some((x) => x.key === 'X-Robots-Tag' && /noindex/.test(x.value)))).toBe(true);
    vi.resetModules();
    vi.stubEnv('VERCEL_ENV', 'production');
    const prod = await (await import('@/next.config')).default.headers!();
    expect(prod.some((h) => h.headers.some((x) => x.key === 'X-Robots-Tag'))).toBe(false);
  });
});

describe('Token taşıyan bilet sayfalarında Referrer-Policy', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('bilet/davetiye/yazdırma yollarında no-referrer, genel kuraldan sonra gelir (onu ezer)', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    const mod = await import('@/next.config');
    const rules = await mod.default.headers!();
    const generalIdx = rules.findIndex((r) => r.source === '/:path*' && r.headers.some((h) => h.key === 'Referrer-Policy'));
    for (const source of ['/bilet/:path*', '/davetiye/:path*', '/biletlerim/:id/yazdir', '/eventjoy/i/:path*']) {
      const idx = rules.findIndex((r) => r.source === source && r.headers.some((h) => h.key === 'Referrer-Policy' && h.value === 'no-referrer'));
      expect(idx, source).toBeGreaterThan(generalIdx);
    }
  });
});

/**
 * Vercel'de vercel.json `headers` kuralları next.config başlıklarını ezer (staging'de
 * ölçüldü: next.config no-referrer verse de yanıt strict-origin-when-cross-origin idi).
 * Bu yüzden token taşıyan yollar vercel.json'da da no-referrer almalı.
 */
describe('vercel.json Referrer-Policy', () => {
  type Rule = { source: string; headers: { key: string; value: string }[] };
  async function policiesFor(path: string): Promise<string[]> {
    const { readFileSync } = await import('node:fs');
    const config = JSON.parse(readFileSync('vercel.json', 'utf8')) as { headers: Rule[] };
    return config.headers
      .filter((rule) => new RegExp(`^${rule.source}$`).test(path))
      .flatMap((rule) => rule.headers.filter((h) => h.key.toLowerCase() === 'referrer-policy'))
      .map((h) => h.value);
  }

  it.each([
    '/bilet/ABCDEF123',
    '/bilet/ABCDEF123/pdf',
    '/davetiye/xyz',
    '/eventjoy/i/xyz',
    '/biletlerim/abc-123/yazdir'
  ])('%s yalnız no-referrer alır', async (path) => {
    expect(await policiesFor(path)).toEqual(['no-referrer']);
  });

  it.each(['/', '/biletlerim', '/biletlerim/abc-123', '/etkinlik/x', '/feed'])(
    '%s genel politikayı alır',
    async (path) => {
      expect(await policiesFor(path)).toEqual(['strict-origin-when-cross-origin']);
    }
  );
});
