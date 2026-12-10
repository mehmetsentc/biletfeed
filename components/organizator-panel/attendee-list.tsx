import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { AttendeeSearchForm } from '@/components/organizator-panel/attendee-search-form';
import { OrganizerTicketActions } from '@/components/organizator-panel/organizer-ticket-actions';
import { formatDateTimeTr } from '@/lib/export/csv';
import { extractSeatUnitId } from '@/lib/tickets/seat-label';
import {
  ATTENDEE_SORTS,
  ATTENDEE_SORT_LABELS,
  ATTENDEE_STATUS_FILTERS,
  ATTENDEE_STATUS_LABELS,
  type AttendeeQuery,
  type AttendeeRow
} from '@/lib/services/organizer-attendees';
import { cn } from '@/lib/utils';

const STATUS_BADGE: Record<
  AttendeeRow['status'],
  { label: string; variant: 'info' | 'success' | 'destructive' | 'warning' }
> = {
  VALID: { label: 'Geçerli', variant: 'info' },
  USED: { label: 'Kullanıldı', variant: 'success' },
  CANCELLED: { label: 'İptal', variant: 'destructive' },
  REFUNDED: { label: 'İade', variant: 'warning' }
};

function ticketTypeLabel(name: string): string {
  const sep = ' — ';
  const idx = name.indexOf(sep);
  return idx >= 0 ? name.slice(0, idx).trim() : name.trim();
}

type BaseParams = Record<string, string | undefined>;

function hrefWith(basePath: string, base: BaseParams, patch: BaseParams): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...base, ...patch })) {
    if (v) params.set(k, v);
  }
  const qs = params.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

function CheckInCell({ row }: { row: AttendeeRow }) {
  if (row.checkedInAt) {
    return (
      <span className="whitespace-nowrap text-foreground">
        {formatDateTimeTr(row.checkedInAt)}
        {row.entryCount > 1 ? (
          <span className="ml-1 text-xs text-muted-foreground">({row.entryCount} giriş)</span>
        ) : null}
      </span>
    );
  }
  return <span className="text-muted-foreground">Giriş yok</span>;
}

