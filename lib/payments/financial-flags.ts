/**
 * GÖREV 02.1 — Finansal işlem yollarının açık/kapalı durumu (tek yer).
 *
 * Varsayılanların TAMAMI güvenli taraftadır: yeni ve iyzico sandbox'ında
 * doğrulanmamış para hareketi yolları, açıkça `true` verilmedikçe kapalıdır.
 * Kart iadesi (iyzico) `IYZICO_V1_REFUND_ENABLED=true` olmadıkça gönderilmez;
 * yetkili manuel iade akışı kapalıyken banka/EFT yoluna düşer. Acil durum için
 * ayrıca `IYZICO_CARD_REFUND_DISABLED=true` tüm kart iadelerini durdurur.
 */
import { isProductionDeployment } from '@/lib/runtime/deployment-env';

type Env = NodeJS.ProcessEnv;
const on = (v: string | undefined) => (v ?? '').trim().toLowerCase() === 'true';

/**
 * Kart iadesi gönderimi — varsayılan KAPALI (kullanıcı kararı 2026-12-08,
 * production hotfix f2cd70f ile aynı ad). Sandbox doğrulaması ve ayrı onay
 * olmadan `true` yapılmaz; kapalıyken iade isteği gönderilmez, mevcut banka
 * (IBAN) iadesi / manuel inceleme yolu kullanılır.
 */
export function isCardRefundEnabled(env: Env = process.env): boolean {
  return on(env.IYZICO_V1_REFUND_ENABLED);
}

/** Acil durdurma: hiçbir kart iadesi PSP'ye gönderilmez */
export function isCardRefundKillSwitchOn(env: Env = process.env): boolean {
  return on(env.IYZICO_CARD_REFUND_DISABLED);
}

/** Biletsiz tahsilat (payment_captures) iadesi — yeni yol, varsayılan KAPALI */
export function isCaptureRefundEnabled(env: Env = process.env): boolean {
  return on(env.CAPTURE_REFUND_ENABLED);
}

/**
 * İnsan onayı olmadan iade — varsayılan KAPALI. Yalnızca production'da,
 * AUTO_REFUND_ENABLED=true VE biletsiz tahsilat iadesi açıkken çalışır.
 */
export function isAutoRefundEnabled(env: Env = process.env): boolean {
  return on(env.AUTO_REFUND_ENABLED) && isProductionDeployment(env) && isCaptureRefundEnabled(env);
}

/** iyzico Refund V2 (paymentId) — sandbox doğrulaması işareti olmadan KAPALI */
export function isIyzicoRefundV2Enabled(env: Env = process.env): boolean {
  return (env.IYZICO_REFUND_API ?? '').trim().toLowerCase() === 'v2' && on(env.IYZICO_REFUND_V2_VERIFIED);
}

/** Çok kırılımlı ödemede kırılım başına v1 iade — varsayılan KAPALI */
export function isMultiItemRefundEnabled(env: Env = process.env): boolean {
  return on(env.IYZICO_MULTI_ITEM_REFUND_ENABLED);
}

/**
 * iyzico yanıt imzası: `log` (varsayılan; uyuşmazlık kaydedilir, akış sürer)
 * veya `enforce` (uyuşmazlıkta tahsilat incelemeye, iade `unknown`).
 * Sandbox'ta doğrulanmadan `enforce` açılmamalı (yanlış pozitif ödemeyi bekletir).
 */
export function iyzicoSignatureMode(env: Env = process.env): 'log' | 'enforce' {
  return (env.IYZICO_SIGNATURE_MODE ?? '').trim().toLowerCase() === 'enforce' ? 'enforce' : 'log';
}

/**
 * GÖREV 03 — mutabakat cron modu: `off` (varsayılan), `dry_run` veya
 * `reconciliation` (bulgu yazar, para hareketi yok). Başka değer → off.
 *
 * FAZ 7.1: `dry_run` da iyzico raporlama API'sine GERÇEK istek atar; sağlayıcı
 * çağrısı ayrı onay gerektirdiğinden varsayılan kapalıdır (fail-closed).
 */
export function reconciliationCronMode(env: Env = process.env): 'dry_run' | 'reconciliation' | 'off' {
  const v = (env.RECON_CRON_MODE ?? '').trim().toLowerCase();
  return v === 'reconciliation' || v === 'dry_run' ? v : 'off';
}

/** GÖREV 03 — bulgu bazlı doğrulanmış düzeltme (REPAIR) — varsayılan KAPALI */
export function isReconciliationRepairEnabled(env: Env = process.env): boolean {
  return on(env.RECONCILIATION_REPAIR_ENABLED);
}

/** Açık finansal yolların özeti (sağlık/rapor; değer değil yalnızca durum) */
export function financialFlagsSummary(env: Env = process.env) {
  return {
    cardRefund: isCardRefundEnabled(env),
    cardRefundKillSwitch: isCardRefundKillSwitchOn(env),
    captureRefund: isCaptureRefundEnabled(env),
    autoRefund: isAutoRefundEnabled(env),
    refundV2: isIyzicoRefundV2Enabled(env),
    multiItemRefund: isMultiItemRefundEnabled(env),
    signatureMode: iyzicoSignatureMode(env),
    reconCronMode: reconciliationCronMode(env),
    reconRepair: isReconciliationRepairEnabled(env)
  };
}
