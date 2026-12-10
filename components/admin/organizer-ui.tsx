import type { StatusTone } from '@/components/admin/control-center/ui';

export const ORGANIZER_STATUS: Record<string, { label: string; tone: StatusTone }> = {
  approved: { label: 'Onaylı', tone: 'ok' },
  pending: { label: 'Beklemede', tone: 'warn' },
  suspended: { label: 'Askıya alındı', tone: 'error' }
};

export function OrganizerLogo({ src, name, size = 'md' }: { src: string | null; name: string; size?: 'md' | 'lg' | 'xl' }) {
  const cls = size === 'xl' ? 'size-16 text-xl' : size === 'lg' ? 'size-12 text-base' : 'size-10 text-sm';
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element -- yönetim ekranı; dış logo adresleri optimize edilmez
    <img src={src} alt="" loading="lazy" className={`${cls} shrink-0 rounded-lg border border-border bg-muted object-cover`} />
  ) : (
    <span aria-hidden className={`${cls} flex shrink-0 items-center justify-center rounded-lg bg-[var(--bf-muted-surface)] font-bold text-muted-foreground`}>
      {name.slice(0, 1).toLocaleUpperCase('tr-TR')}
    </span>
  );
}
