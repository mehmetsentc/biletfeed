'use client';

import type { ReactNode } from 'react';
import { de } from '@/lib/i18n/de';
import { LocaleContextProvider } from './locale-provider';

/** Yalnızca 'de' sözlüğünü istemci paketine ekler (GÖREV 08.1). */
export function LocaleProviderDe({ children }: { children: ReactNode }) {
  return (
    <LocaleContextProvider locale="de" t={de}>
      {children}
    </LocaleContextProvider>
  );
}
