/**
 * Bildirim görünümü — tür → kategori ve güvenli iç bağlantı. Bağlantı yalnız
 * bildirimin `data` alanındaki kimliklerden, sabit iç yol şablonlarıyla
 * üretilir; veri içinde URL kabul edilmez (açık yönlendirme yok).
 */
export type NotificationCategory = 'ticket' | 'event' | 'security' | 'system';

export const NOTIFICATION_CATEGORY_LABEL: Record<NotificationCategory, string> = {
  ticket: 'Bilet',
  event: 'Etkinlik',
  security: 'Güvenlik',
  system: 'Sistem'
};

export function notificationCategory(type: string): NotificationCategory {
  if (type.startsWith('ticket_')) return 'ticket';
  if (type === 'event_reminder' || type === 'gate_open' || type.startsWith('event_')) return 'event';
  if (type.startsWith('security_') || type.startsWith('auth_')) return 'security';
  return 'system';
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function notificationHref(type: string, data: unknown): string | null {
  const d = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  const id = (k: string) => (typeof d[k] === 'string' && UUID.test(d[k] as string) ? (d[k] as string) : null);
  const ticketId = id('ticketId');
  if (ticketId) return `/biletlerim/${ticketId}`;
  if (type === 'ticket_purchase' && id('orderId')) return '/siparislerim';
  if (notificationCategory(type) === 'event') return '/biletlerim';
  return null;
}
