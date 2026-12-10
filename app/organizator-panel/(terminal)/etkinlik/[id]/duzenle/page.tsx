import { notFound } from 'next/navigation';
import { requireOrganizer } from '@/lib/auth/guards';
import { getOrganizerForSession } from '@/lib/auth/organizer-api';
import { mapEventToWizardInitialData } from '@/lib/organizator/event-wizard-data';
import { getEventRuleSet } from '@/lib/services/event-rules-query';
import { getOrganizerEventSeriesForWizard } from '@/lib/services/event-series';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { CreateOrganizerEventWizard } from '@/components/organizator-panel/create-event-wizard';
import { redirectToPanel } from '@/lib/auth/panel-paths-server';
import { EventWorkspaceNav } from '@/components/organizator-panel/event-workspace-nav';

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function OrganizatorEditEventPage({ params }: PageProps) {
  const session = await requireOrganizer();
  const organizer = await getOrganizerForSession(session.uid, session.email);
  if (!organizer) return redirectToPanel('/kurulum');

  const { id } = await params;
  await ensureDbConnection();

  const event = await prisma.event.findFirst({
    where: { id, organizerId: organizer.id, deletedAt: null },
    include: {
      city: true,
      venue: true,
      category: true,
      ticketTypes: {
        where: { deletedAt: null },
        orderBy: { price: 'asc' }
      },
      artists: {
        include: {
          artist: { select: { id: true, name: true, type: true, image: true } }
        },
        orderBy: { sortOrder: 'asc' }
      }
    }
  });

  if (!event || !event.category || !event.city) notFound();

  let wasPreviouslyApproved = Boolean(
    (event as { approvedAt?: Date | null }).approvedAt
  );
  if (!wasPreviouslyApproved) {
    try {
      const rows = await prisma.$queryRaw<Array<{ approved_at: Date | null }>>`
        SELECT approved_at FROM events WHERE id = ${event.id}::uuid LIMIT 1
      `;
      wasPreviouslyApproved = Boolean(rows[0]?.approved_at);
    } catch {
      /* kolon henüz yoksa false */
    }
  }

  let ruleSetData: Awaited<ReturnType<typeof getEventRuleSet>> = {
    ruleSet: null,
    announcements: []
  };
  try {
    ruleSetData = await getEventRuleSet(event.id);
  } catch (err) {
    if (process.env.NODE_ENV !== 'production') {
      console.error('[organizer/edit-event] getEventRuleSet failed', err);
    }
  }

  const seriesSessions = await getOrganizerEventSeriesForWizard(
    organizer.id,
    event.id,
    event.seo
  );

  return (
    <div className="space-y-6">
      <EventWorkspaceNav eventId={event.id} eventTitle={event.title} active="edit" />
      <CreateOrganizerEventWizard
        mode="edit"
        eventId={event.id}
        initialData={mapEventToWizardInitialData(event, ruleSetData, seriesSessions)}
        initialStatus={event.status}
        wasPreviouslyApproved={wasPreviouslyApproved}
      />
    </div>
  );
}
