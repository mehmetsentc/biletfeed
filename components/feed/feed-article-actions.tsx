'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Bookmark, Heart, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

type State = { signedIn: boolean; liked: boolean; bookmarked: boolean; likeCount: number };

/**
 * Beğen / Kaydet — yalnız gerçek uçlar (/api/feed/[id]/like|bookmark). Durum
 * sayfa açılınca önbelleksiz uçtan çekilir; yerel depolama kullanılmaz.
 * Oturum yoksa giriş bağlantısı gösterilir (sahte sayaç yok).
 */
export function FeedArticleActions({ postId, slug }: { postId: string; slug: string }) {
  const [state, setState] = useState<State | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<'like' | 'bookmark' | null>(null);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let alive = true;
    setState(null);
    setFailed(false);
    fetch(`/api/feed/${postId}/state`, { cache: 'no-store', credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: State) => alive && setState(d))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [postId]);

  async function toggle(kind: 'like' | 'bookmark') {
    if (!state || busy) return;
    setBusy(kind);
    setMessage('');
    try {
      const res = await fetch(`/api/feed/${postId}/${kind}`, { method: 'POST', credentials: 'same-origin' });
      if (res.status === 401) {
        setState({ ...state, signedIn: false });
        setMessage('Bu işlem için giriş yapın.');
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { liked?: boolean; bookmarked?: boolean };
      if (kind === 'like' && typeof data.liked === 'boolean') {
        const delta = data.liked === state.liked ? 0 : data.liked ? 1 : -1;
        setState({ ...state, liked: data.liked, likeCount: Math.max(0, state.likeCount + delta) });
        setMessage(data.liked ? 'Beğenildi' : 'Beğeni kaldırıldı');
      } else if (kind === 'bookmark' && typeof data.bookmarked === 'boolean') {
        setState({ ...state, bookmarked: data.bookmarked });
        setMessage(data.bookmarked ? 'Kaydedildi' : 'Kayıtlardan çıkarıldı');
      }
    } catch {
      setMessage('İşlem şu an yapılamadı. Tekrar deneyin.');
    } finally {
      setBusy(null);
    }
  }

  if (failed) return null;
  const base =
    'inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition disabled:opacity-60';

  if (state && !state.signedIn) {
    return (
      <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        <Link
          href={`/giris?redirect=${encodeURIComponent(`/feed/${slug}`)}`}
          className={cn(base, 'border-border bg-card text-foreground hover:border-primary/40')}
        >
          <Heart className="size-4" aria-hidden /> Beğenmek ve kaydetmek için giriş yapın
        </Link>
        {message ? <span role="status">{message}</span> : null}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={!state || busy !== null}
        aria-pressed={state?.liked ?? false}
        onClick={() => void toggle('like')}
        className={cn(
          base,
          state?.liked
            ? 'border-primary bg-primary text-primary-foreground'
            : 'border-border bg-card text-foreground hover:border-primary/40'
        )}
      >
        {busy === 'like' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Heart className={cn('size-4', state?.liked && 'fill-current')} aria-hidden />}
        {state?.liked ? 'Beğendin' : 'Beğen'}
        {state && state.likeCount > 0 ? (
          <span className="tabular-nums">
            <span className="sr-only">, toplam beğeni: </span>
            {state.likeCount}
          </span>
        ) : null}
      </button>
      <button
        type="button"
        disabled={!state || busy !== null}
        aria-pressed={state?.bookmarked ?? false}
        onClick={() => void toggle('bookmark')}
        className={cn(
          base,
          state?.bookmarked
            ? 'border-primary bg-primary text-primary-foreground'
            : 'border-border bg-card text-foreground hover:border-primary/40'
        )}
      >
        {busy === 'bookmark' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Bookmark className={cn('size-4', state?.bookmarked && 'fill-current')} aria-hidden />}
        {state?.bookmarked ? 'Kaydedildi' : 'Kaydet'}
      </button>
      <span role="status" className="text-sm text-muted-foreground">
        {message}
      </span>
    </div>
  );
}
