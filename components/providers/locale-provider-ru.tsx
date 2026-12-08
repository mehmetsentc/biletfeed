'use client';

import type { ReactNode } from 'react';
import { ru } from '@/lib/i18n/ru';
import { LocaleContextProvider } from './locale-provider';

/** Yalnızca 'ru' sözlüğünü istemci paketine ekler (GÖREV 08.1). */
export function LocaleProviderRu({ children }: { children: ReactNode }) {
  return (
    <LocaleContextProvider locale="ru" t={ru}>
      {children}
    </LocaleContextProvider>
  );
}
