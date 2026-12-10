import { CalendarCheck } from 'lucide-react';
import { formatEventDate, formatEventTimeRange } from '@/lib/data/mock-events';
import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { listPendingInternalEvents } from '@/lib/services/event-approvals';
import { EventApprovalActions } from '@/components/admin/event-approval-actions';
import { EventCoverFrame } from '@/components/events/event-cover-media';
import { siteHref } from '@/lib/config/domain';
import { AdminPageHeader, StatusPill } from '@/components/admin/control-center/ui';
import { AdminCard, AdminCardList, AdminTable, AdminTd, AdminTr } from '@/components/admin/control-center/data-table';
import { EmptyState } from '@/components/ui/empty-state';

/**
 * Onay bekleyen dahili etkinlikler. Toplu onay yok: her etkinlik tek tek
 * incelenir; onay/ret uçları events.approve ister.
 */
export default async function AdminEventApprovalPage() {
  await enforceAdminPageAccess('/admin/etkinlik-onay');
  const events = await listPendingInternalEvents();

  const cover = (src: string | null, size: string) =>
    src ? (
      <EventCoverFrame src={src} alt="" className={`${size} shrink-0 rounded-lg bg-muted`} sizes="64px" unoptimized />
    ) : (
      <div className={`${size} shrink-0 rounded-lg bg-[var(--bf-muted-surface)]`} />
    );
  const preview = (slug: string) => (
    <a href={siteHref(`/etkinlik/${slug}`)} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-[var(--bf-text-link)] hover:underline">
      Önizleme
    </a>
  );

  return (
    <div>
      <AdminPageHeader
        eyebrow="Etkinlik Yönetimi"
        title="Onay Bekleyenler"
        description={`${events.length} etkinlik organizatörlerden onay bekliyor. Her etkinlik tek tek incelenir; toplu onay yoktur.`}
      />
      <section className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-card shadow-[var(--shadow-sm)]">
        {events.length === 0 ? (
          <div className="p-6">
            <EmptyState size="compact" icon={CalendarCheck} title="Onay bekleyen etkinlik yok" description="Organizatörler etkinliği onaya gönderdiğinde burada görünür." />
          </div>
        ) : (
          <>
            <AdminTable
              caption="Onay bekleyen etkinlikler"
              columns={[{ label: 'Etkinlik' }, { label: 'Organizatör' }, { label: 'Tarih' }, { label: 'Şehir' }, { label: 'Durum' }, { srLabel: 'İşlemler' }]}
            >
              {events.map((event) => (
                <AdminTr key={event.id}>
                  <AdminTd>
                    <div className="flex items-center gap-3">
                      {cover(event.coverImage, 'size-12')}
                      <div className="min-w-0">
                        <p className="line-clamp-2 font-semibold">{event.title}</p>
                        {preview(event.slug)}
                      </div>
                    </div>
                  </AdminTd>
                  <AdminTd muted>{event.organizer}</AdminTd>
                  <AdminTd nowrap muted>
                    {formatEventDate(event.startDate)}
                    <br />
                    {formatEventTimeRange(event)}
                  </AdminTd>
                  <AdminTd muted>{event.city}</AdminTd>
                  <AdminTd><StatusPill tone="warn">Onay bekliyor</StatusPill></AdminTd>
                  <AdminTd>
                    <div className="flex justify-end">
                      <EventApprovalActions eventId={event.id} eventTitle={event.title} />
                    </div>
                  </AdminTd>
                </AdminTr>
              ))}
            </AdminTable>
            <AdminCardList>
              {events.map((event) => (
                <AdminCard
                  key={event.id}
                  media={cover(event.coverImage, 'size-16')}
                  title={event.title}
                  meta={
                    <>
                      <p>{event.organizer} · {event.city}</p>
                      <p>{formatEventDate(event.startDate)} · {formatEventTimeRange(event)}</p>
                      {preview(event.slug)}
                    </>
                  }
                  badges={<StatusPill tone="warn">Onay bekliyor</StatusPill>}
                  actions={<EventApprovalActions eventId={event.id} eventTitle={event.title} />}
                />
              ))}
            </AdminCardList>
          </>
        )}
      </section>
    </div>
  );
}
