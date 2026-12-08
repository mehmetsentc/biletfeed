import { describe, it, expect } from 'vitest';
import { runStaticPreflight } from './preflight';

const good = {
  NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'demo-biletfeed-auth',
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  DATABASE_URL: 'postgresql://u:p@localhost:5432/auth_e2e',
  NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: 'demo-biletfeed-auth.appspot.com'
};

const failing = (env: Record<string, string>) =>
  runStaticPreflight(env, '/nonexistent').filter((c) => !c.ok).map((c) => c.name);

describe('auth E2E preflight', () => {
  it('izole ortam geçer', () => {
    expect(failing(good)).toEqual([]);
  });
  it.each([
    ['production proje', { NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'biletfeed' }, 'Demo Firebase proje kimliği'],
    ['Neon DB', { DATABASE_URL: 'postgresql://u:p@ep-x-pooler.eu-central-1.aws.neon.tech/db' }, 'Yerel PostgreSQL'],
    ['servis hesabı', { FIREBASE_ADMIN_PRIVATE_KEY: 'x' }, 'Production Firebase kimlik bilgisi yok'],
    ['prod bucket', { NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: 'biletfeed.firebasestorage.app' }, 'Production Storage kapalı'],
    ['Resend', { RESEND_API_KEY: 'x' }, 'Gerçek e-posta/push/SMS kapalı'],
    ['iyzico', { IYZICO_API_KEY: 'x' }, 'Gerçek ödeme/fatura sağlayıcıları kapalı'],
    ['AI', { GEMINI_API_KEY: 'x' }, 'Ücretli AI çağrıları kapalı'],
    ['Redis', { UPSTASH_REDIS_REST_URL: 'x' }, 'Production Redis yok'],
    ['Vercel', { VERCEL_ENV: 'preview' }, 'Vercel dışı'],
    ['uzak emulator', { FIREBASE_AUTH_EMULATOR_HOST: 'x.com:9099', NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST: 'x.com:9099' }, 'Yerel emulator host']
  ])('%s → fail', (_l, extra, name) => {
    expect(failing({ ...good, ...extra })).toContain(name);
  });
});
