import crypto from 'crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { toslaPaymentProvider, toToslaOrderId } from '@/lib/payments/providers/tosla';

const STORE = 'store-key';
const CLIENT = '1000';
const API_USER = 'api-user';
const ORDER = '0b6d6c1e-1111-4222-8333-944455556666';

beforeAll(() => {
  process.env.TOSLA_CLIENT_ID = CLIENT;
  process.env.TOSLA_API_USER = API_USER;
  process.env.TOSLA_API_PASS = 'x';
  process.env.TOSLA_STORE_KEY = STORE;
});

function sign(fields: Record<string, string>, params: string[]) {
  const full = { ...fields, ClientId: CLIENT, ApiUser: API_USER } as Record<string, string>;
  const hash = crypto
    .createHash('sha512')
    .update(STORE + params.map((p) => full[p] ?? '').join(''), 'utf8')
    .digest('base64');
  return { ...fields, HashParameters: params.join(','), Hash: hash };
}

function req(data: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(data)) fd.append(k, v);
  return new Request('https://biletfeed.com/api/payments/callback/tosla', { method: 'POST', body: fd });
}

const base = {
  OrderId: toToslaOrderId(ORDER),
  echo: ORDER,
  BankResponseCode: '00',
  RequestStatus: '1',
  MdStatus: '1',
  Amount: '1050'
};
const fullParams = ['ClientId', 'ApiUser', 'OrderId', 'MdStatus', 'BankResponseCode', 'RequestStatus'];

describe('Tosla callback doğrulaması', () => {
  it('geçerli imzalı ödeme kabul edilir', async () => {
    const r = await toslaPaymentProvider.verifyCallback(req(sign(base, fullParams)));
    expect(r).toMatchObject({ valid: true, status: 'paid', orderId: ORDER });
    // Amount imzada yok → güvenilmez
    expect(r.amount).toBeUndefined();
  });

  it('karar alanlarını kapsamayan imza reddedilir', async () => {
    const r = await toslaPaymentProvider.verifyCallback(
      req(sign(base, ['ClientId', 'ApiUser', 'OrderId']))
    );
    expect(r.valid).toBe(false);
  });

  it("imzasız echo başka siparişe yönlendirilemez", async () => {
    const signed = sign(base, fullParams);
    const r = await toslaPaymentProvider.verifyCallback(
      req({ ...signed, echo: 'ffffffff-ffff-4fff-8fff-ffffffffffff' })
    );
    expect(r.valid).toBe(false);
  });

  it('değiştirilmiş hash reddedilir', async () => {
    const signed = sign(base, fullParams);
    const r = await toslaPaymentProvider.verifyCallback(req({ ...signed, MdStatus: '1', BankResponseCode: '05' }));
    // BankResponseCode imzalı: değişiklik hash'i bozar
    expect(r.valid).toBe(false);
  });
});
