import Link from 'next/link';
import { Info } from 'lucide-react';
import { PAID_SALES_PAUSED_NOTICE } from '@/lib/payments/sales-lock';

/**
 * Ücretli satış kilidi kapalıyken ödeme formu yerine gösterilir.
 * "Tükendi" veya "İptal edildi" demez; etkinlik durumu ayrı kalır.
 */
export function PaidSalesPausedNotice({ eventSlug }: { eventSlug: string }) {
  return (
    <div
      role="status"
      className="mx-auto flex max-w-lg flex-col items-center rounded-2xl border border-border bg-card px-6 py-10 text-center"
    >
      <Info className="size-8 text-muted-foreground" aria-hidden />
      <p className="mt-4 text-base font-semibold text-foreground">{PAID_SALES_PAUSED_NOTICE}</p>
      <p className="mt-2 text-sm text-muted-foreground">
        Satın aldığınız biletler ve girişler bu durumdan etkilenmez.
      </p>
      <Link
        href={`/etkinlik/${eventSlug}`}
        className="mt-6 text-sm font-medium underline underline-offset-4"
      >
        Etkinlik sayfasına dön
      </Link>
    </div>
  );
}
