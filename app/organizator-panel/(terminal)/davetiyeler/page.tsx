import { requireOrganizer } from '@/lib/auth/guards';
import { getOrganizerForSession } from '@/lib/auth/organizer-api';
import { InvitationsPanel } from '@/components/organizator-panel/invitations-panel';
import { redirectToPanel } from '@/lib/auth/panel-paths-server';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { EventWorkspaceNav } from '@/components/organizator-panel/event-workspace-nav';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface PageProps {
  searchParams: Promise<{ eventId?: string }>;
}

export default async function OrganizatorInvitationsPage({ searchParams }: PageProps) {
  const session = await requireOrganizer();
  const organizer = await getOrganizerForSession(session.uid, session.email);
  if (!organizer) return redirectToPanel('/kurulum');

  const { eventId } = await searchParams;
  // Çalışma alanı başlığı yalnız organizatörün kendi etkinliği için (sunucu doğrulaması)
  let workspaceEvent: { id: string; title: string } | null = null;
  if (eventId && UUID_RE.test(eventId)) {
    await ensureDbConnection();
    workspaceEvent = await prisma.event.findFirst({
      where: { id: eventId, organizerId: organizer.id, deletedAt: null },
      select: { id: true, title: true }
    });
  }

  return (
    <div className="space-y-6">
      {workspaceEvent ? (
        <EventWorkspaceNav eventId={workspaceEvent.id} eventTitle={workspaceEvent.title} active="invitations" />
      ) : null}
      <div>
        <h1 className="text-2xl font-bold text-foreground">Davetiye Yönetimi</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Tekli veya toplu davetiye gönderin. Toplu gönderimde firma/kişi adı ve adet ile
          çoklu bilet oluşturabilirsiniz. PDF otomatik oluşturulur; e-posta veya ZIP ile paylaşın.
        </p>
      </div>
      <InvitationsPanel initialEventId={eventId} />
    </div>
  );
}
