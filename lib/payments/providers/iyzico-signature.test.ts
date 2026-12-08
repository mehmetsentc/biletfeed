/**
 * GÖREV 02.1 — iyzico yanıt imzası ve kırılım çıkarımı.
 * Beklenen imza, resmi SDK'nın kendi yardımcısıyla (utils.calculateHmacSHA256Signature)
 * hesaplanır; böylece alan sırası/ayraç bizim uydurmamız değil SDK ile aynıdır.
 * NOT: Bu, iyzico sandbox doğrulaması DEĞİLDİR.
 */
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import {
  computeIyzicoSignature,
  extractIyzicoItems,
  verifyCheckoutRetrieveSignature,
  verifyRefundSignature
} from './iyzico';

const require = createRequire(import.meta.url);
const sdkUtils = require('iyzipay/lib/utils') as {
  calculateHmacSHA256Signature: (params: string[], secret: string) => string;
};
const SECRET = 'sandbox-test-secret';

describe('iyzico imza', () => {
  it('computeIyzicoSignature SDK yardımcısıyla birebir aynı', () => {
    const parts = ['SUCCESS', '12345', 'TRY', 'b1', 'c1', '10.5', '10', 'tok'];
    expect(computeIyzicoSignature(parts, SECRET)).toBe(sdkUtils.calculateHmacSHA256Signature(parts, SECRET));
  });

  it('checkout retrieve: doğru imza true, oynanmış tutar false, imza yoksa undefined', () => {
    const res: Record<string, unknown> = {
      paymentStatus: 'SUCCESS', paymentId: '12345', currency: 'TRY', basketId: 'ord-1',
      conversationId: 'ord-1', paidPrice: 10.5, price: 10, token: 'tok'
    };
    res.signature = sdkUtils.calculateHmacSHA256Signature(
      ['SUCCESS', '12345', 'TRY', 'ord-1', 'ord-1', '10.5', '10', 'tok'], SECRET
    );
    expect(verifyCheckoutRetrieveSignature(res, SECRET)).toBe(true);
    expect(verifyCheckoutRetrieveSignature({ ...res, paidPrice: 1.5 }, SECRET)).toBe(false);
    expect(verifyCheckoutRetrieveSignature({ ...res, signature: undefined }, SECRET)).toBeUndefined();
    expect(verifyCheckoutRetrieveSignature(res, undefined)).toBeUndefined();
  });

  it('refund: paymentId:price:currency:conversationId', () => {
    const res: Record<string, unknown> = { paymentId: '12345', price: '50.00', currency: 'TRY', conversationId: 'ref-1' };
    res.signature = sdkUtils.calculateHmacSHA256Signature(['12345', '50', 'TRY', 'ref-1'], SECRET);
    expect(verifyRefundSignature(res, SECRET)).toBe(true);
    expect(verifyRefundSignature({ ...res, conversationId: 'ref-2' }, SECRET)).toBe(false);
  });
});

describe('iyzico kırılım çıkarımı', () => {
  it('resmi alan itemTransactions okunur (eski kod paymentItems arıyordu)', () => {
    const items = extractIyzicoItems({
      itemTransactions: [
        { paymentTransactionId: '111', itemId: 'tt-1', paidPrice: 49.99 },
        { paymentTransactionId: 222, paidPrice: '50.01' }
      ]
    });
    expect(items).toEqual([
      { paymentTransactionId: '111', itemId: 'tt-1', paidPriceMinor: 4999 },
      { paymentTransactionId: '222', itemId: undefined, paidPriceMinor: 5001 }
    ]);
  });

  it('geçersiz kırılımlar atlanır; alan yoksa boş', () => {
    expect(extractIyzicoItems({ itemTransactions: [{ paidPrice: 1 }, { paymentTransactionId: '1' }] })).toEqual([]);
    expect(extractIyzicoItems({})).toEqual([]);
  });
});
