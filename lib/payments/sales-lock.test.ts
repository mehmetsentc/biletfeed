import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertPaidCheckoutEnabled,
  isPaidCheckoutEnabled,
  isPaidSalesPausedFor,
  PAID_SALES_PAUSED_NOTICE,
  PaidCheckoutDisabledError
} from './sales-lock';
import type { CheckoutTicketType } from '@/lib/tickets/purchase-types';

function tt(over: Partial<CheckoutTicketType> = {}): CheckoutTicketType {
  return {
    id: 't1',
    name: 'Genel',
    description: '',
    type: 'standard',
    price: 250,
    listPrice: 250,
    isOnSale: false,
    discountPercent: null,
    isBogo: false,
    currency: 'TRY',
    capacity: 100,
    sold: 0,
    seatsPerUnit: 1,
    showLowStockBadge: false,
    status: 'active',
    allowsZeroPrice: false,
    ...over
  };
}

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

  describe('satın alma sayfası açıklaması', () => {
    function closed() {
      vi.stubEnv('PAYMENT_PROVIDER', 'iyzico');
      vi.stubEnv('PAID_CHECKOUT_ENABLED', '');
    }

    it('kilit kapalı + satılabilir ücretli bilet → açıklama gösterilir', () => {
      closed();
      expect(isPaidSalesPausedFor([tt()])).toBe(true);
      expect(PAID_SALES_PAUSED_NOTICE).toBe(
        'Bu etkinlik için online bilet satışı şu anda aktif değildir.'
      );
    });

    it('ücretsiz etkinlik etkilenmez', () => {
      closed();
      expect(isPaidSalesPausedFor([tt({ price: 0, allowsZeroPrice: true })])).toBe(false);
    });

    it('tükenmiş / duraklatılmış / satış dışı biletlerde açıklama yok (mevcut durum korunur)', () => {
      closed();
      expect(isPaidSalesPausedFor([tt({ sold: 100 })])).toBe(false);
      expect(isPaidSalesPausedFor([tt({ status: 'sold_out' })])).toBe(false);
      expect(isPaidSalesPausedFor([tt({ status: 'paused' })])).toBe(false);
      expect(isPaidSalesPausedFor([tt({ price: 0 })])).toBe(false);
    });

    it('bilet yok (harici / yayında değil / iptal) → açıklama yok', () => {
      closed();
      expect(isPaidSalesPausedFor([])).toBe(false);
    });

    it('kilit açıkken açıklama yok', () => {
      vi.stubEnv('PAYMENT_PROVIDER', 'iyzico');
      vi.stubEnv('PAID_CHECKOUT_ENABLED', 'true');
      expect(isPaidSalesPausedFor([tt()])).toBe(false);
    });
  });
});
