'use client';

import { useState } from 'react';
import { ArrowDown, ArrowUp, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { FeedShelfSetting } from '@/lib/services/feed';

/**
 * Feed ana sayfası kategori raflarının sırası ve görünürlüğü. Yalnız mevcut
 * alanlar (feed_categories.sort_order / is_active); migration yok.
 * Gizli kategori rafta ve kategori sekmelerinde görünmez; haberleri yayında kalır.
 */
export function FeedShelfSettings({ initial, canManage }: { initial: FeedShelfSetting[]; canManage: boolean }) {
  const [rows, setRows] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const dirty = JSON.stringify(rows.map((r) => [r.id, r.isActive])) !== JSON.stringify(saved.map((r) => [r.id, r.isActive]));

  function move(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= rows.length) return;
    const next = [...rows];
    [next[index], next[target]] = [next[target]!, next[index]!];
    setRows(next);
    setMessage(null);
  }

  async function save() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/admin/feed/shelves', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ order: rows.map((r) => ({ id: r.id, isActive: r.isActive })) })
      });
      const data = (await res.json().catch(() => ({}))) as { shelves?: FeedShelfSetting[]; error?: string };
      if (!res.ok || !data.shelves) throw new Error(data.error || 'Kaydedilemedi');
      setRows(data.shelves);
      setSaved(data.shelves);
      setMessage({ tone: 'ok', text: 'Raf ayarları kaydedildi.' });
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'Kaydedilemedi' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <ol className="divide-y divide-border rounded-[var(--radius-card)] border border-border">
        {rows.map((row, i) => (
          <li key={row.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
            <span className="w-6 text-sm tabular-nums text-muted-foreground">{i + 1}.</span>
            <span className="min-w-0 flex-1 font-medium">
              {row.name}
              {!row.isActive ? <span className="ml-2 text-xs text-muted-foreground">(gizli)</span> : null}
            </span>
            <label className="inline-flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={row.isActive}
                disabled={!canManage || busy}
                onChange={(e) => {
                  setRows(rows.map((r) => (r.id === row.id ? { ...r, isActive: e.target.checked } : r)));
                  setMessage(null);
                }}
                className="size-4"
              />
              Görünür
            </label>
            <div className="flex gap-1">
              <Button type="button" size="icon" variant="outline" disabled={!canManage || busy || i === 0} onClick={() => move(i, -1)} aria-label={`${row.name} yukarı taşı`}>
                <ArrowUp className="size-4" aria-hidden />
              </Button>
              <Button type="button" size="icon" variant="outline" disabled={!canManage || busy || i === rows.length - 1} onClick={() => move(i, 1)} aria-label={`${row.name} aşağı taşı`}>
                <ArrowDown className="size-4" aria-hidden />
              </Button>
            </div>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-3">
        {canManage ? (
          <Button type="button" onClick={() => void save()} disabled={!dirty || busy}>
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
            Kaydet
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">Raf ayarlarını değiştirmek için feed yönetim yetkisi gerekir.</p>
        )}
        <p role="status" className={message?.tone === 'error' ? 'text-sm text-[var(--danger-text)]' : 'text-sm text-muted-foreground'}>
          {message?.text}
        </p>
      </div>
    </div>
  );
}
