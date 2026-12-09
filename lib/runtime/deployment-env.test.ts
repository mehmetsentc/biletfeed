import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertPaymentCallAllowed,
  isIyzicoSandboxCredential,
  getDeploymentEnv,
  isDatabaseWriteBlocked,
  isLiveInvoicingAllowed,
  isOutboundMessagingAllowed,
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

