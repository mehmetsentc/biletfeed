'use client';

import { Toaster as SonnerToaster } from 'sonner';
import { useTheme } from 'next-themes';

/**
 * Uygulama geneli bildirim (toast) alanı. Kullanım:
 *   import { toast } from 'sonner'; toast.success('Kaydedildi');
 * Bildirimler aria-live bölgesinde okunur; tema next-themes ile eşlenir.
 */
export function Toaster() {
  const { resolvedTheme } = useTheme();
  return (
    <SonnerToaster
      theme={resolvedTheme === 'dark' ? 'dark' : 'light'}
      position="top-center"
      closeButton
      containerAriaLabel="Bildirimler"
      toastOptions={{
        classNames: {
          toast:
            '!rounded-[var(--radius-card)] !border !border-border !bg-[var(--bf-elevated)] !text-foreground !shadow-[var(--shadow-md)]',
          description: '!text-[var(--bf-text-secondary)]',
          success: '[&_[data-icon]]:!text-[var(--bf-success-text)]',
          error: '[&_[data-icon]]:!text-[var(--bf-danger-text)]',
          info: '[&_[data-icon]]:!text-[var(--bf-info-text)]',
          warning: '[&_[data-icon]]:!text-[var(--bf-warning-text)]'
        }
      }}
    />
  );
}
