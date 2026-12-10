import { describe, expect, it } from 'vitest';
import { resolveSiteBaseUrl } from './domain';

const BRANCH = 'biletfeed-git-staging-launch-03-shenteam1.vercel.app';

describe('resolveSiteBaseUrl', () => {
  it('açık yapılandırma her zaman önceliklidir (production canonical)', () => {
    expect(
      resolveSiteBaseUrl({
        NEXT_PUBLIC_SITE_URL: 'https://biletfeed.com/',
        VERCEL_ENV: 'production',
        NODE_ENV: 'production'
      })
    ).toBe('https://biletfeed.com');
  });

  it('production: canonical host env ile https', () => {
    expect(
      resolveSiteBaseUrl({
        NEXT_PUBLIC_CANONICAL_HOST: 'biletfeed.com',
        VERCEL_ENV: 'production',
        NODE_ENV: 'production'
      })
    ).toBe('https://biletfeed.com');
  });

  it('staging/Preview: localhost yerine dalın Vercel adresi', () => {
    expect(
      resolveSiteBaseUrl({
        VERCEL_ENV: 'preview',
        NODE_ENV: 'production',
        VERCEL_BRANCH_URL: BRANCH,
        VERCEL_URL: 'biletfeed-abc123-shenteam1.vercel.app'
      })
    ).toBe(`https://${BRANCH}`);
    expect(
      resolveSiteBaseUrl({
        NEXT_PUBLIC_VERCEL_ENV: 'preview',
        NODE_ENV: 'production',
        NEXT_PUBLIC_VERCEL_BRANCH_URL: BRANCH
      })
    ).toBe(`https://${BRANCH}`);
  });

  it('Preview: geçersiz/zararlı sistem değeri kullanılmaz', () => {
    const url = resolveSiteBaseUrl({
      VERCEL_ENV: 'preview',
      NODE_ENV: 'production',
      VERCEL_BRANCH_URL: 'evil.example/@x',
      VERCEL_URL: 'localhost:3000'
    });
    expect(url).not.toMatch(/evil/);
  });

  it('production yapılandırma eksikse localhost yerine Vercel production adresi', () => {
    expect(
      resolveSiteBaseUrl({
        VERCEL_ENV: 'production',
        NODE_ENV: 'production',
        VERCEL_PROJECT_PRODUCTION_URL: 'biletfeed.com'
      })
    ).toBe('https://biletfeed.com');
  });

  it('yerel geliştirme localhost kalır', () => {
    expect(resolveSiteBaseUrl({ NODE_ENV: 'development' })).toBe('http://localhost:3000');
  });

  it('şehir alt alanı kök domain env ile bozulmaz', () => {
    expect(
      resolveSiteBaseUrl({
        NEXT_PUBLIC_ROOT_DOMAIN: 'www.biletfeed.com',
        NODE_ENV: 'production',
        VERCEL_ENV: 'production'
      })
    ).toBe('https://biletfeed.com');
  });
});
