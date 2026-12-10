'use client';

/**
 * GÖREV 07.2 — Editoryal inceleme merkezi (mevcut Feed yönetimi sayfasının bir bölümü).
 * Gerçek veriler: sayılar /api/admin/feed/recovery ve /api/admin/feed üzerinden gelir.
 * Toplu işlem: önce dry-run (yazma yok) → kesin küme + planHash → onay ifadesi → uygula.
 */
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { adminHref } from '@/lib/config/domain';
import { RECOVERY_CHECKS, RECOVERY_CHECK_LABELS, type RecoveryCheck } from '@/lib/feed/recovery/constants';

const REPORT_ID = 'feed-icerik-incelemesi-2026-12-08';
const REPORT_ID_C = 'feed-c-admin-bulk-previous-2026-12-06';
// Gruplar ayrı onaylanır: planHash rapora ve gruba bağlıdır.
const RECOVERY_GROUPS = [
  { key: 'A', reportId: REPORT_ID, value: 'A_2026_12_06_admin_bulk', label: 'A — 6 Aralık toplu admin yayını (706)' },
  { key: 'B', reportId: REPORT_ID, value: 'B_2026_12_07_08_cron', label: 'B — 7–8 Aralık cron yayını (14)' },
  { key: 'AB', reportId: REPORT_ID, value: '', label: 'A + B tümü (720)' },
  {
    key: 'C',
    reportId: REPORT_ID_C,
    value: 'C_2026_12_06_admin_bulk_previous',
    label: 'C — 6 Aralık toplu yayının önceki kısmı (548, içerik değerlendirilmedi)'
  }
];

const REVIEW_FILTERS: Array<{ value: string; label: string }> = [
  { value: 'any', label: 'İncelemedeki tümü (07.2)' },
  { value: 'FACTUAL_RISK', label: 'Olgu riski' },
  { value: 'rights', label: 'Görsel hakkı belirsiz' },
  { value: 'RIGHTS_UNVERIFIED', label: 'Kullanım hakkı doğrulanmamış' },
  { value: 'NEEDS_REVIEW', label: 'İnceleme gerekli' },
  { value: 'ARCHIVE_RECOMMENDED', label: 'Arşiv önerisi' },
  { value: 'OUTDATED', label: 'Güncelliğini yitirmiş' },
  { value: 'UNREVIEWED_BULK', label: 'C — değerlendirilmemiş toplu yayın' },
  { value: 'verified', label: 'Doğrulanmış (kontrol listesi)' }
];

const CLASS_LABEL: Record<string, string> = Object.fromEntries(
  REVIEW_FILTERS.filter((f) => /^[A-Z_]+$/.test(f.value)).map((f) => [f.value, f.label])
);

const DECISION_LABEL: Record<string, string> = {
  unpublish: 'Yayından kaldırılıp incelemeye alınacak',
  already_done: 'Zaten incelemede',
  separate_review: 'Ayrı inceleme (otomatik değiştirilmez)',
  editor_decided: 'Editör karar vermiş',
  skip_status: 'Yayında değil',
  not_found: 'Bulunamadı'
};

type Stats = {
  manifestCount: number;
  inReview: number;
  republished: number;
  archived: number;
  pendingByClass: Record<string, number>;
};

type Plan = {
  total: number;
  counts: Record<string, number>;
  byGroup: Record<string, Record<string, number>>;
  byClass: Record<string, number>;
  planHash: string;
  generatedAt: string;
  entries: Array<{ id: string; slug: string | null; title: string; group: string; class: string; decision: string; reason: string }>;
};

type ReviewPost = {
  id: string;
  slug: string;
  title: string;
  status: string;
  coverImage: string;
  sourceUrl: string | null;
  sourceName?: string | null;
  publishedAt: string | null;
  summary: string;
  editorial?: {
    aiAssisted: boolean;
    license: string;
    coverRights: string | null;
    factCheckOk: boolean | null;
    factIssues: string[];
    coverSource?: string | null;
    review?: {
      class: string;
      group: string;
      reasons: string[];
      flags: string[];
      decision: string | null;
      verifiedBy: string | null;
      verifiedAt: string | null;
    } | null;
    history?: Array<{ at?: string; action?: string; note?: string; from?: string; to?: string }>;
  };
};

