import type { EventStatus } from '@prisma/client';

/**
 * Organizer Studio genel bakış özeti — tek etkinlik sorgusundan türetilir
 * (her KPI kartı için ayrı sorgu yok). Finansal değer hesaplamaz.
 */
export type DashboardEventInput = {
  id: string;
  title: string;
  status: EventStatus;
  startDate: Date;
  endDate: Date;
  ticketSold: number;
  ticketCapacity: number;
  venueName?: string | null;
  cityName?: string | null;
  coverImage?: string | null;
};

export type AttentionItem = {
  id: string;
  tone: 'warning' | 'info';
  title: string;
  description: string;
  eventId?: string;
};

export type DashboardSummary = {
  activeEvents: number;
  upcomingEvents: number;
  pendingEvents: number;
  draftEvents: number;
  /** Yayındaki, bitmemiş etkinliklerde satılan / kapasite; kapasite yoksa null */
  capacityFill: { sold: number; capacity: number; pct: number } | null;
  nextEvents: DashboardEventInput[];
  attention: AttentionItem[];
};

export function buildDashboardSummary(
  events: DashboardEventInput[],
  now: Date = new Date(),
  nextLimit = 5
): DashboardSummary {
  const t = now.getTime();
  const live = events.filter((e) => e.status === 'published' && e.endDate.getTime() >= t);
  const upcoming = live
    .filter((e) => e.startDate.getTime() >= t)
    .sort((a, b) => a.startDate.getTime() - b.startDate.getTime());
  const pending = events.filter((e) => e.status === 'pending');
  const drafts = events.filter((e) => e.status === 'draft');

  const sold = live.reduce((s, e) => s + e.ticketSold, 0);
  const capacity = live.reduce((s, e) => s + e.ticketCapacity, 0);

  const attention: AttentionItem[] = [];
  for (const e of live) {
    if (e.ticketCapacity === 0) {
      attention.push({
        id: `no-tickets-${e.id}`,
        tone: 'warning',
        title: e.title,
        description: 'Yayında ama tanımlı bilet türü/kapasite yok — satış yapılamaz.',
        eventId: e.id
      });
    }
  }
  if (pending.length > 0) {
    attention.push({
      id: 'pending',
      tone: 'info',
      title: `${pending.length} etkinlik onay bekliyor`,
      description: 'Biletfeed ekibi incelemesi tamamlanınca yayına alınır.'
    });
  }
  if (drafts.length > 0) {
    attention.push({
      id: 'drafts',
      tone: 'info',
      title: `${drafts.length} taslak etkinlik`,
      description: 'Bilgileri tamamlayıp onaya gönderebilirsiniz.'
    });
  }

  return {
    activeEvents: live.length,
    upcomingEvents: upcoming.length,
    pendingEvents: pending.length,
    draftEvents: drafts.length,
    capacityFill:
      capacity > 0 ? { sold, capacity, pct: Math.min(100, Math.round((sold / capacity) * 100)) } : null,
    nextEvents: upcoming.slice(0, nextLimit),
    attention
  };
}
