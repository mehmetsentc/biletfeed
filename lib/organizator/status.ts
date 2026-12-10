import type { EventStatus } from '@prisma/client';

export function eventStatusLabel(
  status: EventStatus,
  endDate: Date
): string {
  if (status === 'cancelled') return 'İptal';
  if (status === 'draft') return 'Taslak';
  if (status === 'pending') return 'Onay Bekliyor';
  if (endDate < new Date()) return 'Eski Etkinlik';
  if (status === 'published') return 'Yayında';
  if (status === 'completed') return 'Tamamlandı';
  return status;
}

/** Panel durum rozeti tonu — components/ui/badge varyantlarıyla eşleşir (AA kontrastlı). */
export type EventStatusTone = 'success' | 'warning' | 'destructive' | 'soldOut' | 'secondary';

export function eventStatusTone(status: EventStatus, endDate: Date, now: Date = new Date()): EventStatusTone {
  if (status === 'cancelled') return 'destructive';
  if (status === 'draft') return 'secondary';
  if (status === 'pending') return 'warning';
  if (endDate < now || status === 'completed') return 'soldOut';
  if (status === 'published') return 'success';
  return 'secondary';
}
