'use client';

import { SafeImage } from '@/components/shared/safe-image';
import { cn } from '@/lib/utils';

function isUsableImageUrl(src: string | null | undefined): src is string {
  if (!src) return false;
  const v = src.trim();
  return v.startsWith('https://') || v.startsWith('http://') || v.startsWith('/');
}

/**
 * Kapak yoksa marka zemini. Logo varsa logodan türetilen bulanık zemin,
 * yoksa BiletFeed varsayılan kapağı (neon vurgu + nötr yüzey). Dekoratif.
 */
function BrandCoverFallback({ logo }: { logo?: string | null }) {
  return (
    <div
      className="relative size-full overflow-hidden bg-[var(--bf-muted-surface)]"
      aria-hidden
      data-testid="organizer-cover-fallback"
    >
      {isUsableImageUrl(logo) ? (
        <SafeImage
          src={logo}
          alt=""
          fill
          sizes="100vw"
          className="scale-150 object-cover opacity-40 blur-3xl saturate-150"
          fallback={null}
        />
      ) : null}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_15%_20%,var(--bf-neon-glow),transparent_55%),radial-gradient(ellipse_at_85%_90%,var(--bf-neon-transparent),transparent_60%)]" />
      <div
        className="absolute inset-0 opacity-[0.07] [background-image:linear-gradient(currentColor_1px,transparent_1px),linear-gradient(90deg,currentColor_1px,transparent_1px)] [background-size:32px_32px] text-foreground"
      />
    </div>
  );
}

/** Organizatör kapak görseli — öncelik: kendi kapağı → logo zemini → BiletFeed varsayılanı */
export function OrganizerCover({
  coverImage,
  logo,
  className
}: {
  coverImage?: string | null;
  logo?: string | null;
  className?: string;
}) {
  return (
    <div className={cn('relative overflow-hidden bg-[var(--bf-muted-surface)]', className)}>
      {isUsableImageUrl(coverImage) ? (
        <SafeImage
          src={coverImage}
          alt=""
          fill
          className="object-cover"
          priority
          sizes="100vw"
          fallback={<BrandCoverFallback logo={logo} />}
        />
      ) : (
        <BrandCoverFallback logo={logo} />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-background via-background/30 to-transparent" />
    </div>
  );
}
