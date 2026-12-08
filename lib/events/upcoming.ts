/** Kamuya açık listelerde yalnızca başlangıç saati gelmemiş etkinlikler. */
export function isUpcomingEvent(
  event: { startDate: string | Date },
  now = new Date()
): boolean {
  const start =
    event.startDate instanceof Date
      ? event.startDate
      : new Date(event.startDate);
  return !Number.isNaN(start.getTime()) && start.getTime() >= now.getTime();
}

export function upcomingStartFilter(now = new Date()) {
  return { startDate: { gte: now } };
}

/**
 * Kamu listesinde gösterilir mi (GÖREV 06.3): dahili etkinlik başlamadıysa;
 * dış (açık veri/ortak) etkinlik bitmediyse — devam eden sergi/festival dahil.
 * Bitişi yok/başlangıçtan önceyse başlangıç esas alınır.
 */
export function isPubliclyListable(
  event: { startDate: string | Date; endDate?: string | Date | null; listingType?: string },
  now = new Date()
): boolean {
  if (event.listingType !== 'external') return isUpcomingEvent(event, now);
  const start = new Date(event.startDate);
  const end = event.endDate ? new Date(event.endDate) : start;
  if (Number.isNaN(start.getTime())) return false;
  const realEnd = !Number.isNaN(end.getTime()) && end.getTime() >= start.getTime() ? end : start;
  return realEnd.getTime() >= now.getTime();
}