export function FeedReviewCenter({ categories }: { categories: Array<{ id: string; name: string }> }) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [plan, setPlan] = useState<Plan | null>(null);
  const [typed, setTyped] = useState('');
  const [groupKey, setGroupKey] = useState(RECOVERY_GROUPS[0].key);
  const selected = RECOVERY_GROUPS.find((g) => g.key === groupKey) ?? RECOVERY_GROUPS[0];
  const group = selected.value;
  const reportId = selected.reportId;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [filters, setFilters] = useState({ review: 'any', status: 'review', origin: '', source: '', categoryId: '', from: '', to: '' });
  const [posts, setPosts] = useState<ReviewPost[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);

  const loadStats = useCallback(async () => {
    const res = await fetch(`/api/admin/feed/recovery?reportId=${reportId}`);
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      setStats(json.stats);
      setConfirmPhrase(json.confirmPhrase ?? '');
    }
  }, [reportId]);

  const loadPosts = useCallback(async () => {
    const p = new URLSearchParams();
    if (filters.status) p.set('status', filters.status);
    if (filters.review) p.set('review', filters.review);
    if (filters.origin) p.set('origin', filters.origin);
    if (filters.source.trim()) p.set('source', filters.source.trim());
    if (filters.categoryId) p.set('categoryId', filters.categoryId);
    if (filters.from) p.set('from', new Date(filters.from).toISOString());
    if (filters.to) p.set('to', new Date(`${filters.to}T23:59:59`).toISOString());
    const res = await fetch(`/api/admin/feed?${p.toString()}`);
    const json = await res.json().catch(() => ({}));
    if (res.ok) setPosts(json.posts ?? []);
    else setError(json.error ?? 'Liste alınamadı');
  }, [filters]);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);
  useEffect(() => {
    void loadPosts();
  }, [loadPosts]);

  async function post(body: Record<string, unknown>) {
    const res = await fetch('/api/admin/feed/recovery', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error ?? `İstek başarısız (${res.status})`);
    return json;
  }

  async function runDryRun() {
    setBusy('dry');
    setError(null);
    setInfo(null);
    try {
      const json = await post({ action: 'dry_run', reportId, group: group || undefined });
      setPlan(json.plan);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  function downloadPlan() {
    if (!plan) return;
    const blob = new Blob([JSON.stringify(plan, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `feed-recovery-dry-run-${plan.generatedAt.slice(0, 19)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async function apply() {
    if (!plan || typed !== confirmPhrase) return;
    setBusy('apply');
    setError(null);
    let applied = 0;
    let conflicts = 0;
    try {
      let hash = plan.planHash;
      // Zaman bütçesi dolarsa: yeni dry-run → kalan kesin küme → devam (idempotent)
      for (let round = 0; round < 20; round++) {
        const json = await post({ action: 'apply', reportId, group: group || undefined, planHash: hash, confirm: typed });
        applied += json.result.applied;
        conflicts += json.result.conflicts.length;
        setInfo(`İşleniyor: ${applied} haber incelemeye alındı, ${conflicts} çakışma (ayrı incelemeye bırakıldı)…`);
        if (json.result.done) break;
        const next = await post({ action: 'dry_run', reportId, group: group || undefined });
        setPlan(next.plan);
        if (!next.plan.counts.unpublish) break;
        hash = next.plan.planHash;
      }
      setInfo(`Tamamlandı: ${applied} haber yayından kaldırılıp incelemeye alındı; ${conflicts} çakışma ayrı incelemede.`);
      setTyped('');
      await Promise.all([loadStats(), loadPosts(), runDryRun()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  const sources = useMemo(
    () => [...new Set(posts.map((p) => p.sourceName).filter((s): s is string => Boolean(s)))].sort(),
    [posts]
  );

  return (
    <section className="space-y-4 rounded-xl border border-border bg-card/40 p-4 sm:p-5" data-testid="feed-review-center">
      <div>
        <h2 className="text-lg font-bold text-foreground">Editoryal inceleme merkezi</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Rapordaki haberler: kaynak doğrulama → olgu kontrolü → görsel hakları → özgünlük → güncellik → editör onayı.
          AI bir haberin doğruluğuna tek başına karar vermez; yeniden yayın yalnızca kontrol listesiyle.
        </p>
      </div>

      {error && <div className="rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">{error}</div>}
      {info && <div className="rounded-lg border border-emerald-400/60 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-200">{info}</div>}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Rapordaki haber', value: stats?.manifestCount },
          { label: 'İncelemede', value: stats?.inReview },
          { label: 'Doğrulanıp yeniden yayında', value: stats?.republished },
          { label: 'Arşivde', value: stats?.archived }
        ].map((k) => (
          <div key={k.label} className="rounded-lg border border-border bg-background p-3">
            <p className="text-xs text-muted-foreground">{k.label}</p>
            <p className="text-xl font-bold tabular-nums">{k.value ?? '—'}</p>
          </div>
        ))}
      </div>

      <div className="space-y-3 rounded-lg border border-border bg-background p-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex min-w-0 max-w-full items-center gap-2 text-sm">
            <span>Grup</span>
            <select
              className="min-w-0 max-w-full truncate rounded border border-border bg-background px-2 py-1"
              value={groupKey}
              data-testid="recovery-group"
              onChange={(e) => {
                setGroupKey(e.target.value);
                setPlan(null);
                setTyped('');
              }}
            >
              {RECOVERY_GROUPS.map((g) => (
                <option key={g.key} value={g.key}>
                  {g.label}
                </option>
              ))}
            </select>
          </label>
          <Button type="button" size="sm" onClick={runDryRun} disabled={busy !== null} data-testid="recovery-dry-run">
            {busy === 'dry' ? 'Hesaplanıyor…' : 'Dry-run (yazma yok)'}
          </Button>
          {plan && (
            <Button type="button" size="sm" variant="outline" onClick={downloadPlan}>
              Dry-run raporunu indir (JSON)
            </Button>
          )}
        </div>
        {plan && (
          <div className="space-y-2 text-sm" data-testid="recovery-plan">
            <p className="text-muted-foreground">
              Kesin küme: {plan.total} benzersiz ID · plan özeti <code className="break-all text-xs">{plan.planHash.slice(0, 16)}…</code>
            </p>
            <ul className="grid gap-1 sm:grid-cols-2">
              {Object.entries(plan.counts).map(([k, v]) => (
                <li key={k} className="flex justify-between gap-2 rounded border border-border px-2 py-1">
                  <span>{DECISION_LABEL[k] ?? k}</span>
                  <span className="font-semibold tabular-nums">{v}</span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">
              Gruplar:{' '}
              {Object.entries(plan.byGroup)
                .map(([g, c]) => `${g} → ${Object.entries(c).map(([d, n]) => `${d} ${n}`).join(', ')}`)
                .join(' · ')}
            </p>
            {plan.entries.some((e) => e.decision === 'separate_review') && (
              <details>
                <summary className="cursor-pointer text-xs font-semibold">Ayrı incelemeye kalanlar</summary>
                <ul className="mt-1 max-h-48 space-y-1 overflow-auto text-xs">
                  {plan.entries
                    .filter((e) => e.decision === 'separate_review')
                    .map((e) => (
                      <li key={e.id}>
                        {e.title} — <span className="text-muted-foreground">{e.reason}</span>
                      </li>
                    ))}
                </ul>
              </details>
            )}
            {plan.counts.unpublish > 0 && (
              <div className="space-y-2 rounded border border-amber-400/60 p-2">
                <label className="block text-xs font-semibold" htmlFor="recovery-confirm">
                  {plan.counts.unpublish} haberi yayından kaldırıp incelemeye almak için yazın: <code>{confirmPhrase}</code>
                </label>
                <input
                  id="recovery-confirm"
                  className="h-10 w-full rounded-md border border-border bg-background px-2 text-base sm:text-sm"
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  autoComplete="off"
                />
                <Button type="button" size="sm" variant="destructive" disabled={typed !== confirmPhrase || busy !== null} onClick={apply}>
                  {busy === 'apply' ? 'Uygulanıyor…' : 'Uygula (silme yok, geri alınabilir)'}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4" role="group" aria-label="İnceleme filtreleri">
        <select aria-label="İnceleme sınıfı" className="h-10 rounded-md border border-border bg-background px-2 text-sm" value={filters.review} onChange={(e) => setFilters((f) => ({ ...f, review: e.target.value }))}>
          {REVIEW_FILTERS.map((f) => (
            <option key={f.value} value={f.value}>{f.label}</option>
          ))}
          <option value="">Tüm haberler (sınıf filtresi yok)</option>
        </select>
        <select aria-label="Durum" className="h-10 rounded-md border border-border bg-background px-2 text-sm" value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}>
          <option value="review">İncelemede</option>
          <option value="published">Yayında</option>
          <option value="archived">Arşivde</option>
          <option value="">Tüm durumlar</option>
        </select>
        <select aria-label="Oluşturma" className="h-10 rounded-md border border-border bg-background px-2 text-sm" value={filters.origin} onChange={(e) => setFilters((f) => ({ ...f, origin: e.target.value }))}>
          <option value="">AI + manuel</option>
          <option value="ai">AI tarafından oluşturulmuş</option>
          <option value="manual">Manuel oluşturulmuş</option>
        </select>
        <select aria-label="Kategori" className="h-10 rounded-md border border-border bg-background px-2 text-sm" value={filters.categoryId} onChange={(e) => setFilters((f) => ({ ...f, categoryId: e.target.value }))}>
          <option value="">Tüm kategoriler</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        <input aria-label="Kaynak" list="review-sources" placeholder="Kaynak adı (ör. Billboard)" className="h-10 rounded-md border border-border bg-background px-2 text-base sm:text-sm" value={filters.source} onChange={(e) => setFilters((f) => ({ ...f, source: e.target.value }))} />
        <datalist id="review-sources">
          {sources.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
        <input aria-label="Başlangıç tarihi" type="date" className="h-10 rounded-md border border-border bg-background px-2 text-sm" value={filters.from} onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))} />
        <input aria-label="Bitiş tarihi" type="date" className="h-10 rounded-md border border-border bg-background px-2 text-sm" value={filters.to} onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))} />
      </div>

      <ul className="space-y-2" data-testid="review-list">
        {posts.length === 0 && <li className="text-sm text-muted-foreground">Bu filtrede haber yok.</li>}
        {posts.map((p) => (
          <ReviewRow
            key={p.id}
            post={p}
            open={openId === p.id}
            onToggle={() => setOpenId((v) => (v === p.id ? null : p.id))}
            onDone={async (msg) => {
              setInfo(msg);
              await Promise.all([loadPosts(), loadStats()]);
            }}
            onError={setError}
            submit={post}
          />
        ))}
      </ul>
    </section>
  );
}

function ReviewRow({
  post,
  open,
  onToggle,
  onDone,
  onError,
  submit
}: {
  post: ReviewPost;
  open: boolean;
  onToggle: () => void;
  onDone: (msg: string) => Promise<void>;
  onError: (msg: string) => void;
  submit: (body: Record<string, unknown>) => Promise<Record<string, unknown>>;
}) {
  const [checks, setChecks] = useState<Partial<Record<RecoveryCheck, boolean>>>({});
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const review = post.editorial?.review;
  const allChecked = RECOVERY_CHECKS.every((k) => checks[k]);

  async function decide(decision: 'republish' | 'archive' | 'note') {
    setBusy(true);
    try {
      await submit({ action: 'decide', postId: post.id, decision, checks, note });
      setNote('');
      setChecks({});
      await onDone(decision === 'republish' ? 'Haber doğrulandı ve eski adresiyle yeniden yayında.' : decision === 'archive' ? 'Haber arşivlendi (silinmedi).' : 'Not eklendi.');
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="rounded-lg border border-border bg-background">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full min-h-11 items-start justify-between gap-3 p-3 text-left">
        <span className="min-w-0">
          <span className="block break-words font-semibold">{post.title}</span>
          <span className="mt-1 flex flex-wrap gap-1 text-xs text-muted-foreground">
            <span>{post.status}</span>
            {review?.class && <span className="rounded border border-border px-1">{CLASS_LABEL[review.class] ?? review.class}</span>}
            {post.editorial?.aiAssisted && <span className="rounded border border-border px-1">AI</span>}
            {post.sourceName && <span>{post.sourceName}</span>}
            {post.publishedAt && <span>{new Date(post.publishedAt).toLocaleDateString('tr-TR')}</span>}
          </span>
        </span>
        <span aria-hidden className="text-muted-foreground">{open ? '−' : '+'}</span>
      </button>
      {open && (
        <div className="space-y-3 border-t border-border p-3 text-sm">
          <div className="grid gap-2 md:grid-cols-2">
            <div>
              <p className="text-xs font-semibold">Orijinal kaynak</p>
              {post.sourceUrl ? (
                <a className="break-all underline" href={post.sourceUrl} target="_blank" rel="noopener noreferrer nofollow">{post.sourceUrl}</a>
              ) : (
                <p className="text-muted-foreground">Kaynak URL yok — doğrulanamaz</p>
              )}
              <p className="mt-2 text-xs font-semibold">Görsel</p>
              <p className="text-xs text-muted-foreground">
                Kaynak: {post.editorial?.coverSource ?? 'bilinmiyor'} · hak: {post.editorial?.coverRights ?? 'doğrulanmadı'}
              </p>
            </div>
            <div>
              <p className="text-xs font-semibold">Olgu kontrolü / rapor işaretleri</p>
              <p className="text-xs text-muted-foreground">
                {[...(review?.reasons ?? []), ...(review?.flags ?? [])].join(', ') || '—'}
              </p>
              {(post.editorial?.factIssues ?? []).length > 0 && (
                <ul className="mt-1 list-disc pl-4 text-xs">{post.editorial!.factIssues.map((i) => <li key={i}>{i}</li>)}</ul>
              )}
            </div>
          </div>
          <div>
            <p className="text-xs font-semibold">AI haber metni (özet)</p>
            <p className="text-muted-foreground">{post.summary}</p>
            <Link className="text-xs underline" href={adminHref(`/feed/${post.id}`)}>Tam metni düzenle</Link>
          </div>
          {(post.editorial?.history ?? []).length > 0 && (
            <details>
              <summary className="cursor-pointer text-xs font-semibold">Editoryal geçmiş</summary>
              <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                {post.editorial!.history!.map((h, i) => (
                  <li key={i}>{h.at?.slice(0, 16).replace('T', ' ')} · {h.action} {h.from ? `${h.from}→${h.to}` : ''} {h.note ?? ''}</li>
                ))}
              </ul>
            </details>
          )}
          {review && !review.verifiedBy && (
            <fieldset className="space-y-2 rounded border border-border p-2">
              <legend className="px-1 text-xs font-semibold">İnceleme kararı</legend>
              {RECOVERY_CHECKS.map((k) => (
                <label key={k} className="flex min-h-11 items-start gap-2 text-xs">
                  <input type="checkbox" className="mt-0.5 size-4" checked={Boolean(checks[k])} onChange={(e) => setChecks((c) => ({ ...c, [k]: e.target.checked }))} />
                  <span>{RECOVERY_CHECK_LABELS[k]}</span>
                </label>
              ))}
              <textarea
                aria-label="Doğrulama / karar notu"
                className="min-h-20 w-full rounded-md border border-border bg-background p-2 text-base sm:text-sm"
                placeholder="Hangi kaynakla doğrulandı / neden arşivleniyor"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" disabled={busy || !allChecked || note.trim().length < 15} onClick={() => decide('republish')}>
                  Doğrulandı — yeniden yayınla
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={busy || note.trim().length < 5} onClick={() => decide('archive')}>
                  Arşivle
                </Button>
                <Button type="button" size="sm" variant="ghost" disabled={busy || note.trim().length < 3} onClick={() => decide('note')}>
                  Not ekle (incelemede kalsın)
                </Button>
              </div>
            </fieldset>
          )}
          {review?.verifiedBy && <p className="text-xs text-muted-foreground">Doğrulandı: {review.verifiedAt?.slice(0, 16).replace('T', ' ')}</p>}
        </div>
      )}
    </li>
  );
}
