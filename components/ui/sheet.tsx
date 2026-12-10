'use client';

import * as React from 'react';
import * as SheetPrimitive from '@radix-ui/react-dialog';
import { XIcon } from 'lucide-react';

import { cn } from '@/lib/utils';

/**
 * Kenardan açılan panel (Drawer / Bottom Sheet). Radix Dialog üzerine kurulu:
 * odak tuzağı, Esc ile kapanma, arka plan kaydırma kilidi ve aria-modal
 * hazır gelir. `side="bottom"` mobil alt sayfa (güvenli alan payı dahil).
 */
const Sheet = SheetPrimitive.Root;
const SheetTrigger = SheetPrimitive.Trigger;
const SheetClose = SheetPrimitive.Close;

type Side = 'bottom' | 'right' | 'left';

const sideClasses: Record<Side, string> = {
  bottom:
    'inset-x-0 bottom-0 max-h-[90dvh] rounded-t-[var(--radius-dialog)] border-t pb-[env(safe-area-inset-bottom)] data-[state=open]:slide-in-from-bottom data-[state=closed]:slide-out-to-bottom',
  right:
    'inset-y-0 right-0 h-full w-[min(100%,26rem)] border-l data-[state=open]:slide-in-from-right data-[state=closed]:slide-out-to-right',
  left:
    'inset-y-0 left-0 h-full w-[min(100%,26rem)] border-r data-[state=open]:slide-in-from-left data-[state=closed]:slide-out-to-left'
};

function SheetContent({
  side = 'bottom',
  className,
  children,
  showCloseButton = true,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  side?: Side;
  showCloseButton?: boolean;
}) {
  return (
    <SheetPrimitive.Portal>
      <SheetPrimitive.Overlay className="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50 backdrop-blur-sm" />
      <SheetPrimitive.Content
        data-slot="sheet-content"
        className={cn(
          'data-[state=open]:animate-in data-[state=closed]:animate-out fixed z-50 flex flex-col gap-0 overflow-hidden border-border bg-[var(--bf-elevated)] text-foreground shadow-[var(--shadow-md)] duration-[var(--duration-normal)] motion-reduce:animate-none',
          sideClasses[side],
          className
        )}
        {...props}
      >
        {side === 'bottom' ? (
          <div aria-hidden className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-[var(--bf-gray-400)]/60" />
        ) : null}
        {children}
        {showCloseButton ? (
          <SheetPrimitive.Close className="absolute top-3 right-3 inline-flex size-11 items-center justify-center rounded-full text-[var(--bf-text-secondary)] outline-none transition-colors hover:bg-[var(--bf-muted-surface)] hover:text-foreground focus-visible:shadow-[var(--shadow-focus)]">
            <XIcon className="size-5" />
            <span className="sr-only">Kapat</span>
          </SheetPrimitive.Close>
        ) : null}
      </SheetPrimitive.Content>
    </SheetPrimitive.Portal>
  );
}

function SheetHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sheet-header"
      className={cn('shrink-0 border-b border-border px-5 py-4 pr-14', className)}
      {...props}
    />
  );
}

function SheetBody({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sheet-body"
      className={cn('min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4', className)}
      {...props}
    />
  );
}

function SheetFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn('flex shrink-0 gap-2 border-t border-border px-5 py-3.5', className)}
      {...props}
    />
  );
}

function SheetTitle({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      className={cn('text-lg leading-tight font-bold text-foreground', className)}
      {...props}
    />
  );
}

function SheetDescription({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      className={cn('mt-1 text-sm text-[var(--bf-text-secondary)]', className)}
      {...props}
    />
  );
}

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetBody,
  SheetFooter,
  SheetTitle,
  SheetDescription
};