export function AttendeeList({
  basePath,
  baseParams,
  query,
  rows,
  total,
  page,
  pageCount,
  pageSize,
  showEvent,
  emptyMessage
}: {
  basePath: string;
  /** event / type / category — filtre değişse de korunur */
  baseParams: BaseParams;
  query: AttendeeQuery;
  rows: AttendeeRow[];
  total: number;
  page: number;
  pageCount: number;
  pageSize: number;
  showEvent: boolean;
  emptyMessage: string;
}) {
  const current: BaseParams = {
    ...baseParams,
    durum: query.status === 'all' ? undefined : query.status,
    sirala: query.sort === 'created_desc' ? undefined : query.sort,
    q: query.q || undefined
  };
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);

  return (
    <section aria-labelledby="attendees-title" className="space-y-4">
      <h2 id="attendees-title" className="sr-only">
        Katılımcılar
      </h2>

      <AttendeeSearchForm
        key={`${query.q}|${query.status}|${query.sort}`}
        basePath={basePath}
        baseParams={baseParams}
        q={query.q}
        status={query.status}
        sort={query.sort}
        statusOptions={ATTENDEE_STATUS_FILTERS.map((s) => ({
          value: s,
          label: ATTENDEE_STATUS_LABELS[s]
        }))}
        sortOptions={ATTENDEE_SORTS.map((s) => ({ value: s, label: ATTENDEE_SORT_LABELS[s] }))}
      />

      <nav aria-label="Durum filtresi" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {ATTENDEE_STATUS_FILTERS.map((s) => {
          const active = query.status === s;
          return (
            <Link
              key={s}
              href={hrefWith(basePath, current, {
                durum: s === 'all' ? undefined : s,
                sayfa: undefined
              })}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-11 shrink-0 items-center rounded-full border px-4 text-sm transition-colors',
                active
                  ? 'border-transparent bg-[var(--bf-neon)] font-semibold text-[var(--bf-neon-on)]'
                  : 'bg-card text-muted-foreground hover:text-foreground'
              )}
            >
              {ATTENDEE_STATUS_LABELS[s]}
            </Link>
          );
        })}
      </nav>

      <p className="text-sm text-muted-foreground" role="status">
        {total === 0 ? 'Kayıt yok' : `${from}–${to} / ${total.toLocaleString('tr-TR')} kayıt`}
        {query.q ? ` · “${query.q}” araması` : ''}
      </p>

      {rows.length === 0 ? (
        <div className="rounded-lg border bg-card p-8 text-center text-sm text-muted-foreground">
          {query.q || query.status !== 'all'
            ? 'Bu filtreye uyan katılımcı bulunamadı.'
            : emptyMessage}
        </div>
      ) : (
        <>
          {/* Masaüstü tablo */}
          <div className="hidden overflow-x-auto rounded-lg border bg-card shadow-sm md:block">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted text-left">
                <tr>
                  <th scope="col" className="p-3 font-medium">
                    Katılımcı
                  </th>
                  {showEvent && (
                    <th scope="col" className="p-3 font-medium">
                      Etkinlik
                    </th>
                  )}
                  <th scope="col" className="p-3 font-medium">
                    Bilet türü
                  </th>
                  <th scope="col" className="p-3 font-medium">
                    Sipariş
                  </th>
                  <th scope="col" className="p-3 font-medium">
                    Durum
                  </th>
                  <th scope="col" className="p-3 font-medium">
                    Giriş
                  </th>
                  <th scope="col" className="p-3 font-medium">
                    Satın alma
                  </th>
                  <th scope="col" className="p-3 text-right font-medium">
                    İşlemler
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const badge = STATUS_BADGE[row.status];
                  const seat = extractSeatUnitId({
                    seatUnitId: row.seatUnitId,
                    attendeeName: row.attendeeNameRaw
                  });
                  return (
                    <tr key={row.id} className="border-b last:border-0">
                      <td className="p-3">
                        <div className="font-medium text-foreground">{row.name}</div>
                        <div className="font-mono text-xs text-muted-foreground">
                          {row.ticketCode}
                          {seat ? ` · ${seat}` : ''}
                        </div>
                      </td>
                      {showEvent && (
                        <td className="max-w-[14rem] truncate p-3" title={row.event.title}>
                          {row.event.title}
                        </td>
                      )}
                      <td className="p-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span>{ticketTypeLabel(row.ticketTypeName)}</span>
                          {row.isInvitation && (
                            <Badge variant="secondary" className="text-[10px]">
                              Davetiye
                            </Badge>
                          )}
                        </div>
                      </td>
                      <td className="p-3 font-mono text-xs">{row.orderRef}</td>
                      <td className="p-3">
                        <Badge variant={badge.variant}>{badge.label}</Badge>
                      </td>
                      <td className="p-3">
                        <CheckInCell row={row} />
                      </td>
                      <td className="whitespace-nowrap p-3 text-muted-foreground">
                        {formatDateTimeTr(row.purchasedAt)}
                      </td>
                      <td className="p-3 text-right">
                        <OrganizerTicketActions
                          ticketId={row.id}
                          ticketCode={row.ticketCode}
                          status={row.status}
                          canResend={
                            !row.isPrint && (row.status === 'VALID' || row.status === 'USED')
                          }
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobil kartlar */}
          <ul className="space-y-3 md:hidden">
            {rows.map((row) => {
              const badge = STATUS_BADGE[row.status];
              return (
                <li key={row.id} className="rounded-lg border bg-card p-4 shadow-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-foreground">{row.name}</p>
                      <p className="truncate font-mono text-xs text-muted-foreground">
                        {row.ticketCode}
                      </p>
                    </div>
                    <Badge variant={badge.variant} className="shrink-0">
                      {badge.label}
                    </Badge>
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                    <div className="min-w-0">
                      <dt className="text-muted-foreground">Bilet türü</dt>
                      <dd className="truncate">
                        {ticketTypeLabel(row.ticketTypeName)}
                        {row.isInvitation ? ' · Davetiye' : ''}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Sipariş</dt>
                      <dd className="font-mono">{row.orderRef}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Giriş</dt>
                      <dd>
                        <CheckInCell row={row} />
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Satın alma</dt>
                      <dd>{formatDateTimeTr(row.purchasedAt)}</dd>
                    </div>
                    {showEvent && (
                      <div className="col-span-2 min-w-0">
                        <dt className="text-muted-foreground">Etkinlik</dt>
                        <dd className="truncate">{row.event.title}</dd>
                      </div>
                    )}
                  </dl>
                  <div className="mt-3 flex justify-end">
                    <OrganizerTicketActions
                      ticketId={row.id}
                      ticketCode={row.ticketCode}
                      status={row.status}
                      canResend={!row.isPrint && (row.status === 'VALID' || row.status === 'USED')}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {pageCount > 1 && (
        <nav aria-label="Sayfalama" className="flex items-center justify-between gap-3">
          {page > 1 ? (
            <Link
              href={hrefWith(basePath, current, { sayfa: String(page - 1) })}
              className="inline-flex min-h-11 items-center gap-1 rounded-md border bg-card px-4 text-sm hover:bg-muted"
              rel="prev"
            >
              <ChevronLeft className="size-4" aria-hidden /> Önceki
            </Link>
          ) : (
            <span />
          )}
          <span className="text-sm text-muted-foreground">
            Sayfa {page} / {pageCount}
          </span>
          {page < pageCount ? (
            <Link
              href={hrefWith(basePath, current, { sayfa: String(page + 1) })}
              className="inline-flex min-h-11 items-center gap-1 rounded-md border bg-card px-4 text-sm hover:bg-muted"
              rel="next"
            >
              Sonraki <ChevronRight className="size-4" aria-hidden />
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </section>
  );
}
