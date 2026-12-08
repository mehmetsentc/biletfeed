import { formatEventDate, formatEventTimeRange } from '@/lib/data/mock-events';
import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { listPendingInternalEvents } from '@/lib/services/event-approvals';
import { listPendingEventRevisions } from '@/lib/services/event-revisions';
import { SIGNIFICANT_FIELD_LABELS } from '@/lib/events/edit-moderation';
import { EventRevisionActions } from '@/components/admin/event-revision-actions';
import { EventApprovalActions } from '@/components/admin/event-approval-actions';
import { EventCoverFrame } from '@/components/events/event-cover-media';
import { Badge } from '@/components/ui/badge';

export default async function AdminEventApprovalPage() {
  await enforceAdminPageAccess('/admin/etkinlik-onay');
  const [events, revisions] = await Promise.all([listPendingInternalEvents(), listPendingEventRevisions()]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Etkinlik Onay</h1>
        <p className="text-sm text-muted-foreground">
          Organizatörlerin onaya gönderdiği dahili etkinlikleri inceleyin.
        </p>
      </div>

      <div className="overflow-hidden rounded-lg border">
        <table className="w-full text-sm">
          <thead className="border-b bg-muted/50 text-left">
            <tr>
              <th className="p-3 font-medium">Etkinlik</th>
              <th className="p-3 font-medium">Organizatör</th>
              <th className="p-3 font-medium">Tarih</th>
              <th className="p-3 font-medium">Şehir</th>
              <th className="p-3 font-medium">Durum</th>
              <th className="p-3 font-medium">İşlem</th>
            </tr>
          </thead>
          <tbody>
            {events.map((event) => (
              <tr key={event.id} className="border-b last:border-0 hover:bg-muted/20">
                <td className="p-3">
                  <div className="flex items-center gap-3">
                    {event.coverImage ? (
                      <EventCoverFrame
                        src={event.coverImage}
                        alt=""
                        className="size-12 shrink-0 rounded bg-muted"
                        sizes="48px"
                        unoptimized
                      />
                    ) : (
                      <div className="size-12 shrink-0 rounded bg-muted" />
                    )}
                    <div>
                      <p className="font-medium line-clamp-2">{event.title}</p>
                      <a
                        href={`/etkinlik/${event.slug}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-primary hover:underline"
                      >
                        Önizleme
                      </a>
                    </div>
                  </div>
                </td>
                <td className="p-3 text-muted-foreground">{event.organizer}</td>
                <td className="p-3 whitespace-nowrap text-muted-foreground">
                  {formatEventDate(event.startDate)}
                  <br />
                  {formatEventTimeRange(event)}
                </td>
                <td className="p-3">{event.city}</td>
                <td className="p-3">
                  <Badge className="bg-amber-50 text-amber-800">Onay Bekliyor</Badge>
                </td>
                <td className="p-3">
                  <EventApprovalActions eventId={event.id} eventTitle={event.title} />
                </td>
              </tr>
            ))}
            {events.length === 0 && (
              <tr>
                <td colSpan={6} className="p-8 text-center text-muted-foreground">
                  Onay bekleyen etkinlik yok.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="space-y-2" data-testid="pending-revisions">
        <h2 className="text-lg font-semibold">Yayındaki etkinliklerde bekleyen değişiklikler</h2>
        <p className="text-sm text-muted-foreground">
          Onaylı etkinliklerde önemli alan değişiklikleri burada bekler; onaylanana kadar yayındaki sürüm gösterilir.
        </p>
        <div className="overflow-hidden rounded-lg border">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/50 text-left">
              <tr>
                <th className="p-3 font-medium">Etkinlik</th>
                <th className="p-3 font-medium">Değişen alanlar</th>
                <th className="p-3 font-medium">Önerilen değerler</th>
                <th className="p-3 font-medium">İşlem</th>
              </tr>
            </thead>
            <tbody>
              {revisions.map((r) => (
                <tr key={r.id} className="border-b align-top last:border-0">
                  <td className="p-3">
                    <p className="font-medium">{r.title}</p>
                    <p className="text-xs text-muted-foreground">{r.organizer.name}</p>
                    <a href={`/etkinlik/${r.slug}`} target="_blank" rel="noopener noreferrer" className="text-xs text-primary hover:underline">
                      Yayındaki sürüm
                    </a>
                  </td>
                  <td className="p-3">
                    <div className="flex flex-wrap gap-1">
                      {r.revision.fields.map((f) => (
                        <Badge key={f} className="bg-amber-50 text-amber-800">{SIGNIFICANT_FIELD_LABELS[f]}</Badge>
                      ))}
                      {r.revision.holderImpact && <Badge className="bg-red-50 text-red-800">Bilet sahiplerine duyuru</Badge>}
                    </div>
                  </td>
                  <td className="max-w-md p-3">
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/40 p-2 text-xs">
                      {JSON.stringify(r.revision.patch, null, 2)}
                    </pre>
                  </td>
                  <td className="p-3">
                    <EventRevisionActions eventId={r.id} />
                  </td>
                </tr>
              ))}
              {revisions.length === 0 && (
                <tr>
                  <td colSpan={4} className="p-6 text-center text-muted-foreground">Bekleyen değişiklik yok.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
