import * as React from 'react';

import { cn } from '@/lib/utils';

const Textarea = React.forwardRef<HTMLTextAreaElement, React.ComponentProps<'textarea'>>(
  function Textarea({ className, ...props }, ref) {
    return (
      <textarea
        ref={ref}
        data-slot="textarea"
        className={cn(
          'flex min-h-28 w-full min-w-0 rounded-[var(--radius-input)] border border-input bg-[var(--bf-input-bg)] px-4 py-3 text-base text-foreground outline-none transition-all duration-[var(--duration-fast)] md:text-sm',
          'placeholder:text-[var(--bf-text-muted)]',
          'focus-visible:border-[var(--bf-neon-pressed)] focus-visible:shadow-[var(--shadow-focus)]',
          'disabled:cursor-not-allowed disabled:opacity-50',
          'aria-invalid:border-destructive',
          className
        )}
        {...props}
      />
    );
  }
);

export { Textarea };
