import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import QRCode from 'qrcode';
import { TicketDocument } from '@/components/tickets/design/ticket-document';
import { ticketPrintStyles } from '@/components/tickets/design/ticket-print-styles';
import { PrintPageActions } from '@/components/tickets/print-page-actions';
import { formatTicketDate, formatTicketTime } from '@/lib/tickets/design/format';
import { verifySessionCookie } from '@/lib/auth/session';
import { getTicketById } from '@/lib/services/tickets';
import { ticketDisplayStatus } from '@/lib/account/ticket-tabs';

export const dynamic = 'force-dynamic';

// Kişisel belge: indekslenmez, referrer gönderilmez.
export const metadata: Metadata = {
  title: 'Bilet yazdır',
  robots: { index: false, follow: false },
  referrer: 'no-referrer'
};

interface Props {
  params: Promise<{ id: string }>;
}

/**
 * Sahibin yazdırma sayfası — oturum ve sahiplikle açılır. Doğrulama token'ı
 * URL'de taşınmaz; QR sunucuda bu istek için çizilir.
 */
export default async function OwnerTicketPrintPage({ params }: Props) {
  const { id } = await params;
  const session = await verifySessionCookie();
  if (!session) redirect(`/giris?redirect=${encodeURIComponent(`/biletlerim/${id}`)}`);

  const ticket = await getTicketById(id, session.uid);
  if (!ticket) notFound();
  if (ticketDisplayStatus(ticket).tone !== 'ok') redirect(`/biletlerim/${encodeURIComponent(id)}`);

  const qrDataUrl = await QRCode.toDataURL(ticket.qrData, {
    width: 320,
    margin: 1,
    color: { dark: '#000000', light: '#ffffff' }
  });

  return (
    <>
      <style>{ticketPrintStyles('ticket-document')}</style>
      <PrintPageActions backHref={`/biletlerim/${encodeURIComponent(id)}`} backLabel="Bilete Dön" />
      <TicketDocument
        rootId="ticket-document"
        data={{
          kind: 'ticket',
          brand: 'biletfeed',
          eventTitle: ticket.eventTitle,
          coverImageUrl: ticket.eventImage,
          eventDate: formatTicketDate(ticket.eventDate),
          eventTime: formatTicketTime(ticket.eventDate),
          venue: ticket.venue,
          city: ticket.city,
          ticketTypeName: ticket.ticketType,
          holderName: ticket.attendeeName ?? "",
          ticketCode: ticket.code,
          qrDataUrl,
          qrData: ticket.qrData,
          status: 'VALID'
        }}
      />
    </>
  );
}
