'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { adminHref } from '@/lib/config/domain';
import { cn } from '@/lib/utils';

type License = 'owned' | 'licensed' | 'press_release' | 'facts_only' | 'unverified' | 'not_permitted';

type Source = {
  id: string;
  name: string;
  url: string;
  kind: 'internal' | 'rss' | 'search';
  lang: string;
  license: License;
  active: boolean;
  note: string;
  categories: string[];
  overridden: boolean;
  rights?: Record<string, boolean | number | null>;
  changedBy?: string;
  changedAt?: string;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
  lastFetchCount: number | null;
};

type Stats = {
  collected: number;
  rejected: number;
  duplicates: number;
  failed: number;
  drafts: number;
  published: number;
  avgCostUsd: number | null;
};

type LedgerDay = {
  date: string;
  calls: number;
  failures: number;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number;
  usageUnknown: number;
  budgetBlocked: number;
  discovered: number;
  prefilterRejected: number;
  aiRejected: number;
  duplicates: number;
  drafts: number;
  published: number;
  reprocessed: number;
  pipelineFailed: number;
  lastModel?: string;
};

type Payload = {
  sources: Source[];
  stats: Record<string, Stats>;
  licenses: Array<{ id: License; label: string }>;
  rights?: Array<{ id: string; label: string }>;
  budget: { ok: boolean; reason: string | null; daySpentUsd: number; monthSpentUsd: number } | null;
  budgets: { daily: number; monthly: number };
  ledger: LedgerDay[];
  autoPublish: { enabled: boolean; reason: string };
  writesBlocked: boolean;
};

type RunReport = {
  fetched: number;
  inScope: number;
  uncertain: number;
  outOfScope: number;
  duplicates: number;
  updates: number;
  enqueued: number;
  signalOnly: boolean;
  error: string | null;
  sample: Array<{ title: string; url: string; verdict: string; relation: string }>;
};

const LICENSE_TONE: Record<License, string> = {
  owned: 'bg-[#D9F61A] text-black',
  licensed: 'bg-emerald-600 text-white',
  press_release: 'bg-emerald-600/80 text-white',
  facts_only: 'bg-sky-700 text-white',
  unverified: 'bg-muted text-foreground',
  not_permitted: 'bg-red-600 text-white'
};

function fmtDate(v: string | null | undefined): string {
  if (!v) return '—';
  return new Date(v).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' });
}

function usd(micro: number): string {
  return `$${(micro / 1_000_000).toFixed(4)}`;
}

