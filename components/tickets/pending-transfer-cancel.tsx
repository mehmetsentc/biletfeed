'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger
} from '@/components/ui/alert-dialog';

/** Bekleyen aktarımı gönderen iptal eder; sonuç yalnız sunucu onayıyla gösterilir. */
export function PendingTransferCancel({ transferId, recipient }: { transferId: string; recipient: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function cancel() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/tickets/transfers/${encodeURIComponent(transferId)}/cancel`, {
        method: 'POST',
        credentials: 'include'
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Aktarım iptal edilemedi');
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Aktarım iptal edilemedi');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-[var(--radius-card)] border border-border bg-card p-4">
      <h2 className="text-sm font-semibold">Bekleyen aktarım</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Bilet <strong className="text-foreground">{recipient}</strong> adresine gönderildi ve henüz kabul edilmedi.
        Kabul edilene kadar aktarımı iptal edebilirsiniz; kabul edildikten sonra geri alınamaz.
      </p>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button variant="outline" className="mt-3 min-h-11 gap-2" disabled={busy}>
            <Undo2 className="size-4" aria-hidden />
            {busy ? 'İptal ediliyor…' : 'Aktarımı iptal et'}
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Aktarım iptal edilsin mi?</AlertDialogTitle>
            <AlertDialogDescription>
              Alıcıya gönderilen kabul bağlantısı çalışmaz hâle gelir. Bilet sizde kalır ve QR kodunuz değişmez.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Vazgeç</AlertDialogCancel>
            <AlertDialogAction onClick={() => void cancel()}>Aktarımı iptal et</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {error && (
        <p role="alert" className="mt-2 text-sm text-[var(--danger-text)]">
          {error}
        </p>
      )}
    </section>
  );
}
