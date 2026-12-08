'use client';

import dynamic from 'next/dynamic';
import type { ReactNode } from 'react';
import type { AppLocale } from '@/lib/i18n/locale';
import { LocaleProviderTr } from './locale-provider-tr';

// TR (varsayılan dil) statik; diğer dillerin sözlükleri yalnızca o dil render
// edildiğinde yüklenen ayrı chunk'larda (SSR'da da render edilir, chunk o istekte
// preload edilir → hidrasyon uyuşmazlığı yok). GÖREV 08.1: 4 sözlük (~30 KiB gzip)
// her sayfanın ilk JS'ine giriyordu.
const LocaleProviderEn = dynamic(() => import('./locale-provider-en').then((m) => m.LocaleProviderEn));
const LocaleProviderDe = dynamic(() => import('./locale-provider-de').then((m) => m.LocaleProviderDe));
const LocaleProviderRu = dynamic(() => import('./locale-provider-ru').then((m) => m.LocaleProviderRu));

export function LocalizedProvider({ locale, children }: { locale: AppLocale; children: ReactNode }) {
  switch (locale) {
    case 'en':
      return <LocaleProviderEn>{children}</LocaleProviderEn>;
    case 'de':
      return <LocaleProviderDe>{children}</LocaleProviderDe>;
    case 'ru':
      return <LocaleProviderRu>{children}</LocaleProviderRu>;
    default:
      return <LocaleProviderTr>{children}</LocaleProviderTr>;
  }
}
