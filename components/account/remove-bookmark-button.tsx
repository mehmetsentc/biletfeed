'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { BookmarkX, Loader2 } from 'lucide-react';

/** Kayıtlardan çıkar — idempotent DELETE; sonra sunucu listesini yeniler. */
export function RemoveBookmarkButton({ postId, title }: { postId: string; title: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [pending, startTransition] = useTransition();

  async function remove() {
    if (busy) return;
    setBusy(true);
    setError(false);
    try {
      const res = await fetch(`/api/feed/${postId}/bookmark`, { method: 'DELETE', credentials: 'same-origin' });
      if (res.status === 401) {
        router.push('/giris?redirect=/profil/kayitlar');
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      startTransition(() => router.refresh());
    } catch {
      setError(true);
      setBusy(false);
    }
  }

  const loading = busy || pending;
  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={() => void remove()}
        disabled={loading}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border px-3 text-sm font-semibold text-foreground transition hover:border-primary/40 disabled:opacity-60"
      >
        {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <BookmarkX className="size-4" aria-hidden />}
        Kayıtlardan çıkar<span className="sr-only">: {title}</span>
      </button>
      {error ? (
        <p role="alert" className="text-xs text-[var(--danger-text)]">
          Çıkarılamadı, tekrar deneyin.
        </p>
      ) : null}
    </div>
  );
}
