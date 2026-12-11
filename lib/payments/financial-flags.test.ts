/** GÖREV 02.1 — finansal bayrakların varsayılanları güvenli tarafta olmalı. */
import { describe, expect, it } from 'vitest';
import { financialFlagsSummary, isAutoRefundEnabled, isIyzicoRefundV2Enabled } from './financial-flags';

const E = (v: Record<string, string>) => v as unknown as NodeJS.ProcessEnv;

describe('financial-flags', () => {
  it('hiçbir env yokken tüm yeni para yolları kapalı, imza log modunda', () => {
    expect(financialFlagsSummary(E({}))).toEqual({
      cardRefund: false,
      cardRefundKillSwitch: false,
      captureRefund: false,
      autoRefund: false,
      refundV2: false,
      multiItemRefund: false,
      signatureMode: 'log',
      reconCronMode: 'off',
      reconRepair: false
    });
  });

  it('otomatik iade: AUTO_REFUND_ENABLED tek başına yetmez (production + tahsilat iadesi gerekir)', () => {
    const env = { AUTO_REFUND_ENABLED: 'true' };
    expect(isAutoRefundEnabled(E(env))).toBe(false);
    expect(isAutoRefundEnabled(E({ ...env, VERCEL_ENV: 'preview', CAPTURE_REFUND_ENABLED: 'true' }))).toBe(false);
    expect(isAutoRefundEnabled(E({ ...env, VERCEL_ENV: 'production' }))).toBe(false);
    expect(isAutoRefundEnabled(E({ ...env, VERCEL_ENV: 'production', CAPTURE_REFUND_ENABLED: 'true' }))).toBe(true);
  });

  it('Refund V2 yalnızca sandbox doğrulama bayrağıyla açılır', () => {
    expect(isIyzicoRefundV2Enabled(E({ IYZICO_REFUND_API: 'v2' }))).toBe(false);
    expect(isIyzicoRefundV2Enabled(E({ IYZICO_REFUND_API: 'v2', IYZICO_REFUND_V2_VERIFIED: 'true' }))).toBe(true);
  });
});

describe('reconciliationCronMode (FAZ 7.1)', () => {
  it('varsayılan ve bilinmeyen değer: off (sağlayıcı çağrısı yok)', async () => {
    const { reconciliationCronMode } = await import('./financial-flags');
    const env = (v?: string) => ({ RECON_CRON_MODE: v }) as unknown as NodeJS.ProcessEnv;
    expect(reconciliationCronMode(env())).toBe('off');
    expect(reconciliationCronMode(env('evet'))).toBe('off');
    expect(reconciliationCronMode(env(' DRY_RUN '))).toBe('dry_run');
    expect(reconciliationCronMode(env('reconciliation'))).toBe('reconciliation');
  });
});
