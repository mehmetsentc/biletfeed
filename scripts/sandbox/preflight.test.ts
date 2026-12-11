import { describe, expect, it } from 'vitest';
import { sandboxPreflight } from './iyzico-sandbox-smoke';
import { parasutPreflight } from './parasut-test-company-check';

const iyz = {
  IYZICO_BASE_URL: 'https://sandbox-api.iyzipay.com',
  IYZICO_API_KEY: 'sandbox-a',
  IYZICO_SECRET_KEY: 'sandbox-b'
} as unknown as NodeJS.ProcessEnv;

describe('iyzico sandbox ön kontrolü', () => {
  it('sandbox adres + sandbox- önekli anahtarlarla geçer', () => {
    expect(sandboxPreflight(iyz)).toEqual([]);
  });
  it('canlı adresi, canlı anahtarı ve production ortamını reddeder', () => {
    expect(sandboxPreflight({ ...iyz, IYZICO_BASE_URL: 'https://api.iyzipay.com' })).toHaveLength(1);
    expect(sandboxPreflight({ ...iyz, IYZICO_API_KEY: 'live-key' })).toHaveLength(1);
    expect(sandboxPreflight({ ...iyz, VERCEL_ENV: 'production' })).toHaveLength(1);
    expect(sandboxPreflight({} as unknown as NodeJS.ProcessEnv).length).toBeGreaterThanOrEqual(3);
  });
});

const par = {
  PARASUT_COMPANY_ID: '123',
  PARASUT_TEST_COMPANY_CONFIRM: '123',
  PARASUT_CLIENT_ID: 'x',
  PARASUT_CLIENT_SECRET: 'x',
  PARASUT_USERNAME: 'x',
  PARASUT_PASSWORD: 'x'
} as unknown as NodeJS.ProcessEnv;

describe('Paraşüt test şirketi ön kontrolü', () => {
  it('teyit eşleşince geçer', () => {
    expect(parasutPreflight(par)).toEqual([]);
  });
  it('teyitsiz, eşleşmeyen, e-belge açık veya production ise reddeder', () => {
    expect(parasutPreflight({ ...par, PARASUT_TEST_COMPANY_CONFIRM: '' })).toHaveLength(1);
    expect(parasutPreflight({ ...par, PARASUT_TEST_COMPANY_CONFIRM: '999' })).toHaveLength(1);
    expect(parasutPreflight({ ...par, EINVOICE_ENABLED: 'true' })).toHaveLength(1);
    expect(parasutPreflight({ ...par, VERCEL_ENV: 'production' })).toHaveLength(1);
  });
});
