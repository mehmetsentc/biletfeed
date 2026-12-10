'use client';

import Image, { type ImageProps } from 'next/image';
import { useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * next/image + yükleme hatası yedeği. Görsel 404/bozuksa kırık görsel simgesi
 * yerine marka zemini ve logo işareti gösterilir (kart düzeni korunur).
 */
export function CoverImage({
  className,
  alt,
  fallbackClassName = 'absolute inset-0',
  ...props
}: ImageProps & { fallbackClassName?: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span
        role="img"
        aria-label={alt || undefined}
        aria-hidden={alt ? undefined : true}
        className={cn(
          fallbackClassName,
          'flex items-center justify-center bg-[radial-gradient(circle_at_30%_20%,var(--bf-neon-transparent),transparent_60%)]'
        )}
        data-cover-fallback=""
      >
        <span className="text-sm font-extrabold tracking-tight text-white/35">
          bilet<span className="text-[var(--bf-neon)]/60">feed</span>
        </span>
      </span>
    );
  }
  return <Image {...props} alt={alt} className={cn(className)} onError={() => setFailed(true)} />;
}
