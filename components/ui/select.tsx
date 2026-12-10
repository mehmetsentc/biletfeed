import * as React from 'react';
import { ChevronDown } from 'lucide-react';

import { cn } from '@/lib/utils';

/**
 * Yerel <select> üzerine marka stili. Mobilde işletim sisteminin seçicisini
 * açar (en erişilebilir ve dokunmatik dostu seçenek); klavye ve ekran
 * okuyucu davranışı tarayıcıdan gelir.
 */
const Select = React.forwardRef<
  HTMLSelectElement,
  Omit<React.ComponentProps<'select'>, 'size'> & { density?: 'default' | 'sm' }
>(function Select({ className, density = 'default', children, ...props }, ref) {
  return (
    <div data-slot="select" className={cn('relative w-full', className)}>
      <select
        ref={ref}
        className={cn(
          'w-full min-w-0 cursor-pointer appearance-none rounded-[var(--radius-input)] border border-input bg-[var(--bf-input-bg)] pr-10 pl-4 text-foreground outline-none transition-all duration-[var(--duration-fast)]',
          density === 'sm' ? 'h-10 text-sm' : 'h-12 text-base md:text-sm',
          'focus-visible:border-[var(--bf-neon-pressed)] focus-visible:shadow-[var(--shadow-focus)]',
          'disabled:cursor-not-allowed disabled:opacity-50',
          'aria-invalid:border-destructive'
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-[var(--bf-text-muted)]"
      />
    </div>
  );
});

export { Select };
