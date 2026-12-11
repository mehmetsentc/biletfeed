import { describe, expect, it, vi } from 'vitest';
import {
  GENERIC_PUBLIC_ERROR,
  PUBLIC_CONNECTION_ERROR,
  PublicError,
  isMaskedError,
  logServerError,
  publicApiErrorMessage,
  redactSecrets
} from './public-error';
import { PaidCheckoutDisabledError, PAID_CHECKOUT_DISABLED_MESSAGE } from '@/lib/payments/sales-lock';
import { PaidCheckoutNotReadyError, PAID_CHECKOUT_NOT_READY_MESSAGE } from '@/lib/services/paid-checkout-guard';

vi.mock('@/lib/db/prisma', () => ({ prisma: {} }));

describe('publicApiErrorMessage', () => {
  it('bilinen alan hataları Türkçe mesajını korur', () => {
    expect(publicApiErrorMessage(new PaidCheckoutDisabledError())).toBe(PAID_CHECKOUT_DISABLED_MESSAGE);
    expect(publicApiErrorMessage(new PaidCheckoutNotReadyError(['organizatör askıya alınmış']))).toBe(
      PAID_CHECKOUT_NOT_READY_MESSAGE
    );
    expect(publicApiErrorMessage(new PublicError('Özel alan mesajı'))).toBe('Özel alan mesajı');
  });

  it('düz Error ile fırlatılan mevcut Türkçe alan mesajları korunur', () => {
    for (const m of ['Yeterli bilet kalmadı', '"VIP" satışı henüz başlamadı', 'Geçersiz veya süresi dolmuş kupon']) {
      expect(publicApiErrorMessage(new Error(m))).toBe(m);
    }
  });

  it('iç ayrıntı içeren düz Error genel mesaja çevrilir', () => {
    for (const m of [
      'tosla ödeme sağlayıcısı yapılandırılmamış. Ortam değişkenlerini kontrol edin.',
      'Invalid `prisma.order.create()` invocation',
      "Cannot read properties of undefined (reading 'id')",
      'Unexpected token < in JSON at position 0',
      'iyzipay error: apiKey invalid',
      'request to https://api.example.test failed',
      'SOME_INTERNAL_CODE',
      ''
    ]) {
      expect(publicApiErrorMessage(new Error(m))).toBe(GENERIC_PUBLIC_ERROR);
    }
  });

  it('alt sınıf hatalar (TypeError, SDK/Prisma) her zaman maskelenir', () => {
    class PrismaClientKnownRequestError extends Error {}
    expect(publicApiErrorMessage(new TypeError('x'))).toBe(GENERIC_PUBLIC_ERROR);
    expect(publicApiErrorMessage(new PrismaClientKnownRequestError('Yeterli bilet kalmadı'))).toBe(GENERIC_PUBLIC_ERROR);
    expect(publicApiErrorMessage('düz metin')).toBe(GENERIC_PUBLIC_ERROR);
    expect(publicApiErrorMessage(null)).toBe(GENERIC_PUBLIC_ERROR);
  });

  it('geçici ağ/DB bağlantı hataları bağlantı mesajına çevrilir', () => {
    const e = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
    expect(publicApiErrorMessage(e)).toBe(PUBLIC_CONNECTION_ERROR);
    expect(publicApiErrorMessage(new Error('x', { cause: { code: 'P1017' } }))).toBe(PUBLIC_CONNECTION_ERROR);
  });

  it('özel fallback kullanılabilir; isMaskedError doğru sınıflar', () => {
    expect(publicApiErrorMessage(new TypeError('x'), 'Sipariş oluşturulamadı')).toBe('Sipariş oluşturulamadı');
    expect(isMaskedError(new TypeError('x'))).toBe(true);
    expect(isMaskedError(new Error('Yeterli bilet kalmadı'))).toBe(false);
    expect(isMaskedError(new PaidCheckoutDisabledError())).toBe(false);
  });
});

describe('sunucu kaydı', () => {
  it('sırları maskeler', () => {
    const out = redactSecrets(
      'postgresql://u:p@host/db sk_live_abc123 sandbox-ABCDEFGH1234 Bearer abc.def TR33 0006 1005 1978 6457 8413 26 api_key=xyz'
    );
    expect(out).not.toMatch(/u:p@host|sk_live_abc123|ABCDEFGH1234|abc\.def|8413|xyz/);
  });

  it('logServerError ad/kod/gerekçe yazar, sır yazmaz', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    logServerError('checkout', Object.assign(new Error('fail postgresql://u:pw@h/db'), { code: 'P2002' }));
    const line = String(spy.mock.calls[0]?.[1]);
    expect(line).toContain('P2002');
    expect(line).not.toContain('u:pw@h');
    logServerError('checkout', new PaidCheckoutNotReadyError(['organizatör askıya alınmış']));
    expect(String(spy.mock.calls[1]?.[1])).toContain('askıya');
    spy.mockRestore();
  });
});
