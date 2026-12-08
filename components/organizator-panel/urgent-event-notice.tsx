'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * Acil iptal / erteleme bildirimi (GÖREV 06.4). Editoryal onay beklemeden etkinlik
 * sayfasında duyuru olarak yayınlanır ve denetim izine yazılır. Yeni tarih ayrıca
 * düzenleme olarak gönderilir ve onaydan geçer. İade başlatmaz.
 */
export function UrgentEventNotice({ eventId }: { eventId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<'postpone' | 'cancel'>('postpone');
  const [message, setMessage] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit() {
    setLoading(true);
    setError(null);
    const res = await fetch(`/api/organizer/events/${eventId}/urgent-notice`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, message, confirm: confirmed })
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    setLoading(false);
    if (!res.ok) {
      setError(body.error || 'Bildirim gönderilemedi');
      return;
    }
    setDone(true);
    router.refresh();
  }

  if (done) {
    return (
      <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
        Bildirim yayınlandı ve kayda alındı.
      </p>
    );
  }

  return (
    <div className="rounded-xl border border-border bg-card p-4" data-testid="urgent-notice">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex items-center gap-2 text-sm font-semibold">
        <AlertTriangle className="size-4 text-amber-600" />
        Acil bildirim (iptal / erteleme)
      </button>
      {open && (
        <div className="mt-3 space-y-3 text-sm">
          <p className="text-xs text-muted-foreground">
            Bu bildirim onay beklemeden etkinlik sayfasında yayınlanır. Yeni tarihi etkinlik düzenleme ekranından
            ayrıca gönderin; o değişiklik editoryal onaydan geçer. Bildirim iade başlatmaz.
          </p>
          <div className="flex gap-4">
            <label className="flex items-center gap-1.5">
              <input type="radio" checked={kind === 'postpone'} onChange={() => setKind('postpone')} /> Erteleme
            </label>
            <label className="flex items-center gap-1.5">
              <input type="radio" checked={kind === 'cancel'} onChange={() => setKind('cancel')} /> İptal
            </label>
          </div>
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            maxLength={1000}
            rows={3}
            placeholder="Katılımcılara gösterilecek açıklama"
            className="w-full rounded-md border bg-background p-2"
          />
          <label className="flex items-start gap-2 text-xs">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            Bilginin doğru olduğunu ve {kind === 'cancel' ? 'etkinliğin iptal edileceğini' : 'etkinliğin ertelendiğini'} onaylıyorum.
          </label>
          {error && <p className="text-xs text-destructive">{error}</p>}
          <Button size="sm" variant={kind === 'cancel' ? 'destructive' : 'default'} disabled={loading || !confirmed || message.trim().length < 10} onClick={() => void submit()}>
            {loading ? 'Gönderiliyor…' : kind === 'cancel' ? 'İptali yayınla' : 'Ertelemeyi yayınla'}
          </Button>
        </div>
      )}
    </div>
  );
}
