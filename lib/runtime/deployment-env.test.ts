import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertFirebaseAdminWriteAllowed,
  assertPaymentCallAllowed,
  isFirebaseAdminWriteAllowed,
  isIyzicoSandboxCredential,
  getDeploymentEnv,
  isDatabaseWriteBlocked,
  evaluatePreviewDatabaseTarget,
  needsPreviewDatabaseTargetCheck,
  isLiveInvoicingAllowed,
  isEmailRecipientAllowed,
  isOutboundMessagingAllowed,
  isPushMessagingAllowed,
  LiveOperationBlockedError
} from './deployment-env';

const LIVE = 'https://api.iyzipay.com';
const SANDBOX = 'https://sandbox-api.iyzipay.com';
const SBX_KEYS = { IYZICO_API_KEY: 'sandbox-test-api', IYZICO_SECRET_KEY: 'sandbox-test-secret' };

describe('getDeploymentEnv', () => {
  it('VERCEL_ENV değerini kullanır; NODE_ENV tek başına production saymaz', () => {
    expect(getDeploymentEnv({ VERCEL_ENV: 'production' })).toBe('production');
    expect(getDeploymentEnv({ VERCEL_ENV: 'preview', NODE_ENV: 'production' })).toBe('preview');
    expect(getDeploymentEnv({ NODE_ENV: 'production' })).toBe('development');
    expect(getDeploymentEnv({ VERCEL_ENV: 'garbage' })).toBe('development');
    expect(getDeploymentEnv({})).toBe('development');
  });
});

describe('assertPaymentCallAllowed', () => {
  it('production: canlı iyzico ve diğer sağlayıcılar serbest', () => {
    const env = { VERCEL_ENV: 'production' };
    expect(() => assertPaymentCallAllowed('iyzico', LIVE, env)).not.toThrow();
    expect(() => assertPaymentCallAllowed('tosla', undefined, env)).not.toThrow();
  });

  it('preview: canlı iyzico adresi reddedilir, sandbox kabul edilir', () => {
    const env = { VERCEL_ENV: 'preview', NODE_ENV: 'production', ...SBX_KEYS };
    expect(() => assertPaymentCallAllowed('iyzico', LIVE, env)).toThrow(LiveOperationBlockedError);
    expect(() => assertPaymentCallAllowed('iyzico', SANDBOX, env)).not.toThrow();
  });

  it('adres boş/bozuk/benzer isimli ise reddedilir (fail-closed)', () => {
    const env = { VERCEL_ENV: 'preview' };
    expect(() => assertPaymentCallAllowed('iyzico', undefined, env)).toThrow(LiveOperationBlockedError);
    expect(() => assertPaymentCallAllowed('iyzico', 'not a url', env)).toThrow(LiveOperationBlockedError);
    expect(() =>
      assertPaymentCallAllowed('iyzico', 'https://sandbox-api.iyzipay.com.evil.example', env)
    ).toThrow(LiveOperationBlockedError);
  });

  it('VERCEL_ENV yoksa (yerel/yanlış yapılandırma) canlı ödeme reddedilir', () => {
    expect(() => assertPaymentCallAllowed('iyzico', LIVE, { NODE_ENV: 'production' })).toThrow(
      LiveOperationBlockedError
    );
  });

  it('production dışında tosla/paytr/stripe reddedilir; mock/free serbest', () => {
    const env = { VERCEL_ENV: 'preview' };
    for (const p of ['tosla', 'paytr', 'stripe']) {
      expect(() => assertPaymentCallAllowed(p, undefined, env)).toThrow(LiveOperationBlockedError);
    }
    expect(() => assertPaymentCallAllowed('mock', undefined, env)).not.toThrow();
    expect(() => assertPaymentCallAllowed('free', undefined, env)).not.toThrow();
  });

  it('hata kodu ve mesajı gizli bilgi içermez', () => {
    try {
      assertPaymentCallAllowed('iyzico', 'https://u:secret@api.iyzipay.com', { VERCEL_ENV: 'preview' });
    } catch (e) {
      expect((e as LiveOperationBlockedError).code).toBe('BF_LIVE_OPERATION_BLOCKED');
      expect(String((e as Error).message)).not.toContain('secret');
    }
  });
});

describe('isLiveInvoicingAllowed', () => {
  it('yalnızca production', () => {
    expect(isLiveInvoicingAllowed({ VERCEL_ENV: 'production' })).toBe(true);
    expect(isLiveInvoicingAllowed({ VERCEL_ENV: 'preview' })).toBe(false);
    expect(isLiveInvoicingAllowed({})).toBe(false);
  });
});

