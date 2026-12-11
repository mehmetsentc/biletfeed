/**
 * Dağıtım ortamı ve canlı yan etki korumaları (GÖREV 01.2).
 *
 * Neden: Vercel Preview build'leri `NODE_ENV=production` ile çalışır; bu yüzden
 * `NODE_ENV` ortamı ayırt etmek için YETERLİ DEĞİLDİR. Gerçek ortam Vercel'in
 * sistem değişkeni `VERCEL_ENV` ile (production | preview | development)
 * belirlenir. Preview ortamı şu an production veritabanını ve bazı canlı
 * sağlayıcı anahtarlarını görebildiği için:
 *
 * - Canlı ödeme/iade/e-fatura çağrıları YALNIZCA `VERCEL_ENV=production`'da
 *   yapılır. Diğer her durumda (preview, yerel, bilinmeyen) yalnızca iyzico
 *   sandbox adresi kabul edilir; aksi halde istek reddedilir (fail-closed).
 * - Preview'da e-posta ve push gönderilmez (`PREVIEW_OUTBOUND_MESSAGES=true`
 *   ile yalnızca test altyapısı bağlandığında açılabilir).
 * - Preview'da veritabanı salt okunurdur (`PREVIEW_DB_ISOLATED=true` yalnızca
 *   Preview'a ayrı/izole bir veritabanı bağlandığında verilmelidir).
 *
 * Production'da bu fonksiyonların hiçbiri davranış değiştirmez.
 */

export type DeploymentEnv = 'production' | 'preview' | 'development';

type Env = Record<string, string | undefined>;

export function getDeploymentEnv(env: Env = process.env): DeploymentEnv {
  const value = env.VERCEL_ENV?.trim();
  if (value === 'production' || value === 'preview' || value === 'development') return value;
  // Vercel dışı (yerel `next dev`/`next start`, CI, test): canlı ortam değildir.
  return 'development';
}

export function isProductionDeployment(env: Env = process.env): boolean {
  return getDeploymentEnv(env) === 'production';
}

/** Canlı dış yan etki (ödeme, iade, e-fatura) korumasının reddi. */
export class LiveOperationBlockedError extends Error {
  readonly code = 'BF_LIVE_OPERATION_BLOCKED';
  constructor(operation: string, reason: string) {
    super(`Canlı işlem bu ortamda engellendi: ${operation} (${reason})`);
    this.name = 'LiveOperationBlockedError';
  }
}

/** iyzico'nun resmi sandbox API adresi. */
export const IYZICO_SANDBOX_HOSTS: ReadonlySet<string> = new Set(['sandbox-api.iyzipay.com']);

function hostOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** iyzico sandbox API/secret anahtarı mı? (iyzico sandbox anahtarları `sandbox-` ile başlar) */
export function isIyzicoSandboxCredential(value: string | undefined): boolean {
  return Boolean(value?.trim().startsWith('sandbox-'));
}

/**
 * Ödeme sağlayıcısına (oturum açma, doğrulama, iade) çağrı yapılmadan önce.
 * - production: her sağlayıcıya izin.
 * - diğer ortamlar: mock/free her zaman; iyzico yalnızca sandbox adresiyle;
 *   diğer canlı sağlayıcılar (tosla, paytr, stripe) reddedilir.
 */
export function assertPaymentCallAllowed(
  provider: string,
  endpoint: string | undefined,
  env: Env = process.env
): void {
  if (provider === 'mock' || provider === 'free') return;
  if (isProductionDeployment(env)) return;
  if (provider === 'iyzico') {
    const host = hostOf(endpoint);
    if (!host || !IYZICO_SANDBOX_HOSTS.has(host)) {
      throw new LiveOperationBlockedError(
        `payment:${provider}`,
        `${getDeploymentEnv(env)} ortamında yalnızca iyzico sandbox kullanılabilir`
      );
    }
    // L05: canlı anahtar sandbox adresine bile gönderilmez. iyzico sandbox
    // anahtarları `sandbox-` önekiyle üretilir; önek yoksa anahtar canlı kabul
    // edilir ve çağrı yapılmaz (fail-closed).
    if (!isIyzicoSandboxCredential(env.IYZICO_API_KEY) || !isIyzicoSandboxCredential(env.IYZICO_SECRET_KEY)) {
      throw new LiveOperationBlockedError(
        `payment:${provider}`,
        `${getDeploymentEnv(env)} ortamında yalnızca sandbox- önekli iyzico anahtarları kullanılabilir`
      );
    }
    return;
  }
  throw new LiveOperationBlockedError(
    `payment:${provider}`,
    `${getDeploymentEnv(env)} ortamında canlı sağlayıcı kullanılamaz`
  );
}

