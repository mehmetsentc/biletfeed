import {
  getDeploymentEnv,
  isIyzicoSandboxCredential,
  isLiveInvoicingAllowed,
  isOutboundMessagingAllowed,
  IYZICO_SANDBOX_HOSTS
} from '@/lib/runtime/deployment-env';
import { resolveAutoPublishPolicy } from '@/lib/feed/publish-policy';

/**
 * Sistem durumu (Admin Control Center).
 *
 * İlkeler:
 * - "Yapılandırıldı" (ortam değişkeni var) ile "Test edildi" (bu istekte gerçekten
 *   denendi) ayrıdır. Yalnız test edilen ve başarılı olan satır yeşildir.
 * - Bilinmeyen durum hiçbir zaman yeşil gösterilmez.
 * - Sayfa her açıldığında dış servis (iyzico, Paraşüt, Resend, Firebase) ÇAĞRILMAZ.
 *   Yalnız uygulamanın kendi veritabanına `SELECT 1` atılır.
 * - Hiçbir gizli değer, anahtar veya bağlantı adresi döndürülmez; yalnız
 *   değişken adları ve durumlar.
 */

type Env = Record<string, string | undefined>;

export type CheckState =
  /** Bu istekte denendi ve çalıştı */
  | 'tested_ok'
  /** Bu istekte denendi ve başarısız */
  | 'tested_fail'
  /** Ayarlar var; bu ekrandan test edilmez */
  | 'configured'
  /** Gerekli ayar eksik */
  | 'missing'
  /** Bilerek kapalı (ortam koruması vb.) */
  | 'disabled'
  /** Yalnız bilgi (ortam adı, sürüm); sağlık durumu değil */
  | 'info'
  /** Bilinmiyor */
  | 'unknown';

export interface StatusRow {
  id: string;
  label: string;
  state: CheckState;
  detail: string;
  /** İlgili ortam değişkeni ADLARI (değerleri değil) */
  envNames?: string[];
}

export interface StatusGroup {
  id: string;
  title: string;
  rows: StatusRow[];
}

const has = (env: Env, ...names: string[]) => names.every((n) => Boolean(env[n]?.trim()));

/** vercel.json'daki zamanlanmış işler (testle vercel.json'a eşitlenir). */
export const CRON_JOBS: Array<{ path: string; schedule: string; label: string }> = [
  { path: '/api/cron/scrape-events', schedule: '0 18 * * *', label: 'Harici etkinlik toplama' },
  { path: '/api/cron/newsletter-digest', schedule: '0 19 * * *', label: 'Bülten özeti' },
  { path: '/api/cron/accounting', schedule: '0 2 * * *', label: 'Muhasebe' },
  { path: '/api/cron/event-reminders', schedule: '0 7,15 * * *', label: 'Etkinlik hatırlatma' },
  { path: '/api/cron/expire-orders', schedule: '*/15 * * * *', label: 'Süresi dolan siparişler' },
  { path: '/api/cron/event-reminders-2h', schedule: '5 * * * *', label: '2 saat kala hatırlatma' },
  { path: '/api/cron/gate-open-reminders', schedule: '*/10 * * * *', label: 'Kapı açılış hatırlatma' },
  { path: '/api/cron/feed-discovery', schedule: '0 4 * * *', label: 'Feed keşfi' },
  { path: '/api/cron/provider-reconciliation', schedule: '40 3 * * *', label: 'Sağlayıcı mutabakatı (varsayılan kapalı)' }
];

function iyzicoMode(env: Env): 'sandbox' | 'live' | 'unknown' {
  const base = env.IYZICO_BASE_URL?.trim();
  let host: string | null = null;
  try {
    host = base ? new URL(base).hostname.toLowerCase() : null;
  } catch {
    host = null;
  }
  if (isIyzicoSandboxCredential(env.IYZICO_API_KEY) || (host && IYZICO_SANDBOX_HOSTS.has(host))) return 'sandbox';
  if (host) return 'live';
  return 'unknown';
}

