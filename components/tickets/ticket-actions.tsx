'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { Calendar, Download, FileImage, Printer, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  buildGoogleCalendarUrl,
  buildIcsDataUrl,
  buildOutlookCalendarUrl,
  buildYahooCalendarUrl
} from '@/lib/tickets/calendar';

interface TicketActionsProps {
  ticketId: string;
  ticketCode: string;
  validationToken?: string;
  eventTitle: string;
  startDate: string;
  endDate: string;
  venue: string;
  city: string;
  /** Apple / Google Wallet aktif mi (WALLET_ENABLED=true). Kapalıyken düğme gösterilmez. */
  walletEnabled?: boolean;
  /** Bilet girişte kullanılabilir mi (indirme önerisi metni için) */
  usable?: boolean;
}

export function TicketActions({
  ticketId,
  ticketCode,
  validationToken,
  eventTitle,
  startDate,
  endDate,
  venue,
  city,
  walletEnabled = false,
  usable = true
}: TicketActionsProps) {
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [walletMsg, setWalletMsg] = useState<string | null>(null);

  async function addToWallet(platform: 'apple' | 'google') {
    if (!walletEnabled) return;
    setWalletMsg(null);
    try {
      const res = await fetch(`/api/tickets/${ticketId}/wallet`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ platform })
      });
      const data = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) throw new Error(data.error);
      setWalletMsg(data.message ?? 'Wallet kaydı alındı.');
    } catch (e) {
      setWalletMsg(e instanceof Error ? e.message : 'Wallet hatası');
    }
  }

  const printUrl =
    validationToken &&
    `/bilet/${encodeURIComponent(ticketCode)}/print?token=${encodeURIComponent(validationToken)}&id=${encodeURIComponent(ticketId)}`;

  const calendarInput = {
    title: eventTitle,
    startDate: new Date(startDate),
    endDate: new Date(endDate),
    location: `${venue}, ${city}`,
    description: `BiletFeed bilet: ${ticketCode}`
  };

  const downloadPdf = useCallback(async () => {
    setDownloading(true);
    setDownloadError(null);
    try {
      const res = await fetch(`/api/tickets/${ticketId}/pdf`, { credentials: 'include' });
      if (!res.ok) throw new Error('PDF indirilemedi');
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download =
        res.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] ??
        `BiletFeed-${ticketCode}.pdf`;
      link.click();
      URL.revokeObjectURL(objectUrl);
    } catch {
      setDownloadError('Bilet PDF indirilemedi. Bağlantınızı kontrol edip tekrar deneyin.');
    } finally {
      setDownloading(false);
    }
  }, [ticketCode, ticketId]);

  return (
    <div className="space-y-4">
      <section className="rounded-[var(--radius-card)] border border-border bg-card p-4">
        <h2 className="text-sm font-semibold">Çevrimdışı erişim</h2>
        {usable ? (
          <>
            <p className="mt-1 text-sm text-muted-foreground">
              Girişte internet zayıf olabilir. Biletinizi PDF veya görsel olarak cihazınıza kaydedin. Kaydedilen dosya biletin hâlâ geçerli olduğunu garanti etmez; son kontrol girişte yapılır.
            </p>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Button className="min-h-11 gap-2" disabled={downloading} onClick={() => void downloadPdf()}>
                <Download className="size-4" aria-hidden />
                {downloading ? 'İndiriliyor…' : 'PDF indir'}
              </Button>
              <Button variant="outline" className="min-h-11 gap-2" asChild>
                <a href={`/api/tickets/${ticketId}/image`} download>
                  <FileImage className="size-4" aria-hidden />
                  Görsel indir
                </a>
              </Button>
              {printUrl && (
                <Button variant="outline" className="min-h-11 gap-2" asChild>
                  <Link href={printUrl} target="_blank" rel="noopener noreferrer">
                    <Printer className="size-4" aria-hidden />
                    Yazdır
                  </Link>
                </Button>
              )}
            </div>
          </>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">
            Bu bilet girişte kullanılamadığı için PDF veya görsel giriş belgesi üretilmez. Satın alma kaydı Siparişlerim
            sayfasında.
          </p>
        )}
        {downloadError && (
          <p role="alert" className="mt-2 text-sm text-[var(--danger-text)]">
            {downloadError}
          </p>
        )}
      </section>

      <section className="rounded-[var(--radius-card)] border border-border bg-card p-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Calendar className="size-4" aria-hidden />
          Takvime ekle
        </h2>
        <div className="mt-3 flex flex-wrap gap-2 text-sm">
          {[
            { href: buildGoogleCalendarUrl(calendarInput), label: 'Google' },
            { href: buildOutlookCalendarUrl(calendarInput), label: 'Outlook' },
            { href: buildYahooCalendarUrl(calendarInput), label: 'Yahoo' }
          ].map((c) => (
            <a
              key={c.label}
              href={c.href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-10 items-center rounded-full border border-border px-4 font-medium hover:bg-[var(--bf-muted-surface)]"
            >
              {c.label}
            </a>
          ))}
          <a
            href={buildIcsDataUrl(calendarInput)}
            download={`${eventTitle}.ics`}
            className="inline-flex min-h-10 items-center rounded-full border border-border px-4 font-medium hover:bg-[var(--bf-muted-surface)]"
          >
            Apple Takvim (.ics)
          </a>
        </div>
      </section>

      {walletEnabled && (
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" className="gap-2" onClick={() => void addToWallet('apple')}>
            <Wallet className="size-4" aria-hidden />
            Apple Wallet
          </Button>
          <Button variant="outline" className="gap-2" onClick={() => void addToWallet('google')}>
            <Wallet className="size-4" aria-hidden />
            Google Wallet
          </Button>
          {walletMsg && <p className="col-span-2 text-xs text-muted-foreground">{walletMsg}</p>}
        </div>
      )}
    </div>
  );
}
