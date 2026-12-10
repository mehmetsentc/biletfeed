import { requireOrganizer } from '@/lib/auth/guards';
import { getOrganizerForSession } from '@/lib/auth/organizer-api';
import { getOrganizerCheckInStats } from '@/lib/services/ticket-admin';
import {
  buildOrganizerTicketsHref,
  getOrganizerTicketEvents,
  getOrganizerTicketTypeFilters,
  resolveOrganizerTicketsFilter
} from '@/lib/services/organizer-ticket-filters';
import {
  getOrganizerAttendeesPage,
  parseAttendeeQuery
} from '@/lib/services/organizer-attendees';
import { AttendeeList } from '@/components/organizator-panel/attendee-list';
import { headers } from 'next/headers';
import { isPanelHostHeader } from '@/lib/auth/panel-paths';
import type { SalesCategoryFilter } from '@/lib/services/ticket-type-category';
import { CheckInStatsPanel } from '@/components/organizator-panel/check-in-stats';
import { OrganizerTicketEventFilter } from '@/components/organizator-panel/organizer-ticket-event-filter';
import { OrganizerTicketTypeFilters } from '@/components/organizator-panel/organizer-ticket-type-filters';
import { OrganizerCsvDownloadButton } from '@/components/organizator-panel/organizer-csv-download-button';
import { Button } from '@/components/ui/button';
import { getGirisUrl } from '@/lib/config/domain';
import { redirectToPanel } from '@/lib/auth/panel-paths-server';
import { EventWorkspaceNav } from '@/components/organizator-panel/event-workspace-nav';

interface PageProps {
  searchParams: Promise<{
    event?: string;
    type?: string;
    category?: string;
    durum?: string;
    sirala?: string;
    q?: string;
    sayfa?: string;
  }>;
}

function parseSalesCategory(raw?: string): SalesCategoryFilter | null {
  if (raw === 'ticket' || raw === 'loca') return raw;
  return null;
}

export default async function OrganizatorTicketsPage({ searchParams }: PageProps) {
  const session = await requireOrganizer();
  const organizer = await getOrganizerForSession(session.uid, session.email);
  if (!organizer) return redirectToPanel('/kurulum');

  const params = await searchParams;
  const eventId = params.event?.trim() || undefined;
  const salesCategory = parseSalesCategory(params.category);
  const rawTypeKey = salesCategory ? undefined : params.type ?? params.category;

  const events = await getOrganizerTicketEvents(organizer.id);
  const activeEvent = eventId
    ? events.find((event) => event.id === eventId)
    : undefined;

  if (eventId && !activeEvent) {
    return redirectToPanel('/biletler');
  }

  const filterOptions = await getOrganizerTicketTypeFilters(organizer.id, eventId);
  const { filter, active } = resolveOrganizerTicketsFilter(rawTypeKey, filterOptions);

  const attendeeQuery = parseAttendeeQuery(params);
  const [attendees, checkInStats, host] = await Promise.all([
    getOrganizerAttendeesPage({
      organizerId: organizer.id,
      eventId,
      filter: salesCategory ?? filter,
      query: attendeeQuery
    }),
    getOrganizerCheckInStats(organizer.id, eventId),
    headers().then((h) => h.get('host'))
  ]);
  const basePath = isPanelHostHeader(host) ? '/biletler' : '/organizator-panel/biletler';

  const salesCategoryLabel =
    salesCategory === 'loca' ? 'Loca' : salesCategory === 'ticket' ? 'Bilet' : null;

  const pageTitle = activeEvent
    ? salesCategoryLabel
      ? `${activeEvent.title} · ${salesCategoryLabel}`
      : active.kind === 'all'
        ? activeEvent.title
        : active.kind === 'invitation'
          ? `${activeEvent.title} · Davetiyeler`
          : `${activeEvent.title} · ${active.label}`
    : salesCategoryLabel
      ? `${salesCategoryLabel} Kategorisi`
      : active.kind === 'all'
        ? 'Tüm Biletler'
        : active.kind === 'invitation'
          ? 'Davetiyeler'
          : active.label;

  const csvHref = eventId
    ? `/api/organizer/tickets/export?eventId=${encodeURIComponent(eventId)}`
    : '/api/organizer/tickets/export';
  const csvFilename = activeEvent
    ? `${activeEvent.title.replace(/[^\w\-ğüşıöçĞÜŞİÖÇ]+/gi, '-').slice(0, 40)}-biletler.csv`
    : `biletler-${Date.now()}.csv`;

  return (
    <div className="space-y-6">
      {activeEvent ? (
        <EventWorkspaceNav eventId={activeEvent.id} eventTitle={activeEvent.title} active="tickets" />
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{pageTitle}</h1>
          <p className="text-sm text-muted-foreground">
            {attendees.total.toLocaleString('tr-TR')} kayıt · {checkInStats.checkedIn} giriş yapıldı
            {activeEvent && active.kind !== 'all' ? ` · ${active.label} kategorisi` : ''}
            {!activeEvent && events.length > 0
              ? ` · ${events.length} etkinlik`
              : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href={getGirisUrl('/tarayici')}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Button>QR Tarayıcı</Button>
          </a>
          <OrganizerCsvDownloadButton
            href={csvHref}
            fallbackFilename={csvFilename}
            label="CSV İndir"
            variant="outline"
            size="default"
            className="justify-center"
          />
        </div>
      </div>

      {events.length > 0 && (
        <OrganizerTicketEventFilter events={events} activeEventId={eventId} />
      )}

      <OrganizerTicketTypeFilters
        options={filterOptions}
        activeKey={active.key}
        eventId={eventId}
      />

      <CheckInStatsPanel stats={checkInStats} />

      <AttendeeList
        basePath={basePath}
        baseParams={{
          event: eventId,
          type: params.type,
          category: params.category
        }}
        query={attendeeQuery}
        rows={attendees.rows}
        total={attendees.total}
        page={attendees.page}
        pageCount={attendees.pageCount}
        pageSize={attendees.pageSize}
        showEvent={!activeEvent}
        emptyMessage={
          !eventId && events.length > 0
            ? 'Bu filtrede kayıt yok. Belirli kategoriler için bir etkinlik seçin.'
            : filterOptions.length <= 1
              ? 'Henüz bilet veya davetiye kaydı yok.'
              : `${active.label} kategorisinde kayıt bulunamadı.`
        }
      />
    </div>
  );
}