/** Ortamdan türetilen satırlar (saf; ağ/DB çağrısı yok). */
export function buildConfigStatus(env: Env = process.env): StatusGroup[] {
  const deployment = getDeploymentEnv(env);
  const prod = deployment === 'production';

  const iyzicoConfigured = has(env, 'IYZICO_API_KEY', 'IYZICO_SECRET_KEY');
  const mode = iyzicoMode(env);
  const parasutConfigured = has(
    env,
    'PARASUT_CLIENT_ID',
    'PARASUT_CLIENT_SECRET',
    'PARASUT_USERNAME',
    'PARASUT_PASSWORD',
    'PARASUT_COMPANY_ID'
  );
  const fbClient = has(env, 'NEXT_PUBLIC_FIREBASE_API_KEY', 'NEXT_PUBLIC_FIREBASE_PROJECT_ID');
  const fbAdmin =
    has(env, 'FIREBASE_SERVICE_ACCOUNT_JSON') ||
    has(env, 'FIREBASE_ADMIN_CLIENT_EMAIL', 'FIREBASE_ADMIN_PRIVATE_KEY');
  const resend = has(env, 'RESEND_API_KEY');
  const outbound = isOutboundMessagingAllowed(env);
  const redis =
    has(env, 'KV_REST_API_URL', 'KV_REST_API_TOKEN') ||
    has(env, 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN');
  const feed = resolveAutoPublishPolicy(env);
  const sha = env.VERCEL_GIT_COMMIT_SHA?.trim();

  return [
    {
      id: 'app',
      title: 'Uygulama ve barındırma',
      rows: [
        {
          id: 'deployment',
          label: 'Dağıtım ortamı',
          state: env.VERCEL_ENV ? 'info' : 'unknown',
          detail: env.VERCEL_ENV
            ? `${deployment}${env.VERCEL_REGION ? ` · bölge ${env.VERCEL_REGION}` : ''}`
            : 'Vercel dışında çalışıyor (yerel/CI)',
          envNames: ['VERCEL_ENV']
        },
        {
          id: 'commit',
          label: 'Sürüm',
          state: sha ? 'info' : 'unknown',
          detail: sha
            ? `${sha.slice(0, 7)}${env.VERCEL_GIT_COMMIT_REF ? ` · ${env.VERCEL_GIT_COMMIT_REF}` : ''}`
            : 'Commit bilgisi yok'
        },
        {
          id: 'auth-secret',
          label: 'Oturum imzası',
          state: has(env, 'NEXTAUTH_SECRET') ? 'configured' : 'missing',
          detail: has(env, 'NEXTAUTH_SECRET') ? 'Ayarlı' : 'Oturum çerezleri imzalanamaz',
          envNames: ['NEXTAUTH_SECRET']
        }
      ]
    },
    {
      id: 'identity',
      title: 'Kimlik ve iletişim',
      rows: [
        {
          id: 'firebase-client',
          label: 'Firebase (istemci)',
          state: fbClient ? 'configured' : 'missing',
          detail: fbClient ? 'Ayarlı; bu ekrandan test edilmez' : 'Giriş çalışmaz',
          envNames: ['NEXT_PUBLIC_FIREBASE_API_KEY', 'NEXT_PUBLIC_FIREBASE_PROJECT_ID']
        },
        {
          id: 'firebase-admin',
          label: 'Firebase Admin',
          state: fbAdmin ? 'configured' : 'missing',
          detail: fbAdmin ? 'Ayarlı; bu ekrandan test edilmez' : 'Sunucu tarafı yükleme ve doğrulama eksik',
          envNames: ['FIREBASE_SERVICE_ACCOUNT_JSON']
        },
        {
          id: 'resend',
          label: 'E-posta (Resend)',
          state: !resend ? 'missing' : outbound ? 'configured' : 'disabled',
          detail: !resend
            ? 'E-posta gönderilmez (yalnız log)'
            : outbound
              ? 'Ayarlı; teslimat bu ekrandan test edilmez'
              : 'Ayarlı ama bu ortamda gönderim kapalı (Preview koruması)',
          envNames: ['RESEND_API_KEY']
        }
      ]
    },
    {
      id: 'finance',
      title: 'Ödeme ve muhasebe',
      rows: [
        {
          id: 'iyzico',
          label: 'iyzico',
          state: !iyzicoConfigured ? 'missing' : !prod && mode !== 'sandbox' ? 'disabled' : 'configured',
          detail: !iyzicoConfigured
            ? 'Anahtar yok; ödeme alınamaz'
            : mode === 'sandbox'
              ? 'Sandbox anahtarı; canlı tahsilat yok'
              : prod
                ? 'Canlı anahtar ayarlı; bu ekrandan test edilmez'
                : 'Canlı anahtar bu ortamda engelli (yalnız sandbox kabul edilir)',
          envNames: ['IYZICO_API_KEY', 'IYZICO_SECRET_KEY', 'IYZICO_BASE_URL']
        },
        {
          id: 'parasut',
          label: 'Paraşüt / e-Fatura',
          state: !parasutConfigured ? 'missing' : isLiveInvoicingAllowed(env) ? 'configured' : 'disabled',
          detail: !parasutConfigured
            ? 'Yapılandırılmamış; fatura kesilmez'
            : isLiveInvoicingAllowed(env)
              ? 'Ayarlı; bu ekrandan test edilmez'
              : 'Ayarlı ama canlı fatura yalnız production’da',
          envNames: ['PARASUT_CLIENT_ID', 'PARASUT_COMPANY_ID']
        }
      ]
    },
    {
      id: 'platform',
      title: 'Önbellek, içerik ve zamanlanmış işler',
      rows: [
        {
          id: 'redis',
          label: 'Önbellek (Redis/KV)',
          state: redis ? 'configured' : 'missing',
          detail: redis ? 'Ayarlı; bu ekrandan test edilmez' : 'Hız sınırlama bellek içi çalışır',
          envNames: ['KV_REST_API_URL']
        },
        {
          id: 'cron-secret',
          label: 'Cron yetkisi',
          state: has(env, 'CRON_SECRET') ? 'configured' : prod ? 'missing' : 'unknown',
          detail: has(env, 'CRON_SECRET')
            ? `${CRON_JOBS.length} zamanlanmış iş tanımlı`
            : 'CRON_SECRET yok; cron uçları reddeder',
          envNames: ['CRON_SECRET']
        },
        {
          id: 'feed-autopublish',
          label: 'Feed otomatik yayın',
          state: feed.enabled ? 'configured' : 'disabled',
          detail: feed.reason,
          envNames: ['FEED_DAILY_AUTOPUBLISH']
        }
      ]
    }
  ];
}

export const CHECK_STATE_LABELS: Record<CheckState, string> = {
  tested_ok: 'Test edildi · çalışıyor',
  tested_fail: 'Test edildi · hata',
  configured: 'Yapılandırıldı · test edilmedi',
  missing: 'Eksik',
  disabled: 'Bilerek kapalı',
  info: 'Bilgi',
  unknown: 'Bilinmiyor'
};
