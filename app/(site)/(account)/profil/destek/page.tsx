import { redirect } from 'next/navigation';
import { SupportPageClient } from '@/components/account/support-page-client';
import { verifySessionCookie } from '@/lib/auth/session';
import { listOrderHistory } from '@/lib/account/order-history';
import { createPageMetadata } from '@/lib/seo/metadata';

export const dynamic = 'force-dynamic';

export const metadata = createPageMetadata({
  noIndex: true,
  title: 'Destek',
  path: '/profil/destek'
});

export default async function SupportPage() {
  const session = await verifySessionCookie();
  if (!session) redirect('/giris?redirect=/profil/destek');

  const orders = await listOrderHistory(session.uid, 1)
    .then((r) => (r?.rows ?? []).slice(0, 10).map((o) => ({ shortId: o.shortId, title: o.event.title })))
    .catch(() => []);

  return (
    <div className="max-w-3xl space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Destek Merkezi</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Bilet, sipariş veya hesabınızla ilgili bir sorun mu var? Talebinizi iletin; yanıt e-posta adresinize gelir.
        </p>
      </header>
      <SupportPageClient key={session.uid} orders={orders} />
    </div>
  );
}
