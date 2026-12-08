'use client';

import type { ReactNode } from 'react';
import { tr } from '@/lib/i18n/tr';
import { LocaleContextProvider } from './locale-provider';

/** Yalnızca 'tr' sözlüğünü istemci paketine ekler (GÖREV 08.1). */
export function LocaleProviderTr({ children }: { children: ReactNode }) {
  return (
    <LocaleContextProvider locale="tr" t={tr}>
      {children}
    </LocaleContextProvider>
  );
}
