import Link from 'next/link';
import { XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { createPageMetadata } from '@/lib/seo/metadata';
import { getServerTranslations } from '@/lib/i18n/server';
import { IframeBreaker } from '@/components/payments/iframe-breaker';

interface Props {
  searchParams: Promise<{ order?: string; durum?: string }>;
}

export async function generateMetadata() {
  const { t } = await getServerTranslations();
  return createPageMetadata({
    noIndex: true,
    title: t.purchase.failTitle,
    path: '/odeme/basarisiz'
  });
}

export default async function PaymentFailurePage({ searchParams }: Props) {
  const { t } = await getServerTranslations();
  const { order: orderId, durum } = await searchParams;
  // GÖREV 02: PSP tahsil etti ama bilet oluşturulamadı → kullanıcı tekrar ödemesin
  const paymentReceived = durum === 'inceleme';

  return (
    <div className="container mx-auto flex min-h-[60vh] max-w-lg flex-col items-center justify-center px-4 py-20 text-center">
      <IframeBreaker />
      <div className="flex size-20 items-center justify-center rounded-full bg-destructive/10">
        <XCircle className="size-10 text-destructive" />
      </div>
      <h1 className="mt-6 text-2xl font-bold">{t.purchase.failTitle}</h1>
      <p className="mt-2 text-muted-foreground">
        {paymentReceived ? t.purchase.paymentReceivedNeedsReview : t.purchase.failBody}
      </p>
      {orderId && (
        <p className="mt-2 text-xs text-muted-foreground">
          {orderId.slice(0, 8)}…
        </p>
      )}
      <div className="mt-8 flex flex-col gap-3 sm:flex-row">
        <Button asChild>
          <Link href="/etkinlikler">{t.purchase.backToEvents}</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/yardim">{t.purchase.getHelp}</Link>
        </Button>
      </div>
    </div>
  );
}
