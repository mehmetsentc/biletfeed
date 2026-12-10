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
