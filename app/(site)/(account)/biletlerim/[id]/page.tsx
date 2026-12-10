import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ArrowLeft, Calendar, Clock, MapPin, Sun, Ticket, User } from 'lucide-react';
import { TicketActions } from '@/components/tickets/ticket-actions';
import { TicketEntryQr } from '@/components/tickets/ticket-entry-qr';
import { TicketTransferForm } from '@/components/tickets/ticket-transfer-form';
import { PendingTransferCancel } from '@/components/tickets/pending-transfer-cancel';
import { EventCoverFrame } from '@/components/events/event-cover-media';
import { getTicketById } from '@/lib/services/tickets';
import { getTicketTransferView } from '@/lib/account/ticket-transfer-view.server';
import { ticketDisplayStatus } from '@/lib/account/ticket-tabs';
import { formatEventDate, formatEventTime } from '@/lib/data/mock-events';
import { isWalletEnabled } from '@/lib/config/features';
import { verifySessionCookie } from '@/lib/auth/session';
import { createPageMetadata } from '@/lib/seo/metadata';
import { cn } from '@/lib/utils';

export const dynamic = 'force-dynamic';

interface Props {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: Props) {
  const { id } = await params;
  const session = await verifySessionCookie();
  const ticket = session ? await getTicketById(id, session.uid) : undefined;
  return createPageMetadata({
    noIndex: true,
    title: ticket?.eventTitle || 'Bilet',
    path: `/biletlerim/${id}`
  });
}

const TONE = {
  ok: 'bg-[var(--bf-success-soft)] text-[var(--success-text)]',
  neutral: 'bg-[var(--bf-muted-surface)] text-muted-foreground',
  warn: 'bg-[var(--bf-warning-soft)] text-[var(--warning-text)]',
  error: 'bg-[var(--bf-danger-soft)] text-[var(--danger-text)]'
} as const;

export default async function TicketDetailPage({ params }: Props) {
  const session = await verifySessionCookie();
  const { id } = await params;
  if (!session) redirect(`/giris?redirect=${encodeURIComponent(`/biletlerim/${id}`)}`);

  // Sahiplik sunucuda: başka kullanıcının bileti 404 döner (QR hiç üretilmez).
  const [ticket, transfers] = await Promise.all([
    getTicketById(id, session.uid),
    getTicketTransferView(session.uid)
  ]);
  if (!ticket) notFound();

  const status = ticketDisplayStatus(ticket);
  const usable = status.tone === 'ok';
  const pendingTransfer = transfers.pendingOutgoing.find((t) => t.ticketId === ticket.id) ?? null;
  const transferPending = Boolean(pendingTransfer);
  const received = transfers.receivedIds.includes(ticket.id);
  const canTransfer = usable && !ticket.isInvitation && !transferPending;
  const date = formatEventDate(ticket.eventDate);
  const time = formatEventTime(ticket.eventDate);

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Link
        href="/biletlerim"
        className="inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden />
        Biletlerim
      </Link>

      <section
        aria-labelledby="ticket-title"
        className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-card shadow-[var(--shadow-sm)]"
      >
        <div className="flex gap-4 p-4 md:p-5">
          {ticket.eventImage ? (
            <EventCoverFrame src={ticket.eventImage} alt="" sizes="96px" className="size-20 shrink-0 rounded-xl bg-muted md:size-24" unoptimized />
          ) : (
            <div className="size-20 shrink-0 rounded-xl bg-[var(--bf-muted-surface)] md:size-24" aria-hidden />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap gap-1.5">
              <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold', TONE[status.tone])}>
                {status.label}
              </span>
              {ticket.isInvitation && (
                <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold', TONE.neutral)}>Davetiye</span>
              )}
              {received && (
                <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold', TONE.neutral)}>Devralındı</span>
              )}
              {transferPending && (
                <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold', TONE.warn)}>Aktarım bekliyor</span>
              )}
            </div>
            <h1 id="ticket-title" className="mt-2 line-clamp-3 text-xl font-bold tracking-tight md:text-2xl">
              {ticket.eventTitle}
            </h1>
          </div>
        </div>

        <div className="border-t border-border bg-[var(--bf-muted-surface)]/40 px-4 py-6 md:px-5">
          {usable ? (
            <>
              <TicketEntryQr data={ticket.qrData} label={`${ticket.eventTitle} giriş QR kodu`} />
              <p className="mt-4 text-center font-mono text-lg font-bold tracking-[0.2em]">{ticket.code}</p>
              <p className="mx-auto mt-3 flex max-w-sm items-start justify-center gap-2 text-center text-xs text-muted-foreground">
                <Sun className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                Okutma sırasında ekran parlaklığınızı artırın ve ekranı görevliye düz tutun.
              </p>
              {transferPending && (
                <p className="mx-auto mt-3 max-w-sm rounded-xl bg-[var(--bf-warning-soft)] px-3 py-2 text-center text-xs text-[var(--warning-text)]">
                  Bu bilet için bekleyen bir aktarım var. Alıcı kabul ederse bu QR bu hesaptan açılamaz.
                </p>
              )}
            </>
          ) : (
            <div role="status" className="mx-auto max-w-sm text-center">
              <p className="font-semibold">Bu bilet girişte kullanılamaz</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Durum: {status.label}. Giriş QR kodu gösterilmiyor.
              </p>
              <p className="mt-3 font-mono text-sm text-muted-foreground">{ticket.code}</p>
            </div>
          )}
        </div>

        <dl className="grid grid-cols-1 gap-4 border-t border-border p-4 text-sm sm:grid-cols-2 md:p-5">
          <div className="flex gap-3">
            <Calendar className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div>
              <dt className="text-xs text-muted-foreground">Tarih</dt>
              <dd className="font-medium">{date}</dd>
            </div>
          </div>
          <div className="flex gap-3">
            <Clock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div>
              <dt className="text-xs text-muted-foreground">Saat</dt>
              <dd className="font-medium">{time}</dd>
            </div>
          </div>
          <div className="flex gap-3">
            <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div>
              <dt className="text-xs text-muted-foreground">Mekân</dt>
              <dd className="font-medium">{ticket.venue}, {ticket.city}</dd>
            </div>
          </div>
          <div className="flex gap-3">
            <Ticket className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div>
              <dt className="text-xs text-muted-foreground">Bilet türü</dt>
              <dd className="font-medium">{ticket.ticketType}</dd>
            </div>
          </div>
          <div className="flex gap-3">
            <User className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div>
              <dt className="text-xs text-muted-foreground">Bilet sahibi</dt>
              <dd className="font-medium">{ticket.attendeeName || 'Misafir'}</dd>
            </div>
          </div>
          {ticket.eventSlug && (
            <div className="flex items-center sm:justify-end">
              <Link href={`/etkinlik/${ticket.eventSlug}`} className="text-sm font-semibold text-[var(--bf-text-link)] hover:underline">
                Etkinlik sayfası →
              </Link>
            </div>
          )}
        </dl>
      </section>

      <TicketActions
        ticketId={ticket.id}
        ticketCode={ticket.code}
        eventTitle={ticket.eventTitle}
        startDate={ticket.eventDate}
        endDate={ticket.eventEndDate ?? ticket.eventDate}
        venue={ticket.venue}
        city={ticket.city}
        walletEnabled={isWalletEnabled}
        usable={usable}
      />

      {pendingTransfer && (
        <PendingTransferCancel transferId={pendingTransfer.id} recipient={pendingTransfer.counterpart} />
      )}
      {canTransfer && <TicketTransferForm ticketId={ticket.id} eventTitle={ticket.eventTitle} />}
    </div>
  );
}
