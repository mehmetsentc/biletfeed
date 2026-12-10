'use client';

import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

/**
 * Akışa dön. Akıştan gelindiyse tarayıcı geçmişiyle geri gider (kategori, yüklenmiş
 * sayfalar ve kaydırma konumu korunur); doğrudan açıldıysa siteden çıkarmak yerine
 * /feed'e gider. JS yoksa da bağlantı çalışır.
 */
export function FeedBackButton() {
  const router = useRouter();

  return (
    <Link
      href="/feed"
      onClick={(e) => {
        try {
          // Akış kartına tıklanınca FeedGridClient bu işareti koyar (SPA geçişinde
          // document.referrer güncellenmez, bu yüzden ona güvenilmez).
          const from = Number(sessionStorage.getItem('bf-feed:from') ?? 0);
          const fromFeed = Date.now() - from < 30 * 60_000;
          if (fromFeed && window.history.length > 1) {
            sessionStorage.removeItem('bf-feed:from');
            e.preventDefault();
            router.back();
          }
        } catch {
          /* bağlantı varsayılanı: /feed */
        }
      }}
      className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-muted-foreground transition hover:text-primary"
    >
      <ArrowLeft className="size-4" aria-hidden />
      Akışa dön
    </Link>
  );
}
