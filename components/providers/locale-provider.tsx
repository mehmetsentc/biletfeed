'use client';

import {
  createContext,
  useContext,
  useMemo,
  type ReactNode
} from 'react';
import { tr, type TranslationKeys } from '@/lib/i18n/tr';
import { DEFAULT_LOCALE, type AppLocale as Locale } from '@/lib/i18n/locale';

type LocaleContextValue = {
  locale: Locale;
  t: TranslationKeys;
};

// Varsayılan (provider dışı) sözlük TR. Diğer dillerin sözlükleri yalnızca o dil
// seçiliyken yüklenen ayrı istemci modüllerindedir (locale-provider-{en,de,ru}.tsx);
// dil seçimi sunucuda yapılır (localized-provider.tsx) — GÖREV 08.1.
const LocaleContext = createContext<LocaleContextValue>({
  locale: DEFAULT_LOCALE,
  t: tr
});

export function LocaleContextProvider({
  locale,
  t,
  children
}: {
  locale: Locale;
  t: TranslationKeys;
  children: ReactNode;
}) {
  const value = useMemo(() => ({ locale, t }), [locale, t]);

  return (
    <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>
  );
}

export function useLocale(): Locale {
  return useContext(LocaleContext).locale;
}

export function useTranslations(): TranslationKeys {
  return useContext(LocaleContext).t;
}
