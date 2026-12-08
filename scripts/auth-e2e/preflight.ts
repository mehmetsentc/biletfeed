/**
 * Auth E2E ön kontrolü — izole ortam doğrulanmadan hiçbir test çalışmaz (fail-closed).
 * Değerler asla yazdırılmaz; yalnızca değişken adları ve kontrol sonuçları.
 */
import { existsSync } from 'fs';
import { resolve } from 'path';

type Env = Record<string, string | undefined>;
export type PreflightCheck = { name: string; ok: boolean; detail: string };

const LOOPBACK = /^(127\.0\.0\.1|localhost|\[::1\]):\d{2,5}$/;
const PROD_FIREBASE_PROJECT = 'biletfeed';

function set(env: Env, k: string): boolean {
  return Boolean(env[k]?.trim());
}

function dbHostIsLocal(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(u.hostname);
  } catch {
    return false;
  }
}

export function runStaticPreflight(env: Env = process.env, cwd = process.cwd()): PreflightCheck[] {
  const checks: PreflightCheck[] = [];
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });

  const project = env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? '';
  add('Demo Firebase proje kimliği', project.startsWith('demo-') && project !== PROD_FIREBASE_PROJECT,
    'NEXT_PUBLIC_FIREBASE_PROJECT_ID demo- ile başlamalı');
  add('Admin/istemci aynı proje', !set(env, 'FIREBASE_ADMIN_PROJECT_ID') || env.FIREBASE_ADMIN_PROJECT_ID === project,
    'FIREBASE_ADMIN_PROJECT_ID tanımlıysa istemciyle aynı olmalı');
  const h1 = env.FIREBASE_AUTH_EMULATOR_HOST?.trim();
  const h2 = env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST?.trim();
  add('Yerel emulator host', Boolean(h1 && h2 && h1 === h2 && LOOPBACK.test(h1)),
    'FIREBASE_AUTH_EMULATOR_HOST = NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST, loopback:port');
  add('Vercel dışı', !set(env, 'VERCEL') && !set(env, 'VERCEL_ENV'), 'VERCEL / VERCEL_ENV tanımsız olmalı');

  add('Yerel PostgreSQL', dbHostIsLocal(env.DATABASE_URL), 'DATABASE_URL host localhost olmalı');
  const prodDb = ['DATABASE_URL', 'DIRECT_URL', 'DIRECT_DATABASE_URL', 'DB_INTEGRATION_URL'].filter(
    (k) => set(env, k) && !dbHostIsLocal(env[k])
  );
  add('Production DB adresi yok', prodDb.length === 0, prodDb.length ? `yerel olmayan: ${prodDb.join(', ')}` : 'tüm DB adresleri yerel');

  const creds = ['FIREBASE_SERVICE_ACCOUNT_JSON', 'FIREBASE_ADMIN_PRIVATE_KEY', 'FIREBASE_ADMIN_CLIENT_EMAIL'].filter((k) => set(env, k));
  const credFile = resolve(cwd, env.FIREBASE_SERVICE_ACCOUNT_PATH || 'firebase-admin.json');
  add('Production Firebase kimlik bilgisi yok', creds.length === 0 && !existsSync(credFile),
    creds.length ? `tanımlı: ${creds.join(', ')}` : existsSync(credFile) ? 'servis hesabı dosyası mevcut' : 'yok');

  const buckets = ['NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET', 'FIREBASE_STORAGE_BUCKET'].filter(
    (k) => set(env, k) && !env[k]!.startsWith('demo-')
  );
  add('Production Storage kapalı', buckets.length === 0, buckets.length ? `demo- olmayan bucket: ${buckets.join(', ')}` : 'bucket yok/demo');

  const outbound = ['RESEND_API_KEY', 'FIREBASE_MESSAGING_SERVER_KEY', 'NETGSM_PASSWORD', 'TWILIO_AUTH_TOKEN'].filter((k) => set(env, k));
  add('Gerçek e-posta/push/SMS kapalı', outbound.length === 0 && env.PREVIEW_OUTBOUND_MESSAGES !== 'true',
    outbound.length ? `tanımlı: ${outbound.join(', ')}` : 'anahtar yok');

  const pay = Object.keys(env).filter((k) => /^(IYZICO_|TOSLA_|PARASUT_|EINVOICE_)/.test(k) && set(env, k));
  const provider = env.PAYMENT_PROVIDER?.trim();
  add('Gerçek ödeme/fatura sağlayıcıları kapalı', pay.length === 0 && (!provider || provider === 'mock' || provider === 'free'),
    pay.length ? `tanımlı: ${pay.join(', ')}` : `PAYMENT_PROVIDER=${provider ? 'tanımlı' : 'yok'}`);

  const ai = ['GEMINI_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'TAVILY_API_KEY', 'AI_GATEWAY_API_KEY', 'GOOGLE_PLACES_API_KEY'].filter((k) => set(env, k));
  add('Ücretli AI çağrıları kapalı', ai.length === 0 && env.AI_ENABLED !== 'true' && env.SCRAPER_AI_ENABLED !== 'true',
    ai.length ? `tanımlı: ${ai.join(', ')}` : 'anahtar yok');

  const redis = ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'KV_REST_API_URL', 'KV_REST_API_TOKEN'].filter((k) => set(env, k));
  add('Production Redis yok', redis.length === 0, redis.length ? `tanımlı: ${redis.join(', ')}` : 'yok');

  return checks;
}

export async function checkEmulatorReachable(env: Env = process.env): Promise<PreflightCheck> {
  const host = env.FIREBASE_AUTH_EMULATOR_HOST;
  try {
    const res = await fetch(`http://${host}/emulator/v1/projects/${env.NEXT_PUBLIC_FIREBASE_PROJECT_ID}/config`);
    return { name: 'Emulator erişilebilir', ok: res.ok, detail: `HTTP ${res.status}` };
  } catch {
    return { name: 'Emulator erişilebilir', ok: false, detail: 'bağlantı yok' };
  }
}

export async function assertIsolatedEnvironment(env: Env = process.env): Promise<PreflightCheck[]> {
  const checks = [...runStaticPreflight(env), await checkEmulatorReachable(env)];
  const failed = checks.filter((c) => !c.ok);
  if (failed.length) {
    const msg = failed.map((c) => `✗ ${c.name}: ${c.detail}`).join('\n');
    throw new Error(`İzole test ortamı doğrulanamadı (fail-closed):\n${msg}`);
  }
  return checks;
}

if (process.argv[1]?.endsWith('preflight.ts')) {
  assertIsolatedEnvironment()
    .then((checks) => {
      for (const c of checks) console.log(`✓ ${c.name} — ${c.detail}`);
    })
    .catch((err: Error) => {
      console.error(err.message);
      process.exit(1);
    });
}
