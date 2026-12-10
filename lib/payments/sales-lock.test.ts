import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertPaidCheckoutEnabled,
  isPaidCheckoutEnabled,
  PaidCheckoutDisabledError
} from './sales-lock';

describe('ücretli satış kilidi', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([undefined, '', 'false', 'TRUE ', '1', 'yes', 'on'])(
    'PAID_CHECKOUT_ENABLED=%j → iyzico/tosla kapalı (fail-closed)',
    (value) => {
      vi.stubEnv('PAID_CHECKOUT_ENABLED', value as string);
      expect(isPaidCheckoutEnabled('iyzico')).toBe(false);
      expect(isPaidCheckoutEnabled('tosla')).toBe(false);
      expect(() => assertPaidCheckoutEnabled('iyzico')).toThrow(PaidCheckoutDisabledError);
    }
  );

  it('yalnız "true" açar', () => {
    vi.stubEnv('PAID_CHECKOUT_ENABLED', 'true');
    expect(isPaidCheckoutEnabled('iyzico')).toBe(true);
    expect(() => assertPaidCheckoutEnabled('iyzico')).not.toThrow();
  });

  it('mock sağlayıcı kilit dışı (production\'da mock zaten yasak)', () => {
    vi.stubEnv('PAID_CHECKOUT_ENABLED', '');
    expect(isPaidCheckoutEnabled('mock')).toBe(true);
  });

  it('production varsayılan sağlayıcısı (iyzico) env tanımsızken kapalı', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('PAYMENT_PROVIDER', '');
    vi.stubEnv('PAID_CHECKOUT_ENABLED', '');
    expect(isPaidCheckoutEnabled()).toBe(false);
  });

  it('kullanıcıya gösterilen Türkçe mesaj', () => {
    expect(new PaidCheckoutDisabledError().message).toMatch(/Ücretli bilet satışı şu anda kapalı/);
  });
});
