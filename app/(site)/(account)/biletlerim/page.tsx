import { MyTicketsPageClient } from '@/components/account/my-tickets-page-client';
import { getPurchasedTicketsByUser } from '@/lib/services/tickets';
import { getTicketTransferView } from '@/lib/account/ticket-transfer-view.server';
import { verifySessionCookie } from '@/lib/auth/session';
import { redirect } from 'next/navigation';
import { createPageMetadata } from '@/lib/seo/metadata';

export const dynamic = 'force-dynamic';

export const metadata = createPageMetadata({
  noIndex: true,
  title: 'Biletlerim',
  path: '/biletlerim'
});

export default async function MyTicketsPage() {
  const session = await verifySessionCookie();
  if (!session) redirect('/giris?redirect=/biletlerim');

  const [tickets, transfers] = await Promise.all([
    getPurchasedTicketsByUser(session.uid, session.email),
    getTicketTransferView(session.uid)
  ]);

  // Liste ekranı QR'ı göstermez: doğrulama anahtarı ve QR verisi istemciye
  // gönderilmez. QR yalnız bilet detayında, sunucu sahiplik kontrolünden sonra.
  const listTickets = tickets.map(({ validationToken: _token, qrData: _qr, ...rest }) => ({
    ...rest,
    qrData: ''
  }));

  return (
    <MyTicketsPageClient
      key={session.uid}
      tickets={listTickets}
      transfers={transfers}
    />
  );
}
