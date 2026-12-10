import * as React from 'react';

import { cn } from '@/lib/utils';

/**
 * Yerel radyo düğmeleriyle erişilebilir seçim grubu. <fieldset> + <legend>
 * ekran okuyuculara grup adını verir; ok tuşları tarayıcıdan gelir.
 */
function RadioGroup({
  legend,
  hideLegend = false,
  className,
  children,
  ...props
}: React.ComponentProps<'fieldset'> & { legend: string; hideLegend?: boolean }) {
  return (
    <fieldset data-slot="radio-group" className={cn('grid gap-2', className)} {...props}>
      <legend className={cn('mb-2 text-sm font-semibold text-foreground', hideLegend && 'sr-only')}>
        {legend}
      </legend>
      {children}
    </fieldset>
  );
}

function RadioItem({
  label,
  description,
  className,
  ...props
}: Omit<React.ComponentProps<'input'>, 'type'> & {
  label: React.ReactNode;
  description?: React.ReactNode;
}) {
  return (
    <label
      data-slot="radio-item"
      className={cn(
        'flex min-h-11 cursor-pointer items-start gap-3 rounded-[var(--radius-input)] border border-border bg-card px-4 py-3 transition-colors',
        'hover:border-[var(--bf-gray-400)] has-[:checked]:border-[var(--bf-neon-pressed)] has-[:checked]:bg-[var(--bf-neon-transparent)]',
        'has-[:focus-visible]:shadow-[var(--shadow-focus)] has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50',
        className
      )}
    >
      <input
        type="radio"
        className="mt-0.5 size-4 shrink-0 accent-[var(--bf-neon-pressed)] outline-none"
        {...props}
      />
      <span className="grid gap-0.5">
        <span className="text-sm font-medium text-foreground">{label}</span>
        {description ? (
          <span className="text-xs text-[var(--bf-text-secondary)]">{description}</span>
        ) : null}
      </span>
    </label>
  );
}

export { RadioGroup, RadioItem };
