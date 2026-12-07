import {
  getEInvoiceConfig,
  isEFaturaChannelReady,
  type EInvoiceConfig
} from '@/lib/accounting/einvoice/config';
import { isParasutConfigured } from '@/lib/accounting/einvoice/parasut/config';
import { createParasutEInvoiceProvider } from '@/lib/accounting/einvoice/parasut/provider';
import { createGibEarsivProvider } from '@/lib/accounting/einvoice/providers/gib-earsiv';
import { createGibEfaturaProvider } from '@/lib/accounting/einvoice/providers/gib-efatura';
import { createHttpEInvoiceProvider } from '@/lib/accounting/einvoice/providers/http';
import { createMockEInvoiceProvider } from '@/lib/accounting/einvoice/providers/mock';
import type {
  EInvoiceDocumentKind,
  EInvoiceProvider
} from '@/lib/accounting/einvoice/types';
import { getDeploymentEnv, isLiveInvoicingAllowed } from '@/lib/runtime/deployment-env';

/**
 * Ortam koruması (GÖREV 01.2): gerçek e-Fatura/e-Arşiv/Paraşüt kanalları
 * yalnızca VERCEL_ENV=production'da döner. Preview'da (production verisi +
 * production Paraşüt anahtarları görünür) fatura kesilmez; çağıranlar `null`u
 * zaten "atlandı" olarak işler. Mock kanal etkilenmez.
 */
function guardLiveInvoicing(provider: EInvoiceProvider | null): EInvoiceProvider | null {
  if (!provider || provider.name === 'mock' || isLiveInvoicingAllowed()) return provider;
  console.warn(
    '[einvoice] canlı fatura kanalı bu ortamda kapalı — atlandı',
    JSON.stringify({ provider: provider.name, environment: getDeploymentEnv() })
  );
  return null;
}

/** Ana e-Arşiv / genel provider (EINVOICE_PROVIDER) */
export function getEInvoiceProvider(
  config: EInvoiceConfig = getEInvoiceConfig()
): EInvoiceProvider | null {
  return guardLiveInvoicing(selectEInvoiceProvider(config));
}

function selectEInvoiceProvider(config: EInvoiceConfig): EInvoiceProvider | null {
  if (!config.enabled || config.provider === 'none') return null;

  if (config.provider === 'parasut') {
    if (!isParasutConfigured(config.parasut)) {
      if (process.env.NODE_ENV !== 'production') {
        console.warn(
          '[einvoice] EINVOICE_PROVIDER=parasut ama PARASUT_* eksik — mock (yalnızca development)'
        );
        return createMockEInvoiceProvider();
      }
      // Production’da sessiz mock yasak — Paraşüt’e gitmeden “kesildi” görünmesin
      return null;
    }
    return createParasutEInvoiceProvider(config.parasut);
  }

  if (config.provider === 'gib' || config.provider === 'gib-efatura') {
    // gib-efatura EINVOICE_PROVIDER değeri e-Arşiv için gib portalına düşer;
    // e-Fatura ayrı resolveProviderForKind ile seçilir.
    if (!config.username || !config.password) {
      if (process.env.NODE_ENV !== 'production') {
        console.warn(
          '[einvoice] EINVOICE_PROVIDER=gib ama kullanıcı/şifre yok — mock (yalnızca development)'
        );
        return createMockEInvoiceProvider();
      }
      // Production’da sessiz mock yasak — sahte fatura numarası “kesildi” görünmesin
      console.error('[einvoice] EINVOICE_PROVIDER=gib ama kullanıcı/şifre yok — fatura atlandı');
      return null;
    }
    return createGibEarsivProvider(config);
  }

  if (config.provider === 'http') {
    if (!config.apiBaseUrl) {
      if (config.sandbox) return createMockEInvoiceProvider();
      return null;
    }
    return createHttpEInvoiceProvider(config);
  }

  // provider=mock: production’da yalnızca açıkça EINVOICE_PROVIDER=mock seçildiyse
  // (varsayılan/boş değer production’da sahte fatura üretmez)
  if (
    process.env.NODE_ENV === 'production' &&
    process.env.EINVOICE_PROVIDER?.trim().toLowerCase() !== 'mock'
  ) {
    console.error('[einvoice] EINVOICE_PROVIDER tanımsız/geçersiz — production’da mock yok, fatura atlandı');
    return null;
  }
  return createMockEInvoiceProvider();
}

/**
 * Belge tipine göre kanal seçimi:
 * - parasut → hem e-Arşiv hem e-Fatura aynı provider
 * - e_arsiv / credit_note → GİB e-Arşiv portal (veya mock/http)
 * - e_fatura → BiletFeed e-Fatura kanalı (gib-efatura); asla sessizce earsiv’e düşmez
 */
export function resolveProviderForKind(
  kind: EInvoiceDocumentKind,
  config: EInvoiceConfig = getEInvoiceConfig()
): EInvoiceProvider | null {
  if (config.provider === 'parasut') {
    return getEInvoiceProvider(config);
  }
  if (kind === 'e_fatura') {
    return getEFaturaProvider(config);
  }
  return getEInvoiceProvider(config);
}

/** Yalnızca e-Fatura kanalı */
export function getEFaturaProvider(
  config: EInvoiceConfig = getEInvoiceConfig()
): EInvoiceProvider | null {
  return guardLiveInvoicing(selectEFaturaProvider(config));
}

function selectEFaturaProvider(config: EInvoiceConfig): EInvoiceProvider | null {
  if (config.provider === 'parasut') {
    return getEInvoiceProvider(config);
  }

  if (!isEFaturaChannelReady(config)) {
    return null;
  }

  // Genel mock / http e-Fatura’yı da taşıyabilir
  if (config.provider === 'mock') {
    return createMockEInvoiceProvider();
  }
  if (config.provider === 'http' && config.apiBaseUrl) {
    return createHttpEInvoiceProvider(config);
  }

  // Kendi entegratör iskeleti (mock veya gerçek endpoint)
  if (config.efatura.enabled || config.efatura.mock) {
    return createGibEfaturaProvider({
      ...config,
      efatura: {
        ...config.efatura,
        // MOCK-only: provider submit’in enabled kontrolünden geçmesi için
        enabled: config.efatura.enabled || config.efatura.mock
      }
    });
  }

  return null;
}
