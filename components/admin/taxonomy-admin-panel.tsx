'use client';

import { useMemo, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { SAFE_FORM_PROPS } from '@/lib/forms/safe-form';
import {
  AdminCard,
  AdminCardList,
  AdminTable,
  AdminTd,
  AdminTr,
  adminActionClass
} from '@/components/admin/control-center/data-table';

export type TaxonomyRow = {
  id: string;
  slug: string;
  name: string;
  image: string | null;
  description?: string | null;
  eventCount: number;
};

type Kind = 'category' | 'city';

const CONF: Record<Kind, { endpoint: string; noun: string; key: 'category' | 'city'; hasDescription: boolean; slugExample: string; nameExample: string }> = {
  category: { endpoint: '/api/admin/categories', noun: 'kategori', key: 'category', hasDescription: true, slugExample: 'muzik', nameExample: 'Konser / Müzik' },
  city: { endpoint: '/api/admin/cities', noun: 'şehir', key: 'city', hasDescription: false, slugExample: 'istanbul', nameExample: 'İstanbul' }
};

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const inputCls =
  'h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus-visible:shadow-[var(--shadow-focus)]';

/**
 * Kategori / şehir yönetimi (ortak). Mevcut POST ucu slug'a göre upsert eder:
 * slug mevcut kayıtta düzenlenemez (SEO adresi ve ilişkiler korunur); yeni
 * kayıtta biçimi doğrulanır. Liste küçük bir referans tablo olduğu için
 * arama ve sıralama istemcide yapılır.
 */
export function TaxonomyAdminPanel({ kind, rows }: { kind: Kind; rows: TaxonomyRow[] }) {
  const c = CONF[kind];
  const [list, setList] = useState(rows);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'ad' | 'etkinlik'>('etkinlik');
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState({ name: '', image: '', description: '' });
  const [creating, setCreating] = useState(false);
  const [fresh, setFresh] = useState({ slug: '', name: '', image: '', description: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const visible = useMemo(() => {
    const needle = q.trim().toLocaleLowerCase('tr-TR');
    const filtered = needle
      ? list.filter((r) => r.name.toLocaleLowerCase('tr-TR').includes(needle) || r.slug.includes(needle))
      : list;
    return [...filtered].sort((a, b) => (sort === 'ad' ? a.name.localeCompare(b.name, 'tr') : b.eventCount - a.eventCount));
  }, [list, q, sort]);

  async function post(body: Record<string, string>) {
    const res = await fetch(c.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body)
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: string };
    if (!res.ok) throw new Error(data.error ?? 'Kaydedilemedi');
    return data[c.key] as TaxonomyRow | undefined;
  }

  async function saveEdit(row: TaxonomyRow) {
    if (!draft.name.trim()) return setError('Ad boş olamaz.');
    setBusy(true);
    setError(null);
    try {
      await post({ slug: row.slug, name: draft.name.trim(), image: draft.image.trim(), ...(c.hasDescription ? { description: draft.description.trim() } : {}) });
      setList((p) => p.map((r) => (r.id === row.id ? { ...r, name: draft.name.trim(), image: draft.image.trim() || null, description: draft.description.trim() || null } : r)));
      setEditing(null);
      setNotice(`${draft.name.trim()} güncellendi.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Kaydedilemedi');
    } finally {
      setBusy(false);
    }
  }

  async function saveNew(e: React.FormEvent) {
    e.preventDefault();
    const slug = fresh.slug.trim();
    if (!SLUG_RE.test(slug)) return setError('Kısa ad yalnız küçük harf, rakam ve tire içermeli (ör. ' + c.slugExample + ').');
    if (list.some((r) => r.slug === slug)) return setError('Bu kısa ad zaten kullanılıyor; mevcut kaydı düzenleyin.');
    if (!fresh.name.trim()) return setError('Ad zorunlu.');
    setBusy(true);
    setError(null);
    try {
      const created = await post({ slug, name: fresh.name.trim(), image: fresh.image.trim(), ...(c.hasDescription ? { description: fresh.description.trim() } : {}) });
      if (created) setList((p) => [...p, { ...created, eventCount: 0 }]);
      setFresh({ slug: '', name: '', image: '', description: '' });
      setCreating(false);
      setNotice(`Yeni ${c.noun} eklendi.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kaydedilemedi');
    } finally {
      setBusy(false);
    }
  }

  const start = (r: TaxonomyRow) => {
    setEditing(r.id);
    setError(null);
    setDraft({ name: r.name, image: r.image ?? '', description: r.description ?? '' });
  };

  const thumb = (r: TaxonomyRow) =>
    r.image ? (
      // eslint-disable-next-line @next/next/no-img-element -- yönetim ekranı küçük önizleme
      <img src={r.image} alt="" loading="lazy" className="size-10 shrink-0 rounded-lg border border-border object-cover" />
    ) : (
      <span aria-hidden className="size-10 shrink-0 rounded-lg bg-[var(--bf-muted-surface)]" />
    );

  const editor = (r: TaxonomyRow) => (
    <div className="grid gap-2 sm:grid-cols-2">
      <label className="text-xs font-medium text-muted-foreground">
        Ad
        <input className={`${inputCls} mt-1`} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
      </label>
      <label className="text-xs font-medium text-muted-foreground">
        Görsel adresi
        <input className={`${inputCls} mt-1`} placeholder="https://…" value={draft.image} onChange={(e) => setDraft({ ...draft, image: e.target.value })} />
      </label>
      {c.hasDescription && (
        <label className="text-xs font-medium text-muted-foreground sm:col-span-2">
          Açıklama
          <input className={`${inputCls} mt-1`} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
        </label>
      )}
      <div className="flex gap-2 sm:col-span-2">
        <button type="button" className={adminActionClass} disabled={busy} onClick={() => void saveEdit(r)}>Kaydet</button>
        <button type="button" className={adminActionClass} onClick={() => setEditing(null)}>Vazgeç</button>
      </div>
      <p className="text-xs text-muted-foreground sm:col-span-2">Kısa ad ({r.slug}) değiştirilemez; site adresleri ve ilişkiler korunur.</p>
    </div>
  );

  return (
    <section className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-card shadow-[var(--shadow-sm)]">
      <div className="flex flex-col gap-3 border-b border-border p-4 md:flex-row md:items-end">
        <label className="relative flex-1">
          <span className="mb-1 block text-xs font-medium text-muted-foreground">Arama</span>
          <Search className="pointer-events-none absolute bottom-3 left-3 size-4 text-muted-foreground" aria-hidden />
          <input className={`${inputCls} h-11 pl-9`} placeholder="Ad veya kısa ad" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <label className="md:w-48">
          <span className="mb-1 block text-xs font-medium text-muted-foreground">Sıralama</span>
          <select className={`${inputCls} h-11`} value={sort} onChange={(e) => setSort(e.target.value as 'ad' | 'etkinlik')}>
            <option value="etkinlik">Etkinlik sayısı</option>
            <option value="ad">Ad (A–Z)</option>
          </select>
        </label>
        <button
          type="button"
          onClick={() => {
            setCreating((v) => !v);
            setError(null);
          }}
          aria-expanded={creating}
          className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground outline-none focus-visible:shadow-[var(--shadow-focus)]"
        >
          <Plus className="size-4" aria-hidden /> Yeni {c.noun}
        </button>
      </div>

      {creating && (
        <form {...SAFE_FORM_PROPS} onSubmit={saveNew} className="grid gap-3 border-b border-border bg-[var(--bf-muted-surface)]/40 p-4 sm:grid-cols-2">
          <label className="text-xs font-medium text-muted-foreground">
            Kısa ad (adres) *
            <input className={`${inputCls} mt-1 font-mono`} placeholder={c.slugExample} value={fresh.slug} onChange={(e) => setFresh({ ...fresh, slug: e.target.value.toLowerCase() })} required />
          </label>
          <label className="text-xs font-medium text-muted-foreground">
            Ad *
            <input className={`${inputCls} mt-1`} placeholder={c.nameExample} value={fresh.name} onChange={(e) => setFresh({ ...fresh, name: e.target.value })} required />
          </label>
          <label className="text-xs font-medium text-muted-foreground">
            Görsel adresi
            <input className={`${inputCls} mt-1`} placeholder="https://…" value={fresh.image} onChange={(e) => setFresh({ ...fresh, image: e.target.value })} />
          </label>
          {c.hasDescription && (
            <label className="text-xs font-medium text-muted-foreground">
              Açıklama
              <input className={`${inputCls} mt-1`} value={fresh.description} onChange={(e) => setFresh({ ...fresh, description: e.target.value })} />
            </label>
          )}
          <div className="flex gap-2 sm:col-span-2">
            <button type="submit" className={adminActionClass} disabled={busy}>Ekle</button>
            <button type="button" className={adminActionClass} onClick={() => setCreating(false)}>Vazgeç</button>
          </div>
        </form>
      )}

      <div aria-live="polite">
        {error && <p role="alert" className="border-b border-border bg-[var(--bf-danger-soft)] px-4 py-2 text-sm text-[var(--danger-text)]">{error}</p>}
        {notice && !error && <p className="border-b border-border bg-[var(--bf-success-soft)] px-4 py-2 text-sm text-[var(--success-text)]">{notice}</p>}
      </div>

      {visible.length === 0 ? (
        <p className="p-8 text-center text-sm text-muted-foreground">{q ? 'Aramaya uyan kayıt yok.' : `Henüz ${c.noun} yok.`}</p>
      ) : (
        <>
          <AdminTable
            caption={kind === 'category' ? 'Kategoriler' : 'Şehirler'}
            columns={[
              { label: 'Ad' },
              { label: 'Kısa ad' },
              ...(c.hasDescription ? [{ label: 'Açıklama' }] : []),
              { label: 'Etkinlik', align: 'right' as const },
              { srLabel: 'İşlemler' }
            ]}
          >
            {visible.map((r) =>
              editing === r.id ? (
                <AdminTr key={r.id}>
                  <AdminTd colSpan={c.hasDescription ? 5 : 4}>{editor(r)}</AdminTd>
                </AdminTr>
              ) : (
                <AdminTr key={r.id}>
                  <AdminTd>
                    <div className="flex items-center gap-3">
                      {thumb(r)}
                      <span className="font-semibold">{r.name}</span>
                    </div>
                  </AdminTd>
                  <AdminTd muted className="font-mono text-xs">{r.slug}</AdminTd>
                  {c.hasDescription && (
                    <AdminTd muted>
                      <span className="line-clamp-2 max-w-sm text-xs">{r.description || '—'}</span>
                    </AdminTd>
                  )}
                  <AdminTd align="right" className="font-semibold">{r.eventCount.toLocaleString('tr-TR')}</AdminTd>
                  <AdminTd>
                    <div className="flex justify-end">
                      <button type="button" className={adminActionClass} onClick={() => start(r)} aria-label={`${r.name} düzenle`}>
                        Düzenle
                      </button>
                    </div>
                  </AdminTd>
                </AdminTr>
              )
            )}
          </AdminTable>
          <AdminCardList>
            {visible.map((r) =>
              editing === r.id ? (
                <li key={r.id} className="p-4">{editor(r)}</li>
              ) : (
                <AdminCard
                  key={r.id}
                  media={thumb(r)}
                  title={r.name}
                  meta={
                    <>
                      <p className="font-mono">{r.slug}</p>
                      <p>{r.eventCount.toLocaleString('tr-TR')} etkinlik</p>
                    </>
                  }
                  actions={
                    <button type="button" className={adminActionClass} onClick={() => start(r)}>
                      Düzenle
                    </button>
                  }
                />
              )
            )}
          </AdminCardList>
        </>
      )}
      <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground tabular-nums">
        {visible.length.toLocaleString('tr-TR')} / {list.length.toLocaleString('tr-TR')} {c.noun}
      </p>
    </section>
  );
}
