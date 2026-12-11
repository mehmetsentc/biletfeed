import { afterEach, describe, expect, it, vi } from 'vitest';

const state = { configured: true };
vi.mock('@/lib/payments/provider', () => ({
  getPaymentProvider: (name: string) => ({ name, isConfigured: () => state.configured })
}));

import {
  assertCheckoutProviderReady,
  isCheckoutProviderAllowed,
  PAYMENT_UNAVAILABLE_MESSAGE,
  PaymentProviderUnavailableError
} from './checkout-provider-guard';
import { assertProductionPaymentConfig } from './config';

const SANDBOX = {
  IYZICO_BASE_URL: 'https://sandbox-api.iyzipay.com',
  IYZICO_API_KEY: 'sandbox-test-key',
  IYZICO_SECRET_KEY: 'sandbox-test-secret'
};
const PROD = { NODE_ENV: 'production', VERCEL_ENV: 'production' };
const PREVIEW = { NODE_ENV: 'production', VERCEL_ENV: 'preview' };
const DEV = { NODE_ENV: 'development' };

function rejects(fn: () => void): PaymentProviderUnavailableError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(PaymentProviderUnavailableError);
    return err as PaymentProviderUnavailableError;
  }
  throw new Error('reddedilmedi');
}

describe('assertCheckoutProviderReady', () => {
  afterEach(() => {
    state.configured = true;
  });

  it('production: yalnız iyzico yeni ücretli ödeme başlatabilir', () => {
    expect(() => assertCheckoutProviderReady('iyzico', { ...PROD })).not.toThrow();
    for (const p of ['tosla', 'paytr', 'stripe', 'mock', 'free'] as const) {
      rejects(() => assertCheckoutProviderReady(p, { ...PROD }));
    }
  });

  it('production: ENABLE_MOCK_PAYMENTS=true veya PAYMENT_PROVIDER=mock iyzico ile de reddedilir', () => {
    rejects(() => assertCheckoutProviderReady('iyzico', { ...PROD, ENABLE_MOCK_PAYMENTS: 'true' }));
    rejects(() => assertCheckoutProviderReady('iyzico', { ...PROD, PAYMENT_PROVIDER: 'mock' }));
  });

  it('preview: mock reddedilir; iyzico yalnız sandbox adresi + sandbox- anahtarla', () => {
    rejects(() => assertCheckoutProviderReady('mock', { ...PREVIEW }));
    rejects(() => assertCheckoutProviderReady('iyzico', { ...PREVIEW }));
    expect(() => assertCheckoutProviderReady('iyzico', { ...PREVIEW, ...SANDBOX })).not.toThrow();
  });

  it('yerel: mock serbest; Tosla/PayTR/Stripe reddedilir', () => {
    expect(() => assertCheckoutProviderReady('mock', { ...DEV })).not.toThrow();
    for (const p of ['tosla', 'paytr', 'stripe'] as const) {
      rejects(() => assertCheckoutProviderReady(p, { ...DEV }));
    }
  });

  it('anahtarlar tanımsızsa (isConfigured=false) yazımdan önce reddedilir', () => {
    state.configured = false;
    const err = rejects(() => assertCheckoutProviderReady('iyzico', { ...PROD }));
    expect(err.reason).toMatch(/tanımlı değil/);
  });

  it('müşteri mesajı genel; iç gerekçe ayrı alanda', () => {
    const err = rejects(() => assertCheckoutProviderReady('tosla', { ...PROD }));
    expect(err.message).toBe(PAYMENT_UNAVAILABLE_MESSAGE);
    expect(err.message).not.toMatch(/tosla|env|anahtar/i);
    expect(err.reason).toMatch(/tosla/);
  });
});

describe('isCheckoutProviderAllowed', () => {
  it('iyzico her ortamda; mock yalnız production dışı', () => {
    expect(isCheckoutProviderAllowed('iyzico', { ...PROD })).toBe(true);
    expect(isCheckoutProviderAllowed('mock', { ...DEV })).toBe(true);
    expect(isCheckoutProviderAllowed('mock', { NODE_ENV: 'production' })).toBe(false);
    expect(isCheckoutProviderAllowed('tosla', { ...DEV })).toBe(false);
  });
});

describe('assertProductionPaymentConfig', () => {
  it('production dışında bir şey yapmaz', () => {
    expect(() =>
      assertProductionPaymentConfig({ ...DEV, ENABLE_MOCK_PAYMENTS: 'true', PAYMENT_PROVIDER: 'mock' })
    ).not.toThrow();
  });
  it('production benzeri ortamda mock bayrağı/sağlayıcısını reddeder', () => {
    expect(() => assertProductionPaymentConfig({ NODE_ENV: 'production', ENABLE_MOCK_PAYMENTS: 'true' })).toThrow();
    expect(() => assertProductionPaymentConfig({ VERCEL_ENV: 'production', PAYMENT_PROVIDER: 'mock' })).toThrow();
    expect(() => assertProductionPaymentConfig({ ...PROD, PAYMENT_PROVIDER: 'iyzico' })).not.toThrow();
  });
});
