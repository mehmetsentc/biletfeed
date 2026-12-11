/**
 * GÖREV 03 — mutabakat yardımcıları (DB'siz). Sağlayıcı verisi resmi
 * dokümandaki örnek yanıttan alınmıştır; bu bir sandbox doğrulaması DEĞİLDİR.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addDays, enumerateDates, istanbulDate, istanbulDayRange, providerBusinessDate } from './time';
import { createIyzicoReconSource, createReadGate, mapPaymentDetail, mapReportingTx, ProviderReportingError } from './source';
import { isConfirmedStatus, scopeKeyOf, validateScope } from './engine';

describe('Europe/Istanbul iş günü', () => {
  it('UTC 21:30 İstanbul’da ertesi gündür', () => {
    expect(istanbulDate(new Date('2025-01-09T21:30:00Z'))).toBe('2025-01-10');
    expect(istanbulDate(new Date('2025-01-09T20:59:59Z'))).toBe('2025-01-09');
  });
  it('gün aralığı UTC+3 gece yarısı', () => {
    const r = istanbulDayRange('2025-07-14');
    expect(r.start.toISOString()).toBe('2025-07-13T21:00:00.000Z');
    expect(r.end.toISOString()).toBe('2025-07-14T21:00:00.000Z');
  });
  it('takvim aritmetiği ve sağlayıcı zaman metni', () => {
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(enumerateDates('2024-12-30', '2025-01-02')).toEqual(['2024-12-30', '2024-12-31', '2025-01-01', '2025-01-02']);
    expect(providerBusinessDate('2025-07-14 23:59:59', 'x')).toBe('2025-07-14');
    expect(providerBusinessDate(null, '2025-01-01')).toBe('2025-01-01');
  });
  it('kapsam doğrulama ve anahtar', () => {
    const now = new Date('2025-02-01T12:00:00Z');
    expect(scopeKeyOf({ type: 'daily' }, now)).toBe('daily:2025-01-29..2025-01-31');
    expect(() => validateScope({ type: 'range', from: '2025-01-10', to: '2025-01-01' }, now)).toThrow();
    expect(() => validateScope({ type: 'range', from: '2024-01-01', to: '2025-01-01' }, now)).toThrow(/31/);
    expect(() => validateScope({ type: 'range', from: '2025-01-01', to: '2025-03-01' }, now)).toThrow(/Gelecek/);
    expect(() => validateScope({ type: 'payment', paymentId: '12a' }, now)).toThrow();
  });
});

describe('raporlama eşleme (resmi doküman örneği)', () => {
  const docPayment = {
    transactionType: 'PAYMENT', transactionDate: '2025-07-14 14:44:46', transactionId: 26509581, transactionStatus: 2,
    paymentTxId: 26509581, paymentId: 24511629, conversationId: '123456789', price: 0.3, paidPrice: 0.33,
    transactionCurrency: 'TRY', iyzicoCommission: 0.011517, merchantPayoutAmount: 0.243483, basketId: 'B67832',
    authCode: '610336', posOrderId: 'mock12', hostReference: 'mock00001iyzihostrfn'
  };
  const docRefund = {
    transactionType: 'REFUND', transactionDate: '2025-07-14 14:48:24', transactionId: 3666275, afterSettlement: 0,
    paymentTxId: 26509582, paymentId: 24511629, conversationId: '123456789', price: 0.55, paidPrice: 1.1, transactionCurrency: 'TRY'
  };
  it('PAYMENT tutarı paidPrice, REFUND tutarı price (kuruş)', () => {
    const p = mapReportingTx(docPayment)!;
    expect(p).toMatchObject({ transactionType: 'PAYMENT', transactionId: '26509581', paymentId: '24511629', amountMinor: 33, providerStatus: '2' });
    const r = mapReportingTx(docRefund)!;
    expect(r).toMatchObject({ transactionType: 'REFUND', amountMinor: 55, paymentTxId: '26509582', afterSettlement: false });
  });
  it('komisyon, yetki kodu, POS ve kart alanları saklanmaz', () => {
    const keys = Object.keys(mapReportingTx(docPayment)!);
    for (const k of ['authCode', 'posOrderId', 'hostReference', 'iyzicoCommission', 'merchantPayoutAmount', 'binNumber', 'lastFourDigits']) {
      expect(keys).not.toContain(k);
    }
    const d = mapPaymentDetail({
      paymentId: 25236546, paymentStatus: 1, paidPrice: 50, currency: 'TRY', paymentConversationId: '123321',
      binNumber: '552608', lastFourDigits: '0006', cardFamily: 'Axess', cancels: [],
      itemTransactions: [{ paymentTransactionId: 27225634, paidPrice: 50, refunds: [{ refundTxId: 3673487, refundConversationId: 'c', refundPrice: 0.5, refundStatus: 1, createdDate: '2025-08-28T15:19:08Z', currencyCode: 'TRY' }] }]
    })!;
    expect(JSON.stringify(d)).not.toMatch(/552608|0006|Axess/);
    expect(d.items[0].refunds[0]).toMatchObject({ refundTxId: '3673487', amountMinor: 50, status: '1' });
  });
  it('tanımsız durum kodları başarılı sayılmaz', () => {
    expect(isConfirmedStatus('1')).toBe(true);
    expect(isConfirmedStatus('SUCCESS')).toBe(true);
    for (const s of ['0', '2', '-1', 'FAILURE', null]) expect(isConfirmedStatus(s)).toBe(false);
  });
});

describe('okuma kapısı: zaman aşımı, yeniden deneme, hız sınırı', () => {
  const sleeps: number[] = [];
  const policy = { timeoutMs: 20, maxAttempts: 3, backoffMs: 100, minIntervalMs: 0, sleep: async (ms: number) => void sleeps.push(ms) };

  it('ağ hatası yeniden denenir (üstel bekleme), sonra başarı', async () => {
    sleeps.length = 0;
    let n = 0;
    const read = createReadGate(policy);
    const out = await read('x', async () => {
      n += 1;
      if (n < 3) throw new Error('ECONNRESET');
      return 'ok';
    });
    expect([out, n]).toEqual(['ok', 3]);
    expect(sleeps).toEqual([100, 200]);
  });
  it('zaman aşımı sınıflandırılır; tükenince TIMEOUT', async () => {
    const read = createReadGate(policy);
    await expect(read('x', () => new Promise(() => {}))).rejects.toMatchObject({ code: 'TIMEOUT' });
  });
  it('sağlayıcının açık hata yanıtı yeniden denenmez', async () => {
    let n = 0;
    const read = createReadGate(policy);
    await expect(
      read('x', async () => {
        n += 1;
        throw new ProviderReportingError('IYZICO_1000', 'x', false);
      })
    ).rejects.toMatchObject({ code: 'IYZICO_1000' });
    expect(n).toBe(1);
  });
});

describe('Preview canlı işlem koruması', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('Preview’da canlı iyzico adresiyle raporlama istemcisi oluşturulamaz', () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('IYZICO_API_KEY', 'k');
    vi.stubEnv('IYZICO_SECRET_KEY', 's');
    vi.stubEnv('IYZICO_BASE_URL', 'https://api.iyzipay.com');
    expect(() => createIyzicoReconSource()).toThrow(/sandbox/);
  });
});
