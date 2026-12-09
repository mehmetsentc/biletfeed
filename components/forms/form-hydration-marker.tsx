'use client';

import { useEffect } from 'react';

declare global {
  interface Window {
    __bfFormsHydrated?: boolean;
  }
}

/** Hydration tamamlandı işareti + hydration öncesi bekletilen gönderimi bir kez tekrarla. */
export function FormHydrationMarker() {
  useEffect(() => {
    window.__bfFormsHydrated = true;
    const pending = document.querySelectorAll<HTMLFormElement>('form[data-bf-pending-submit]');
    pending.forEach((form) => {
      form.removeAttribute('data-bf-pending-submit');
      if (form.isConnected && typeof form.requestSubmit === 'function') form.requestSubmit();
    });
  }, []);
  return null;
}
