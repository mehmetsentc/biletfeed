import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const verify = vi.fn();
const fulfill = vi.fn();
const failPending = vi.fn();
vi.mock('@/lib/payments/process', () => ({
  verifyPaymentCallback: (...a: unknown[]) => verify(...a)
}));
vi.mock('@/lib/payments/verify-order-payment', () => ({
  verifyOrderPaymentAmount: async () => ({ ok: true })
}));
vi.mock('@/lib/services/orders', () => ({
  fulfillPaidOrder: (...a: unknown[]) => fulfill(...a),
  failPendingOrder: (...a: unknown[]) => failPending(...a)
}));
vi.mock('@/lib/payments/payment-audit', () => ({ logPaymentAudit: () => {} }));
// RC (GÖREV 02): doğrulanmış ödeme capture defteri üzerinden biletlenir.
vi.mock('@/lib/payments/captures', () => ({
  handleVerifiedPayment: async (p: { verified: { orderId: string } }) => {
    const r = await fulfill(p.verified);
    return { outcome: 'fulfilled', captureId: 'c1', ...r };
  }
}));

import { GET, POST } from './route';

const ORDER = '11111111-2222-3333-4444-555555555555';
const req = (provider: string) =>
  new NextRequest(`https://biletfeed.com/api/payments/callback/${provider}`, {
    method: 'POST',
    body: 'x=1',
    headers: { 'content-type': 'application/x-www-form-urlencoded' }
  });
const params = (provider: string) => ({ params: Promise.resolve({ provider }) });

describe('ödeme callback — kullanılmayan sağlayıcılar (R13)', () => {
  beforeEach(() => {
    verify.mockReset();
    fulfill.mockReset();
    failPending.mockReset();
  });

  it.each(['paytr', 'stripe', 'PAYTR'])('%s: kontrollü 410, doğrulama/DB çağrısı yok', async (p) => {
    const res = await POST(req(p), params(p));
    expect(res.status).toBe(410);
    expect(verify).not.toHaveBeenCalled();
    expect(fulfill).not.toHaveBeenCalled();
    expect(failPending).not.toHaveBeenCalled();
    expect((await GET(req(p), params(p))).status).toBe(410);
  });

  it('bilinmeyen sağlayıcı 400', async () => {
    expect((await POST(req('xyz'), params('xyz'))).status).toBe(400);
  });

  it("Tosla geçmiş sipariş callback'i işlenmeye devam eder (302 başarılı)", async () => {
    verify.mockResolvedValue({
      valid: true,
      orderId: ORDER,
      providerPaymentId: 'p1',
      status: 'paid',
      amount: 100,
      currency: 'TRY'
    });
    fulfill.mockResolvedValue({ orderId: ORDER, ticketCount: 1, alreadyFulfilled: false });
    const res = await POST(req('tosla'), params('tosla'));
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain(`/odeme/basarili?order=${ORDER}`);
    expect(verify).toHaveBeenCalledWith('tosla', expect.anything());
    expect(fulfill).toHaveBeenCalledTimes(1);
  });

  it('iyzico doğrulama hatasında 500 yerine başarısız sayfasına 302', async () => {
    verify.mockRejectedValue(new Error('beklenmeyen'));
    const res = await POST(req('iyzico'), params('iyzico'));
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('/odeme/basarisiz');
  });
});