export function FeedSourcesCenter() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [reports, setReports] = useState<Record<string, { mode: string; report: RunReport }>>({});
  const [errorsFor, setErrorsFor] = useState<Record<string, Array<{ id: string; sourceTitle: string; status: string; errorMessage: string | null }>>>({});
  const [newSource, setNewSource] = useState({ name: '', url: '', lang: 'tr' as 'tr' | 'en' });

  const load = useCallback(async () => {
    const res = await fetch('/api/admin/feed/sources', { cache: 'no-store' });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error ?? `HTTP ${res.status}`);
      return;
    }
    setData(json as Payload);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function post(body: Record<string, unknown>, key: string) {
    setBusy(key);
    setError(null);
    try {
      const res = await fetch('/api/admin/feed/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? `HTTP ${res.status}`);
        return null;
      }
      return json;
    } finally {
      setBusy(null);
    }
  }

  async function update(source: Source, patch: { active?: boolean; license?: License }) {
    let note: string | undefined;
    if (patch.license && ['licensed', 'press_release', 'facts_only'].includes(patch.license)) {
      note = window.prompt('İzin gerekçesi (sözleşme / kullanım koşulu referansı, en az 15 karakter):') ?? undefined;
      if (!note) return;
    }
    if (patch.active && source.license === 'unverified') {
      if (!window.confirm('Bu kaynağın izni değerlendirilmedi. Yalnızca SİNYAL olarak açılır (başlık + bağlantı kuyruğa düşer, otomatik AI taslağı üretilmez). Devam?')) return;
    }
    const ok = await post({ action: 'update', id: source.id, ...patch, ...(note ? { note } : {}) }, `u:${source.id}`);
    if (ok) await load();
  }

  async function toggleRight(source: Source, right: string, value: boolean) {
    let note: string | undefined;
    if (value) {
      note =
        window.prompt('Bu hakkı açma gerekçesi (sözleşme / kullanım koşulu referansı, en az 15 karakter). Değişiklik denetim kaydına yazılır:') ??
        undefined;
      if (!note) return;
    }
    const ok = await post({ action: 'update', id: source.id, rights: { [right]: value }, ...(note ? { note } : {}) }, `r:${source.id}`);
    if (ok) await load();
  }

  async function run(source: Source, action: 'test' | 'dry_run' | 'enqueue') {
    const json = await post({ action, id: source.id }, `${action}:${source.id}`);
    if (json?.report) {
      setReports((r) => ({ ...r, [source.id]: { mode: json.mode, report: json.report } }));
      if (action === 'enqueue') await load();
    }
  }

  async function showErrors(source: Source) {
    const json = await post({ action: 'errors', id: source.id }, `e:${source.id}`);
    if (json) setErrorsFor((m) => ({ ...m, [source.id]: json.errors ?? [] }));
  }

  async function addSource() {
    const json = await post({ action: 'add', ...newSource, categories: [] }, 'add');
    if (json) {
      setNewSource({ name: '', url: '', lang: 'tr' });
      await load();
    }
  }

  if (!data) {
    return error ? <p className="text-sm text-red-600">{error}</p> : <p className="text-sm text-muted-foreground">Yükleniyor…</p>;
  }

  const today = data.ledger[0];
  const month = data.ledger.reduce((sum, d) => sum + d.costMicroUsd, 0);

  return (
    <div className="space-y-8" data-testid="feed-sources-center">
      <div className="flex flex-wrap gap-3 text-sm">
        <Link href={adminHref('/feed')} className="underline underline-offset-2">← Feed yönetimi</Link>
        <span className={cn('rounded-full px-3 py-0.5 text-xs font-semibold', data.autoPublish.enabled ? 'bg-amber-500 text-black' : 'bg-muted')}>
          Otomatik yayın: {data.autoPublish.enabled ? 'AÇIK' : 'KAPALI'} — {data.autoPublish.reason}
        </span>
        {data.writesBlocked && (
          <span className="rounded-full bg-amber-100 px-3 py-0.5 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            Preview salt okunur: yalnızca test ve dry-run çalışır
          </span>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-amber-400 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
          {error}
        </div>
      )}

      {/* AI maliyet paneli */}
      <section className="space-y-3 rounded-xl border border-border bg-card/40 p-4" data-testid="feed-ai-cost">
        <h2 className="text-lg font-bold">AI kullanımı ve bütçe</h2>
        <p className="text-xs text-muted-foreground">
          Maliyetler bilinen model fiyatlarıyla <strong>tahminidir</strong>; gerçek fatura sağlayıcı panelindedir.
          Bütçe dolduğunda AI çağrısı yapılmaz (öğeler kuyrukta bekler).
        </p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: 'Bugün (tahmini)', value: `$${(data.budget?.daySpentUsd ?? 0).toFixed(4)} / $${data.budgets.daily}` },
            { label: 'Bu ay (tahmini)', value: `$${(data.budget?.monthSpentUsd ?? 0).toFixed(4)} / $${data.budgets.monthly}` },
            { label: 'Durum', value: data.budget?.ok ? 'Bütçe içinde' : `Durduruldu: ${data.budget?.reason ?? 'okunamadı'}` },
            { label: 'Son model', value: today?.lastModel ?? '—' }
          ].map((k) => (
            <div key={k.label} className="rounded-lg border border-border bg-background p-3">
              <p className="text-xs text-muted-foreground">{k.label}</p>
              <p className="mt-1 text-sm font-semibold">{k.value}</p>
            </div>
          ))}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-xs">
            <thead className="text-left text-muted-foreground">
              <tr>
                {['Gün', 'AI çağrı', 'Hata', 'Girdi tk', 'Çıktı tk', 'Tahmini $', 'Bütçe engeli', 'Keşif', 'Ön filtre red', 'AI red', 'Tekrar', 'Taslak', 'Yayın', 'Hat hatası'].map((h) => (
                  <th key={h} className="px-2 py-1 font-medium">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.ledger.map((d) => (
                <tr key={d.date} className="border-t border-border">
                  <td className="px-2 py-1">{d.date}</td>
                  <td className="px-2 py-1">{d.calls}</td>
                  <td className="px-2 py-1">{d.failures}</td>
                  <td className="px-2 py-1">{d.inputTokens.toLocaleString('tr-TR')}</td>
                  <td className="px-2 py-1">{d.outputTokens.toLocaleString('tr-TR')}</td>
                  <td className="px-2 py-1">{usd(d.costMicroUsd)}{d.usageUnknown ? ` (${d.usageUnknown} tahmini token)` : ''}</td>
                  <td className="px-2 py-1">{d.budgetBlocked}</td>
                  <td className="px-2 py-1">{d.discovered}</td>
                  <td className="px-2 py-1">{d.prefilterRejected}</td>
                  <td className="px-2 py-1">{d.aiRejected}</td>
                  <td className="px-2 py-1">{d.duplicates}</td>
                  <td className="px-2 py-1">{d.drafts}</td>
                  <td className="px-2 py-1">{d.published}</td>
                  <td className="px-2 py-1">{d.pipelineFailed}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-muted-foreground">Son 14 gün toplam (tahmini): {usd(month)}</p>
        </div>
      </section>

      {/* Kaynaklar */}
      <section className="space-y-3">
        <h2 className="text-lg font-bold">Kaynaklar</h2>
        <div className="space-y-3">
          {data.sources.map((s) => {
            const st = data.stats[s.id];
            const rep = reports[s.id];
            return (
              <div key={s.id} className="rounded-xl border border-border bg-card/40 p-4" data-testid={`feed-source-${s.id}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{s.name}</span>
                      <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', LICENSE_TONE[s.license])}>
                        {data.licenses.find((l) => l.id === s.license)?.label ?? s.license}
                      </span>
                      <span className={cn('rounded-full px-2 py-0.5 text-[11px]', s.active ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200' : 'bg-muted')}>
                        {s.active ? 'Etkin' : 'Durdurulmuş'}
                      </span>
                      <span className="text-[11px] text-muted-foreground">{s.kind} · {s.lang}</span>
                    </div>
                    <p className="mt-1 break-all text-xs text-muted-foreground">{s.url}</p>
                    <p className="mt-1 text-xs">{s.note}</p>
                    {s.changedBy && (
                      <p className="mt-1 text-[11px] text-muted-foreground">Son değişiklik: {fmtDate(s.changedAt)} · {s.changedBy}</p>
                    )}
                  </div>
                  <div className="grid grid-cols-4 gap-2 text-center text-xs sm:grid-cols-8">
                    {[
                      ['Toplanan', st?.collected ?? 0],
                      ['Reddedilen', st?.rejected ?? 0],
                      ['Tekrar', st?.duplicates ?? 0],
                      ['AI taslak', st?.drafts ?? 0],
                      ['Yayınlanan', st?.published ?? 0],
                      ['Hata', st?.failed ?? 0],
                      ['Ort. maliyet', st?.avgCostUsd != null ? `$${st.avgCostUsd.toFixed(4)}` : '—'],
                      ['Son çekilen', s.lastFetchCount ?? '—']
                    ].map(([label, value]) => (
                      <div key={String(label)} className="rounded-md bg-background px-2 py-1">
                        <p className="text-[10px] text-muted-foreground">{label}</p>
                        <p className="font-semibold">{value}</p>
                      </div>
                    ))}
                  </div>
                </div>
                <p className="mt-2 text-[11px] text-muted-foreground">
                  Son başarı: {fmtDate(s.lastSuccessAt)} · Son hata: {fmtDate(s.lastFailureAt)}
                  {s.lastError ? ` — ${s.lastError}` : ''}
                </p>

                {data.rights && s.rights && (
                  <div className="mt-3 flex flex-wrap gap-1.5" data-testid={`feed-source-rights-${s.id}`} aria-label="Kullanım hakları">
                    {data.rights.map((r) => {
                      const on = s.rights?.[r.id] === true;
                      const locked = s.license === 'owned' || s.license === 'not_permitted';
                      return (
                        <button
                          key={r.id}
                          type="button"
                          disabled={busy !== null || locked}
                          onClick={() => void toggleRight(s, r.id, !on)}
                          aria-pressed={on}
                          title={locked ? 'Bu izin sınıfında haklar sabittir' : on ? 'Hakkı kapat' : 'Hakkı aç (gerekçe gerekir)'}
                          className={cn(
                            'rounded-full border px-2 py-0.5 text-[11px] transition-colors disabled:cursor-not-allowed disabled:opacity-70',
                            on
                              ? 'border-emerald-600 bg-emerald-50 text-emerald-900 dark:border-emerald-500 dark:bg-emerald-950 dark:text-emerald-200'
                              : 'border-border bg-background text-muted-foreground'
                          )}
                        >
                          {on ? '✓ ' : '✕ '}
                          {r.label}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <select
                    className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                    value={s.license}
                    disabled={busy !== null}
                    onChange={(e) => void update(s, { license: e.target.value as License })}
                    aria-label="İzin sınıfı"
                  >
                    {data.licenses.map((l) => (
                      <option key={l.id} value={l.id} disabled={l.id === 'owned' && s.kind !== 'internal'}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                  <Button size="sm" variant="outline" disabled={busy !== null || s.license === 'not_permitted'} onClick={() => void update(s, { active: !s.active })}>
                    {s.active ? 'Durdur' : 'Etkinleştir'}
                  </Button>
                  <Button size="sm" variant="outline" disabled={busy !== null || s.license === 'not_permitted'} onClick={() => void run(s, 'test')} title="Yalnızca çek ve sınıflandır — veritabanına yazmaz">
                    {busy === `test:${s.id}` && <Loader2 className="mr-1 size-3.5 animate-spin" />}Test (fetch-only)
                  </Button>
                  <Button size="sm" variant="outline" disabled={busy !== null || s.license === 'not_permitted'} onClick={() => void run(s, 'dry_run')} title="Çek + tekrar/güncelleme analizi — yazmaz">
                    {busy === `dry_run:${s.id}` && <Loader2 className="mr-1 size-3.5 animate-spin" />}Dry-run
                  </Button>
                  <Button size="sm" variant="outline" disabled={busy !== null || !s.active || data.writesBlocked} onClick={() => void run(s, 'enqueue')} title="Kuyruğa al (AI çağrısı yapılmaz)">
                    {busy === `enqueue:${s.id}` && <Loader2 className="mr-1 size-3.5 animate-spin" />}Kuyruğa al
                  </Button>
                  <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void showErrors(s)}>
                    Hataları göster
                  </Button>
                </div>

                {rep && (
                  <div className="mt-3 rounded-lg border border-border bg-background p-3 text-xs" data-testid={`feed-source-report-${s.id}`}>
                    <p className="font-semibold">
                      {rep.mode === 'fetch_only' ? 'Test (yazma yok)' : rep.mode === 'dry_run' ? 'Dry-run (yazma yok)' : 'Kuyruğa alındı'}:{' '}
                      {rep.report.fetched} çekildi · {rep.report.inScope} kapsamda · {rep.report.uncertain} belirsiz ·{' '}
                      {rep.report.outOfScope} kapsam dışı · {rep.report.duplicates} tekrar · {rep.report.updates} güncelleme ·{' '}
                      {rep.report.enqueued} kuyruğa
                      {rep.report.signalOnly ? ' · yalnızca sinyal (otomatik taslak yok)' : ''}
                    </p>
                    {rep.report.error && <p className="mt-1 text-red-600">{rep.report.error}</p>}
                    <ul className="mt-2 space-y-1">
                      {rep.report.sample.map((it) => (
                        <li key={it.url} className="truncate">
                          <span className="mr-2 rounded bg-muted px-1">{it.verdict}</span>
                          <span className="mr-2 rounded bg-muted px-1">{it.relation}</span>
                          <a href={it.url} target="_blank" rel="noreferrer noopener" className="underline">{it.title}</a>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {errorsFor[s.id] && (
                  <ul className="mt-3 space-y-1 text-xs">
                    {errorsFor[s.id].length === 0 && <li className="text-muted-foreground">Kayıtlı hata yok.</li>}
                    {errorsFor[s.id].map((e) => (
                      <li key={e.id} className="truncate">
                        <span className="mr-2 rounded bg-muted px-1">{e.status}</span>
                        {e.sourceTitle} — {e.errorMessage ?? '—'}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section className="space-y-2 rounded-xl border border-border bg-card/40 p-4">
        <h2 className="text-lg font-bold">Kaynak ekle</h2>
        <p className="text-xs text-muted-foreground">Yeni kaynak “Değerlendirilmedi” ve durdurulmuş olarak eklenir.</p>
        <div className="flex flex-wrap gap-2">
          <input className="h-9 rounded-md border border-border bg-background px-2 text-sm" placeholder="Ad" value={newSource.name} onChange={(e) => setNewSource({ ...newSource, name: e.target.value })} />
          <input className="h-9 min-w-[280px] flex-1 rounded-md border border-border bg-background px-2 text-sm" placeholder="https://… (RSS)" value={newSource.url} onChange={(e) => setNewSource({ ...newSource, url: e.target.value })} />
          <select className="h-9 rounded-md border border-border bg-background px-2 text-sm" value={newSource.lang} onChange={(e) => setNewSource({ ...newSource, lang: e.target.value as 'tr' | 'en' })}>
            <option value="tr">TR</option>
            <option value="en">EN</option>
          </select>
          <Button size="sm" disabled={busy !== null || !newSource.name || !newSource.url} onClick={() => void addSource()}>
            Ekle
          </Button>
        </div>
      </section>
    </div>
  );
}
