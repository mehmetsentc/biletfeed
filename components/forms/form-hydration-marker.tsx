'use client';

import { useEffect } from 'react';

declare global {
  interface Window {
    __bfFormRetry?: () => void;
  }
}

const RETRY_MS = 250;
const MAX_TRIES = 40;

/**
 * Hydration öncesi durdurulan gönderimleri, React form handler'ları bağlanınca
 * bir kez yeniden tetikler. Handler hâlâ bağlı değilse guard betiği gönderimi
 * tekrar durdurur ve işaretler; deneme sayısı sınırlıdır (~10 sn).
 */
export function FormHydrationMarker() {
  useEffect(() => {
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      const pending = document.querySelectorAll<HTMLFormElement>('form[data-bf-pending-submit]');
      if (pending.length === 0) return;
      tries += 1;
      pending.forEach((form) => {
        form.removeAttribute('data-bf-pending-submit');
        if (form.isConnected && typeof form.requestSubmit === 'function') form.requestSubmit();
      });
    };
    const schedule = () => {
      if (timer || tries >= MAX_TRIES) return;
      timer = setTimeout(flush, RETRY_MS);
    };
    window.__bfFormRetry = schedule;
    schedule();
    return () => {
      if (timer) clearTimeout(timer);
      if (window.__bfFormRetry === schedule) window.__bfFormRetry = undefined;
    };
  }, []);
  return null;
}
