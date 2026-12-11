import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const createCheckout = vi.fn();
const createCartCheckout = vi.fn();
vi.mock('@/lib/auth/session', () => ({ verifySessionCookie: async () => ({ uid: 'u1' }) }));
vi.mock('@/lib/auth/csrf', () => ({ isSameOriginRequest: () => true }));
vi.mock('@/lib/security/rate-limit', () => ({ rateLimitOrNullAsync: async () => null }));
vi.mock('@/lib/services/orders', () => ({ createCheckout: (...a: unknown[]) => createCheckout(...a) }));
vi.mock('@/lib/services/cart-checkout', () => ({
  createCartCheckout: (...a: unknown[]) => createCartCheckout(...a)
}));

import { POST as checkoutPOST } from './route';
import { POST as cartPOST } from '../cart-checkout/route';
import { GENERIC_PUBLIC_ERROR } from '@/lib/http/public-error';
import { PaidCheckoutDisabledError, PAID_CHECKOUT_DISABLED_MESSAGE } from '@/lib/payments/sales-lock';

const attendee = { attendeeName: 'Ayşe Yılmaz', attendeeEmail: 'ayse@example.test', attendeePhone: '05551234567' };
const singleReq = () =>
  new NextRequest('https://biletfeed.com/api/orders/checkout', {
    method: 'POST',
    body: JSON.stringify({ eventSlug: 'e', quantity: 1, ...attendee }),
    headers: { 'content-type': 'application/json' }
  });
const cartReq = () =>
  new NextRequest('https://biletfeed.com/api/orders/cart-checkout', {
    method: 'POST',
    body: JSON.stringify({
      items: [{ eventSlug: 'e', quantity: 1, ticketTypeId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301' }],
      ...attendee
    }),
    headers: { 'content-type': 'application/json' }
  });

describe('ödeme uçları — ham hata maskeleme', () => {
  beforeEach(() => {
    createCheckout.mockReset();
    createCartCheckout.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  const cases: Array<[string, () => Promise<Response>, ReturnType<typeof vi.fn>]> = [
    ['tekli', () => checkoutPOST(singleReq()), createCheckout],
    ['sepet', () => cartPOST(cartReq()), createCartCheckout]
  ];

  it.each(cases)('%s: beklenmeyen hata genel Türkçe mesaj + 500, ham metin dönmez', async (_n, call, svc) => {
    svc.mockRejectedValue(new TypeError("Cannot read properties of undefined (reading 'secret')"));
    const res = await call();
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toBe(GENERIC_PUBLIC_ERROR);
    expect(JSON.stringify(body)).not.toMatch(/secret|undefined/);
  });

  it.each(cases)('%s: sağlayıcı yapılandırma metni sızmaz', async (_n, call, svc) => {
    svc.mockRejectedValue(new Error('tosla ödeme sağlayıcısı yapılandırılmamış. Ortam değişkenlerini kontrol edin.'));
    const body = await (await call()).json();
    expect(body.error).toBe(GENERIC_PUBLIC_ERROR);
  });

  it.each(cases)('%s: satış kilidi mesajı korunur (400)', async (_n, call, svc) => {
    svc.mockRejectedValue(new PaidCheckoutDisabledError());
    const res = await call();
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(PAID_CHECKOUT_DISABLED_MESSAGE);
  });

  it.each(cases)('%s: mevcut Türkçe alan mesajı korunur (400)', async (_n, call, svc) => {
    svc.mockRejectedValue(new Error('Yeterli bilet kalmadı'));
    const res = await call();
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('Yeterli bilet kalmadı');
  });
});

describe('bozuk JSON gövdesi', () => {
  it('tekli ve sepet checkout 400 döner (500 değil)', async () => {
    for (const mod of [await import('./route'), await import('../cart-checkout/route')]) {
      const req = new Request('http://localhost/api/orders/checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{bozuk'
      });
      const res = await mod.POST(req as never);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe('Geçersiz istek gövdesi');
    }
  });
});