describe('isOutboundMessagingAllowed', () => {
  it('preview varsayılan kapalı; açık bayrakla açılır; production ve yerel açık', () => {
    expect(isOutboundMessagingAllowed({ VERCEL_ENV: 'preview' })).toBe(false);
    expect(isOutboundMessagingAllowed({ VERCEL_ENV: 'preview', PREVIEW_OUTBOUND_MESSAGES: 'true' })).toBe(true);
    expect(isOutboundMessagingAllowed({ VERCEL_ENV: 'production' })).toBe(true);
    expect(isOutboundMessagingAllowed({})).toBe(true);
  });
});

describe('isDatabaseWriteBlocked', () => {
  it('yalnızca preview + izole işaretsiz iken salt okunur', () => {
    expect(isDatabaseWriteBlocked({ VERCEL_ENV: 'preview' })).toBe(true);
    expect(isDatabaseWriteBlocked({ VERCEL_ENV: 'preview', PREVIEW_DB_ISOLATED: 'true' })).toBe(false);
    expect(isDatabaseWriteBlocked({ VERCEL_ENV: 'production' })).toBe(false);
    expect(isDatabaseWriteBlocked({ VERCEL_ENV: 'production', PREVIEW_DB_ISOLATED: 'false' })).toBe(false);
    expect(isDatabaseWriteBlocked({})).toBe(false);
  });
});

describe('ödeme sağlayıcı sarmalayıcısı (getPaymentProvider)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('preview + canlı iyzico: oturum, doğrulama ve iade PSP çağrısından önce reddedilir', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('IYZICO_BASE_URL', LIVE);
    vi.stubEnv('IYZICO_API_KEY', 'dummy');
    vi.stubEnv('IYZICO_SECRET_KEY', 'dummy');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { getPaymentProvider } = await import('@/lib/payments/provider');
    const provider = getPaymentProvider('iyzico');
    await expect(provider.createCheckoutSession({} as never)).rejects.toBeInstanceOf(LiveOperationBlockedError);
    await expect(provider.verifyCallback(new Request('https://x.test'))).rejects.toBeInstanceOf(
      LiveOperationBlockedError
    );
    await expect(provider.refundPayment!({} as never)).rejects.toBeInstanceOf(LiveOperationBlockedError);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('preview + tosla reddedilir', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    const { getPaymentProvider } = await import('@/lib/payments/provider');
    await expect(getPaymentProvider('tosla').createCheckoutSession({} as never)).rejects.toBeInstanceOf(
      LiveOperationBlockedError
    );
  });
});

describe('e-fatura kanalı', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('preview’da gerçek kanal null döner (fatura kesilmez); mock etkilenmez', async () => {
    const { getEInvoiceProvider } = await import('@/lib/accounting/einvoice/provider');
    const { getEInvoiceConfig } = await import('@/lib/accounting/einvoice/config');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubEnv('VERCEL_ENV', 'preview');
    const base = getEInvoiceConfig();
    const http = { ...base, enabled: true, provider: 'http' as const, apiBaseUrl: 'https://einvoice.example.test' };
    expect(getEInvoiceProvider(http)).toBeNull();
    vi.stubEnv('VERCEL_ENV', 'production');
    expect(getEInvoiceProvider(http)?.name).toBeTruthy();
  });
});

