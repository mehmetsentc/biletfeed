import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { verifySessionCookie } from '@/lib/auth/session';
import { IyzicoCheckoutPageClient } from '@/components/payments/iyzico-checkout-page-client';
import { resolveIyzicoPaymentPageAccess } from '@/lib/services/payment-page';
import { createPageMetadata } from '@/lib/seo/metadata';
import {
  isPaidCheckoutEnabled,
  PAID_CHECKOUT_DISABLED_MESSAGE
} from '@/lib/payments/sales-lock';

interface Props {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<{ pt?: string }>;
}

export const metadata = createPageMetadata({
  title: 'Güvenli Ödeme',
  path: '/odeme/guvenli',
  noIndex: true
});

export default async function IyzicoBrandedPaymentPage({
  params,
  searchParams
}: Props) {
  const { orderId } = await params;
  const { pt } = await searchParams;

  const session = await verifySessionCookie();

  const access = await resolveIyzicoPaymentPageAccess({
    orderId,
    firebaseUid: session?.uid,
    accessToken: pt
  });

  if (access.type === 'paid') {
    redirect(`/odeme/basarili?order=${access.orderId}`);
  }

  if (access.type === 'denied') {
    notFound();
  }

  // Satış kilidi: kilit öncesi açılmış bekleyen bir sipariş de iyzico formuna ulaşamaz.
  if (!isPaidCheckoutEnabled('iyzico')) {
    return (
      <div className="container mx-auto flex min-h-[60vh] max-w-lg flex-col items-center justify-center px-4 py-20 text-center">
        <h1 className="text-2xl font-bold">Güvenli Ödeme</h1>
        <p className="mt-2 text-muted-foreground">{PAID_CHECKOUT_DISABLED_MESSAGE}</p>
        <Link href="/etkinlikler" className="mt-8 text-sm font-medium underline underline-offset-4">
          Etkinliklere dön
        </Link>
      </div>
    );
  }

  return <IyzicoCheckoutPageClient context={access.context} />;
}
