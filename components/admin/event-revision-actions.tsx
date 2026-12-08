'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** Onaylı etkinlikte bekleyen önemli değişikliği onayla / reddet (GÖREV 06.4) */
export function EventRevisionActions({ eventId }: { eventId: string }) {
  const router = useRouter();
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState<'approve' | 'reject' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function act(action: 'approve' | 'reject') {
    if (action === 'reject' && !confirm('Değişikliği reddetmek istediğinize emin misiniz? Yayındaki sürüm korunur.')) return;
    setLoading(action);
    setError(null);
    const res = await fetch(`/api/admin/events/${eventId}/revision`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...(note.trim() ? { note: note.trim() } : {}) })
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    setLoading(null);
    if (!res.ok) {
      setError(body.error || 'İşlem başarısız');
      return;
    }
    router.refresh();
  }

  return (
    <div className="space-y-2" data-testid={`revision-actions-${eventId}`}>
      {error && <p className="text-xs text-destructive">{error}</p>}
      <input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={500}
        placeholder="Not (isteğe bağlı)"
        className="w-full rounded-md border bg-background px-2 py-1 text-xs"
      />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" className="gap-1.5" disabled={loading !== null} onClick={() => void act('approve')}>
          <CheckCircle className="size-3.5" />
          {loading === 'approve' ? 'Uygulanıyor…' : 'Değişikliği onayla'}
        </Button>
        <Button size="sm" variant="outline" className="gap-1.5" disabled={loading !== null} onClick={() => void act('reject')}>
          <XCircle className="size-3.5" />
          {loading === 'reject' ? 'Reddediliyor…' : 'Reddet'}
        </Button>
      </div>
    </div>
  );
}
