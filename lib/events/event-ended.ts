/** Etkinlik bitti mi? (bitiş yoksa başlangıç zamanı esas alınır) */
export function isEventEnded(
  event: { startDate: string | Date; endDate?: string | Date | null },
  now = Date.now()
): boolean {
  const end = new Date(event.endDate ?? event.startDate).getTime();
  return Number.isFinite(end) && end < now;
}
