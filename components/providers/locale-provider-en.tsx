'use client';

import type { ReactNode } from 'react';
import { en } from '@/lib/i18n/en';
import { LocaleContextProvider } from './locale-provider';

/** Yalnızca 'en' sözlüğünü istemci paketine ekler (GÖREV 08.1). */
export function LocaleProviderEn({ children }: { children: ReactNode }) {
  return (
    <LocaleContextProvider locale="en" t={en}>
      {children}
    </LocaleContextProvider>
  );
}