describe('e-posta ve push', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('preview’da e-posta Resend’e gitmez', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('RESEND_API_KEY', 're_dummy');
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { sendEmail } = await import('@/lib/email/resend');
    const r = await sendEmail({ to: 'kisi@example.test', subject: 's', html: '<p>x</p>' });
    expect(r).toEqual({ ok: false, error: 'outbound_disabled_in_preview' });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe('isEmailRecipientAllowed (L04 staging alıcı listesi)', () => {
  const on = { VERCEL_ENV: 'preview', PREVIEW_OUTBOUND_MESSAGES: 'true' };
  it('preview: genel engel kapalıysa liste olsa bile gönderilmez', () => {
    expect(
      isEmailRecipientAllowed('qa@test.example', { VERCEL_ENV: 'preview', PREVIEW_EMAIL_ALLOWLIST: 'qa@test.example' })
    ).toBe(false);
  });
  it('preview: bayrak açık ama liste boş → fail-closed', () => {
    expect(isEmailRecipientAllowed('qa@test.example', on)).toBe(false);
    expect(isEmailRecipientAllowed('qa@test.example', { ...on, PREVIEW_EMAIL_ALLOWLIST: ' , ' })).toBe(false);
  });
  it('preview: yalnızca tam adres eşleşir (büyük/küçük harf duyarsız); alan jokeri yok sayılır', () => {
    const env = { ...on, PREVIEW_EMAIL_ALLOWLIST: 'QA@Test.Example, @staging.example' };
    expect(isEmailRecipientAllowed('qa@test.example', env)).toBe(true);
    expect(isEmailRecipientAllowed('Biri@STAGING.example', env)).toBe(false);
    expect(isEmailRecipientAllowed('musteri@gmail.com', env)).toBe(false);
    expect(isEmailRecipientAllowed('qa@test.example.evil.com', env)).toBe(false);
    expect(isEmailRecipientAllowed('xqa@test.example', env)).toBe(false);
  });
  it('preview: yalnızca joker içeren liste fiilen boştur → gönderim yok', () => {
    expect(isEmailRecipientAllowed('a@staging.example', { ...on, PREVIEW_EMAIL_ALLOWLIST: '@staging.example' })).toBe(false);
  });
  it('preview: çoklu alıcıda biri bile listede değilse tamamı reddedilir', () => {
    const env = { ...on, PREVIEW_EMAIL_ALLOWLIST: 'qa@test.example' };
    expect(isEmailRecipientAllowed(['qa@test.example', 'musteri@gmail.com'], env)).toBe(false);
    expect(isEmailRecipientAllowed([], env)).toBe(false);
  });
  it('production ve yerel: liste dikkate alınmaz (davranış değişmez)', () => {
    expect(isEmailRecipientAllowed('musteri@gmail.com', { VERCEL_ENV: 'production' })).toBe(true);
    expect(isEmailRecipientAllowed('musteri@gmail.com', {})).toBe(true);
  });
});

describe('isPushMessagingAllowed', () => {
  it('preview: e-posta bayrağı push açmaz; ayrı bayrak gerekir', () => {
    expect(isPushMessagingAllowed({ VERCEL_ENV: 'preview' })).toBe(false);
    expect(isPushMessagingAllowed({ VERCEL_ENV: 'preview', PREVIEW_OUTBOUND_MESSAGES: 'true' })).toBe(false);
    expect(
      isPushMessagingAllowed({ VERCEL_ENV: 'preview', PREVIEW_OUTBOUND_MESSAGES: 'true', PREVIEW_PUSH_MESSAGES: 'true' })
    ).toBe(true);
    expect(isPushMessagingAllowed({ VERCEL_ENV: 'preview', PREVIEW_PUSH_MESSAGES: 'true' })).toBe(false);
  });
  it('production ve yerel açık', () => {
    expect(isPushMessagingAllowed({ VERCEL_ENV: 'production' })).toBe(true);
    expect(isPushMessagingAllowed({})).toBe(true);
  });
});

describe('iyzico sandbox anahtar koruması (L05)', () => {
  it('sandbox- öneki yoksa (canlı anahtar) sandbox adresine bile çağrı yapılmaz', () => {
    const base = { VERCEL_ENV: 'preview' };
    expect(() => assertPaymentCallAllowed('iyzico', SANDBOX, base)).toThrow(LiveOperationBlockedError);
    expect(() =>
      assertPaymentCallAllowed('iyzico', SANDBOX, { ...base, IYZICO_API_KEY: 'live-key', IYZICO_SECRET_KEY: 'sandbox-x' })
    ).toThrow(LiveOperationBlockedError);
    expect(() =>
      assertPaymentCallAllowed('iyzico', SANDBOX, { ...base, IYZICO_API_KEY: 'sandbox-x', IYZICO_SECRET_KEY: 'live-secret' })
    ).toThrow(LiveOperationBlockedError);
    expect(() => assertPaymentCallAllowed('iyzico', SANDBOX, { ...base, ...SBX_KEYS })).not.toThrow();
  });
  it('production anahtar önekine bakmaz', () => {
    expect(() =>
      assertPaymentCallAllowed('iyzico', LIVE, { VERCEL_ENV: 'production', IYZICO_API_KEY: 'live', IYZICO_SECRET_KEY: 'live' })
    ).not.toThrow();
  });
  it('önek kontrolü boşlukları kırpar, boş değeri reddeder', () => {
    expect(isIyzicoSandboxCredential('  sandbox-abc ')).toBe(true);
    expect(isIyzicoSandboxCredential('')).toBe(false);
    expect(isIyzicoSandboxCredential(undefined)).toBe(false);
    expect(isIyzicoSandboxCredential('xsandbox-abc')).toBe(false);
  });
});

describe('Firebase Admin yazma koruması (L05)', () => {
  const prod = { projectId: 'biletfeed', bucket: 'biletfeed.firebasestorage.app' };
  const stg = { projectId: 'biletfeed-staging', bucket: 'biletfeed-staging.firebasestorage.app' };
  it('production ve yerel: değişmez', () => {
    expect(isFirebaseAdminWriteAllowed(prod, { VERCEL_ENV: 'production' })).toBe(true);
    expect(isFirebaseAdminWriteAllowed(prod, {})).toBe(true);
  });
  it('preview: bayrak yoksa staging projesine bile yazmaz', () => {
    expect(isFirebaseAdminWriteAllowed(stg, { VERCEL_ENV: 'preview' })).toBe(false);
  });
  it('preview + bayrak: production proje/bucket reddedilir, staging kabul edilir', () => {
    const env = { VERCEL_ENV: 'preview', PREVIEW_FIREBASE_ISOLATED: 'true', NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'biletfeed-staging' };
    expect(isFirebaseAdminWriteAllowed(prod, env)).toBe(false);
    expect(isFirebaseAdminWriteAllowed({ projectId: 'BILETFEED' }, env)).toBe(false);
    expect(isFirebaseAdminWriteAllowed({ projectId: 'biletfeed-staging', bucket: 'biletfeed.appspot.com' }, env)).toBe(false);
    expect(isFirebaseAdminWriteAllowed({ projectId: null }, env)).toBe(false);
    expect(isFirebaseAdminWriteAllowed({ projectId: 'biletfeed-staging', bucket: '' }, env)).toBe(false);
    expect(isFirebaseAdminWriteAllowed(stg, env)).toBe(true);
    expect(isFirebaseAdminWriteAllowed({ projectId: 'biletfeed-staging' }, env)).toBe(true);
  });
  it('preview: karma yapılandırma (istemci ≠ Admin SDK projesi) reddedilir', () => {
    const base = { VERCEL_ENV: 'preview', PREVIEW_FIREBASE_ISOLATED: 'true' };
    expect(isFirebaseAdminWriteAllowed(stg, base)).toBe(false);
    expect(isFirebaseAdminWriteAllowed(stg, { ...base, NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'biletfeed' })).toBe(false);
    expect(isFirebaseAdminWriteAllowed(stg, { ...base, NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'baska-proje' })).toBe(false);
  });
  it('assert: reddedilince LiveOperationBlockedError', () => {
    expect(() => assertFirebaseAdminWriteAllowed('storage.upload', prod, { VERCEL_ENV: 'preview' })).toThrow(
      LiveOperationBlockedError
    );
  });
});

describe('Preview veritabanı hedef doğrulaması', () => {
  const PROD = '58c682eafde9054a81c5ac6719b53a77';
  const STAGING = 'af449a136ef6e04bb39edfad3298bac9';

  it('yalnız PREVIEW_DB_ISOLATED=true Preview hedef kontrolü ister', () => {
    expect(needsPreviewDatabaseTargetCheck({ VERCEL_ENV: 'preview', PREVIEW_DB_ISOLATED: 'true' })).toBe(true);
    expect(needsPreviewDatabaseTargetCheck({ VERCEL_ENV: 'preview' })).toBe(false); // zaten salt okunur
    expect(needsPreviewDatabaseTargetCheck({ VERCEL_ENV: 'production' })).toBe(false);
    expect(needsPreviewDatabaseTargetCheck({})).toBe(false);
  });

  it('fail-closed: okunamayan, production veya beklenmeyen kimlikte yazma yok', () => {
    expect(evaluatePreviewDatabaseTarget(null, {}).allowed).toBe(false);
    expect(evaluatePreviewDatabaseTarget('  ', {}).allowed).toBe(false);
    expect(evaluatePreviewDatabaseTarget(PROD, {})).toEqual({ allowed: false, reason: 'production_database' });
    expect(evaluatePreviewDatabaseTarget(PROD.toUpperCase(), {}).allowed).toBe(false);
    expect(evaluatePreviewDatabaseTarget(STAGING, { PREVIEW_FORBIDDEN_DB_TIMELINES: `x, ${STAGING}` }).allowed).toBe(false);
    expect(evaluatePreviewDatabaseTarget(STAGING, { PREVIEW_EXPECTED_DB_TIMELINE: 'baska' }).reason).toBe('unexpected_database');
  });

  it('production olmayan kimlik serbest; beklenen kimlik eşleşirse serbest', () => {
    expect(evaluatePreviewDatabaseTarget(STAGING, {})).toEqual({ allowed: true, reason: 'not_production' });
    expect(evaluatePreviewDatabaseTarget(STAGING, { PREVIEW_EXPECTED_DB_TIMELINE: STAGING })).toEqual({
      allowed: true,
      reason: 'expected_database'
    });
  });
});
