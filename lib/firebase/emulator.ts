/**
 * Firebase Auth Emulator — yalnızca izole yerel test ortamı için.
 *
 * Emulator yalnızca TÜM koşullar sağlanırsa etkinleşir; biri eksikse istek
 * gerçek Firebase'e değil hataya düşer (fail-closed):
 *  - Vercel dışı (VERCEL / VERCEL_ENV tanımsız),
 *  - host loopback (127.0.0.1 / localhost / [::1]) ve port içerir,
 *  - proje kimliği `demo-` ile başlar (Firebase "demo project": gerçek bulut
 *    kaynağına erişemez),
 *  - sunucuda gerçek servis hesabı (FIREBASE_SERVICE_ACCOUNT_JSON /
 *    FIREBASE_ADMIN_PRIVATE_KEY) tanımlı değildir.
 *
 * Production'da emulator token'ları kabul edilemez: production projesi `biletfeed`
 * (demo- değil) ve Vercel'de çalışır; build de emulator değişkeniyle başarısız olur
 * (next.config.ts → assertNoEmulatorOnVercel).
 */

export const DEMO_PROJECT_PREFIX = 'demo-';
const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost|\[::1\]):\d{2,5}$/;

export class FirebaseEmulatorMisconfiguredError extends Error {
  constructor(readonly problems: string[]) {
    super(`Firebase emulator yapılandırması güvensiz: ${problems.join('; ')}`);
    this.name = 'FirebaseEmulatorMisconfiguredError';
  }
}

type Env = Record<string, string | undefined>;

export function isLoopbackEmulatorHost(host: string | undefined): boolean {
  return Boolean(host && LOOPBACK_HOST.test(host.trim()));
}

function emulatorProblems(host: string, env: Env, projectId: string | undefined): string[] {
  const problems: string[] = [];
  if (env.VERCEL || env.VERCEL_ENV) problems.push('Vercel ortamında emulator kullanılamaz');
  if (!isLoopbackEmulatorHost(host)) problems.push('emulator host loopback değil');
  if (!projectId?.startsWith(DEMO_PROJECT_PREFIX)) {
    problems.push(`proje kimliği "${DEMO_PROJECT_PREFIX}" ile başlamalı`);
  }
  return problems;
}

/**
 * Sunucu: `FIREBASE_AUTH_EMULATOR_HOST` tanımlıysa güvenli olduğunu doğrular ve
 * host'u döner; tanımlı değilse null (gerçek Firebase). Güvensizse hata fırlatır.
 */
export function resolveServerAuthEmulatorHost(env: Env = process.env): string | null {
  const host = env.FIREBASE_AUTH_EMULATOR_HOST?.trim();
  if (!host) return null;
  const problems = emulatorProblems(host, env, env.NEXT_PUBLIC_FIREBASE_PROJECT_ID);
  if (env.FIREBASE_ADMIN_PROJECT_ID && env.FIREBASE_ADMIN_PROJECT_ID !== env.NEXT_PUBLIC_FIREBASE_PROJECT_ID) {
    problems.push('Admin ve istemci proje kimliği farklı');
  }
  if (env.FIREBASE_SERVICE_ACCOUNT_JSON || env.FIREBASE_ADMIN_PRIVATE_KEY) {
    problems.push('gerçek servis hesabı tanımlı');
  }
  if (problems.length) throw new FirebaseEmulatorMisconfiguredError(problems);
  return host;
}

/**
 * İstemci: NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST build sırasında gömülür.
 * Tanımlıysa yalnızca demo- proje + loopback sayfa adresinde emulator URL'i döner;
 * aksi halde hata (gerçek Firebase'e sessizce düşmez).
 */
export function resolveClientAuthEmulatorUrl(): string | null {
  const host = process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST?.trim();
  if (!host) return null;
  const problems = emulatorProblems(host, {}, process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID);
  if (typeof window !== 'undefined') {
    const pageHost = window.location.hostname;
    if (!/^(127\.0\.0\.1|localhost|\[::1\]|[a-z0-9-]+\.localhost)$/.test(pageHost)) {
      problems.push('sayfa loopback adresinde değil');
    }
  }
  if (problems.length) throw new FirebaseEmulatorMisconfiguredError(problems);
  return `http://${host}`;
}

/** Build zamanı: Vercel'de emulator değişkeni varsa build başarısız olur. */
export function assertNoEmulatorOnVercel(env: Env = process.env): void {
  if (!(env.VERCEL || env.VERCEL_ENV)) return;
  const offending = ['FIREBASE_AUTH_EMULATOR_HOST', 'NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST'].filter(
    (k) => env[k]?.trim()
  );
  if (offending.length) {
    throw new FirebaseEmulatorMisconfiguredError([
      `Vercel build'inde emulator değişkeni tanımlı: ${offending.join(', ')}`
    ]);
  }
}

/** Build zamanı CSP: yalnızca Vercel dışı + loopback emulator için connect-src kaynağı. */
export function emulatorCspSource(env: Env = process.env): string | null {
  if (env.VERCEL || env.VERCEL_ENV) return null;
  const host = env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST?.trim();
  return host && isLoopbackEmulatorHost(host) ? `http://${host}` : null;
}