/** Gerçek e-Fatura / e-Arşiv / Paraşüt gönderimi yalnızca production'da. */
export function isLiveInvoicingAllowed(env: Env = process.env): boolean {
  return isProductionDeployment(env);
}

/**
 * E-posta / push gönderimi. Preview production verisini (gerçek müşteri
 * adresleri) görebildiği için varsayılan olarak kapalı. Yerel geliştirmede
 * geliştiricinin kendi anahtarlarıyla açık kalır.
 */
export function isOutboundMessagingAllowed(env: Env = process.env): boolean {
  const deployment = getDeploymentEnv(env);
  if (deployment !== 'preview') return true;
  return env.PREVIEW_OUTBOUND_MESSAGES?.trim() === 'true';
}

function parsePreviewEmailAllowlist(env: Env): string[] {
  return (env.PREVIEW_EMAIL_ALLOWLIST ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
}

function recipientMatches(address: string, allowlist: string[]): boolean {
  const addr = address.trim().toLowerCase();
  const at = addr.lastIndexOf('@');
  if (at <= 0 || at === addr.length - 1) return false;
  // Yalnızca tam adres eşleşmesi: `@alan` gibi joker girdiler dikkate alınmaz.
  return allowlist.some((entry) => entry.includes('@') && !entry.startsWith('@') && entry === addr);
}

/**
 * E-posta alıcı kontrolü. Production ve yerel geliştirmede yalnızca genel
 * kurala (`isOutboundMessagingAllowed`) bakılır. Preview'da genel engel
 * açılsa bile her alıcı `PREVIEW_EMAIL_ALLOWLIST` içinde olmalıdır
 * (virgülle ayrılmış TAM adresler; alan adı jokeri desteklenmez). Liste boşsa hiçbir alıcıya
 * gönderilmez (fail-closed) — staging gerçek müşteriye e-posta atamaz.
 */
export function isEmailRecipientAllowed(
  to: string | string[],
  env: Env = process.env
): boolean {
  if (!isOutboundMessagingAllowed(env)) return false;
  if (getDeploymentEnv(env) !== 'preview') return true;
  const allowlist = parsePreviewEmailAllowlist(env);
  const list = (Array.isArray(to) ? to : [to]).filter((a) => a.trim().length > 0);
  if (allowlist.length === 0 || list.length === 0) return false;
  return list.every((addr) => recipientMatches(addr, allowlist));
}

/**
 * Push bildirimi. Preview'da e-postadan bağımsız olarak ayrıca
 * `PREVIEW_PUSH_MESSAGES=true` ister; cihaz token'ları için alıcı listesi
 * tanımlanamadığından staging'de e-posta testi push'u açmaz.
 */
export function isPushMessagingAllowed(env: Env = process.env): boolean {
  if (!isOutboundMessagingAllowed(env)) return false;
  if (getDeploymentEnv(env) !== 'preview') return true;
  return env.PREVIEW_PUSH_MESSAGES?.trim() === 'true';
}

/**
 * Preview'da veritabanı yazması. `PREVIEW_DB_ISOLATED=true` verilmedikçe
 * Preview'ın production veritabanına bağlı olduğu varsayılır → salt okunur.
 */
export function isDatabaseWriteBlocked(env: Env = process.env): boolean {
  if (getDeploymentEnv(env) !== 'preview') return false;
  return env.PREVIEW_DB_ISOLATED?.trim() !== 'true';
}

/**
 * Production Neon branch'inin timeline kimliği (gizli değil; `neon.timeline_id`).
 * Preview'ın gerçekten başka bir veritabanına bağlı olduğu bu kimlikle doğrulanır.
 * Production branch'i geri yüklenip yeni timeline alırsa yenisi
 * `PREVIEW_FORBIDDEN_DB_TIMELINES` ile eklenmeli (bkz. docs/INFRASTRUCTURE.md).
 */
export const KNOWN_PRODUCTION_DB_TIMELINES: readonly string[] = ['58c682eafde9054a81c5ac6719b53a77'];

/**
 * `PREVIEW_DB_ISOLATED=true` bir beyandır, kanıt değildir. Bayrak açık Preview'da
 * ilk yazmadan önce bağlı veritabanının kimliği okunur ve burada değerlendirilir.
 */
export function needsPreviewDatabaseTargetCheck(env: Env = process.env): boolean {
  return getDeploymentEnv(env) === 'preview' && !isDatabaseWriteBlocked(env);
}

export type PreviewTargetVerdict = { allowed: boolean; reason: string };

function splitList(value: string | undefined): string[] {
  return (value ?? '').split(',').map((v) => v.trim().toLowerCase()).filter(Boolean);
}

/**
 * Fail-closed: kimlik okunamazsa, production kimliğiyse veya beklenen staging
 * kimliği (`PREVIEW_EXPECTED_DB_TIMELINE`) tanımlıyken eşleşmiyorsa yazma yok.
 */
export function evaluatePreviewDatabaseTarget(
  timeline: string | null | undefined,
  env: Env = process.env
): PreviewTargetVerdict {
  const id = timeline?.trim().toLowerCase();
  if (!id) return { allowed: false, reason: 'timeline_unreadable' };
  const forbidden = new Set([...KNOWN_PRODUCTION_DB_TIMELINES, ...splitList(env.PREVIEW_FORBIDDEN_DB_TIMELINES)]);
  if (forbidden.has(id)) return { allowed: false, reason: 'production_database' };
  const expected = splitList(env.PREVIEW_EXPECTED_DB_TIMELINE);
  if (expected.length > 0 && !expected.includes(id)) return { allowed: false, reason: 'unexpected_database' };
  return { allowed: true, reason: expected.length > 0 ? 'expected_database' : 'not_production' };
}

/** Preview salt okunur modunda reddedilen veritabanı yazması. */
export class DatabaseWriteBlockedError extends Error {
  readonly code = 'BF_PREVIEW_READ_ONLY';
  constructor(model: string | undefined, operation: string, reason?: string) {
    super(
      `Preview ortamı salt okunur: ${model ? `${model}.` : ''}${operation} engellendi (${
        reason ? `hedef doğrulanamadı: ${reason}` : 'PREVIEW_DB_ISOLATED tanımlı değil'
      })`
    );
    this.name = 'DatabaseWriteBlockedError';
  }
}

/** Salt okunur modda izin verilen ham sorgular ($queryRaw yalnızca okuma için kullanılıyor). */
const READ_ONLY_RAW_OPERATIONS = new Set(['$queryRaw', '$queryRawUnsafe']);

export function isAllowedInReadOnlyMode(operation: string, isReadOperation: (op: string) => boolean): boolean {
  return isReadOperation(operation) || READ_ONLY_RAW_OPERATIONS.has(operation);
}

/** Production Firebase projesi (Auth + Storage `biletfeed.firebasestorage.app`). */
export const PRODUCTION_FIREBASE_PROJECT_ID = 'biletfeed';
const PRODUCTION_FIREBASE_BUCKETS: ReadonlySet<string> = new Set([
  'biletfeed.firebasestorage.app',
  'biletfeed.appspot.com'
]);

/**
 * Firebase Admin SDK ile kalıcı değişiklik (kullanıcı profili, custom claim,
 * Storage yüklemesi). Production ve yerel geliştirmede davranış değişmez.
 * Preview'da yalnızca `PREVIEW_FIREBASE_ISOLATED=true` VE production dışı bir
 * proje/bucket ile izin verilir; aksi halde reddedilir (fail-closed). Preview
 * şu an production Firebase servis hesabını gördüğü için varsayılan kapalıdır.
 */
export function isFirebaseAdminWriteAllowed(
  target: { projectId?: string | null; bucket?: string | null },
  env: Env = process.env
): boolean {
  if (getDeploymentEnv(env) !== 'preview') return true;
  if (env.PREVIEW_FIREBASE_ISOLATED?.trim() !== 'true') return false;
  const projectId = target.projectId?.trim().toLowerCase();
  if (!projectId || projectId === PRODUCTION_FIREBASE_PROJECT_ID) return false;
  // Karma yapılandırma (istemci bir projede, Admin SDK başka projede) → kapalı
  const clientProjectId = env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim().toLowerCase();
  if (!clientProjectId || clientProjectId !== projectId) return false;
  if (target.bucket !== undefined) {
    const bucket = target.bucket?.trim().toLowerCase();
    if (!bucket || PRODUCTION_FIREBASE_BUCKETS.has(bucket)) return false;
  }
  return true;
}

export function assertFirebaseAdminWriteAllowed(
  operation: string,
  target: { projectId?: string | null; bucket?: string | null },
  env: Env = process.env
): void {
  if (isFirebaseAdminWriteAllowed(target, env)) return;
  throw new LiveOperationBlockedError(
    `firebase:${operation}`,
    `${getDeploymentEnv(env)} ortamında production Firebase kaynaklarına yazma kapalı`
  );
}
