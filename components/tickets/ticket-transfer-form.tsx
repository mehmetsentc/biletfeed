'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { SAFE_FORM_PROPS } from '@/lib/forms/safe-form';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Bilet aktarımı — mevcut `POST /api/tickets/[id]/transfer` ucunu kullanır;
 * iş kuralları (yalnız geçerli bilet, davetiye hariç, tek bekleyen devir,
 * kendine devir yok) sunucudadır ve değişmez.
 */
export function TicketTransferForm({ ticketId, eventTitle }: { ticketId: string; eventTitle?: string }) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const trimmed = email.trim().toLowerCase();
  const valid = EMAIL_RE.test(trimmed);

  async function submit() {
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/tickets/${ticketId}/transfer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ toEmail: trimmed })
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Aktarım başlatılamadı');
      setMessage(
        `Aktarım başlatıldı. ${trimmed} adresine kabul bağlantısı gönderildi. Alıcı kabul edene kadar bilet sizde kalır.`
      );
      setEmail('');
      setConfirmOpen(false);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Aktarım başlatılamadı');
      setConfirmOpen(false);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="rounded-[var(--radius-card)] border border-border bg-card p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <Send className="size-4" aria-hidden />
        Bileti aktar
      </h2>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        <li>Alıcı, e-postasındaki bağlantıyla ve aynı e-postayla açtığı BiletFeed hesabıyla kabul eder.</li>
        <li>Kabul edilene kadar bilet sizde kalır; kabulden sonra bu hesaptan açılamaz.</li>
        <li>Davetiye, kullanılmış, iptal veya iade edilmiş biletler aktarılamaz.</li>
      </ul>
      <form
        {...SAFE_FORM_PROPS}
        className="mt-3 space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) setConfirmOpen(true);
        }}
      >
        <Label htmlFor="transfer-email">Alıcının e-posta adresi</Label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id="transfer-email"
            name="transfer-email"
            type="email"
            inputMode="email"
            autoComplete="off"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="ornek@eposta.com"
            aria-invalid={email.length > 0 && !valid}
            aria-describedby="transfer-email-hint"
            className="h-11 text-base md:text-sm"
          />
          <Button type="submit" className="min-h-11" disabled={loading || !valid}>
            Devam et
          </Button>
        </div>
        <p id="transfer-email-hint" className="text-xs text-muted-foreground">
          {email.length > 0 && !valid ? 'Geçerli bir e-posta adresi girin.' : 'Adresi dikkatle kontrol edin.'}
        </p>
      </form>
      {error && (
        <p role="alert" className="mt-2 text-sm text-[var(--danger-text)]">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="mt-2 text-sm text-[var(--success-text)]">
          {message}
        </p>
      )}

      <AlertDialog open={confirmOpen} onOpenChange={(open) => !loading && setConfirmOpen(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Bilet aktarılsın mı?</AlertDialogTitle>
            <AlertDialogDescription>
              {eventTitle ? `${eventTitle} biletiniz ` : 'Biletiniz '}
              <strong className="text-foreground">{trimmed}</strong> adresine aktarılacak. Alıcı kabul ettiğinde
              bilet onun hesabına geçer ve bu hesaptan açılamaz. Bekleyen aktarımı geri alma özelliği şu an yok.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={loading}>Vazgeç</AlertDialogCancel>
            <AlertDialogAction
              disabled={loading}
              onClick={(e) => {
                e.preventDefault();
                void submit();
              }}
            >
              {loading ? 'Gönderiliyor…' : 'Aktarımı başlat'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
