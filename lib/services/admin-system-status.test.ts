import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildConfigStatus, CRON_JOBS, type StatusRow } from './admin-system-status';

const rows = (env: Record<string, string>) => buildConfigStatus(env).flatMap((g) => g.rows);
const row = (env: Record<string, string>, id: string) => rows(env).find((r) => r.id === id) as StatusRow;

describe('sistem durumu', () => {
  it('ortam değişkeni varken bile hiçbir satır "test edildi" değildir (dış çağrı yok)', () => {
    const all = rows({ VERCEL_ENV: 'production', IYZICO_API_KEY: 'k', IYZICO_SECRET_KEY: 's', RESEND_API_KEY: 'r' });
    expect(all.some((r) => r.state === 'tested_ok')).toBe(false);
  });

  it('gizli değer döndürmez', () => {
    const secret = 'super-secret-value-123';
    const json = JSON.stringify(
      buildConfigStatus({
        VERCEL_ENV: 'production',
        IYZICO_API_KEY: secret,
        IYZICO_SECRET_KEY: secret,
        PARASUT_PASSWORD: secret,
        NEXTAUTH_SECRET: secret,
        RESEND_API_KEY: secret,
        CRON_SECRET: secret
      })
    );
    expect(json).not.toContain(secret);
  });

  it('Preview ortamında canlı iyzico anahtarı engelli görünür', () => {
    const r = row({ VERCEL_ENV: 'preview', IYZICO_API_KEY: 'live', IYZICO_SECRET_KEY: 's', IYZICO_BASE_URL: 'https://api.iyzipay.com' }, 'iyzico');
    expect(r.state).toBe('disabled');
  });

  it('sandbox anahtarı sandbox olarak tanınır', () => {
    const r = row({ VERCEL_ENV: 'preview', IYZICO_API_KEY: 'sandbox-abc', IYZICO_SECRET_KEY: 'sandbox-x' }, 'iyzico');
    expect(r.state).toBe('configured');
    expect(r.detail).toMatch(/Sandbox/);
  });

  it('feed otomatik yayın Preview’da her zaman kapalı', () => {
    expect(row({ VERCEL_ENV: 'preview', FEED_DAILY_AUTOPUBLISH: 'on' }, 'feed-autopublish').state).toBe('disabled');
  });

  it('Preview’da Resend ayarlı olsa da gönderim kapalı görünür', () => {
    expect(row({ VERCEL_ENV: 'preview', RESEND_API_KEY: 'x' }, 'resend').state).toBe('disabled');
  });

  it('cron listesi vercel.json ile aynı', () => {
    const vercel = JSON.parse(readFileSync('vercel.json', 'utf8')) as { crons: Array<{ path: string; schedule: string }> };
    expect(CRON_JOBS.map(({ path, schedule }) => ({ path, schedule }))).toEqual(vercel.crons);
  });
});

describe('bilgi satırları', () => {
  it('ortam ve sürüm sağlık durumu gibi gösterilmez', () => {
    const all = buildConfigStatus({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_SHA: 'abcdef1234' }).flatMap((g) => g.rows);
    expect(all.find((r) => r.id === 'deployment')?.state).toBe('info');
    expect(all.find((r) => r.id === 'commit')?.state).toBe('info');
  });
});
