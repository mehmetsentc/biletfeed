'use client';

/**
 * GÖREV 03 — Finansal kontrol merkezi bölümü. AdminFinanceQueuePanel'in
 * içinde çizilir (ayrı panel değildir); veri aynı /api/admin/finance
 * yanıtından gelir. Yalnızca gerçek veri; kişisel veri yok.
 */
import { useState } from 'react';
import { SAFE_FORM_PROPS } from '@/lib/forms/safe-form';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

export type FinanceFilterValues = Partial<
  Record<
    | 'from'
    | 'to'
    | 'eventId'
    | 'organizerId'
    | 'orderStatus'
    | 'paymentStatus'
    | 'refundStatus'
    | 'reconStatus'
    | 'provider'
    | 'txId',
    string
  >
>;

type Amount = { count: number; amountMinor: number };

export type ControlMetrics = {
  window: { from: string; to: string };
  verifiedCaptures: Amount;
  succeededRefunds: Amount;
  netCustomerCollectionMinor: number;
  pendingRefunds: Amount;
  uncertainRefunds: Amount;
  refundRequiredOrders: number;
  paidWithoutTickets: number;
  reconciliationDifferences: { open: number; critical: number; warning: number; info: number };
  successfulReconciliations: number;
  lastSuccessfulReconciliation: { at: string | null; mode: string; scope: string } | null;
};

export type Finding = {
  id: string;
  type: string;
  label: string;
  severity: 'info' | 'warning' | 'critical';
  status: string;
  orderRef: string | null;
  event: string | null;
  providerPaymentId: string | null;
  providerTxId: string | null;
  businessDate: string | null;
  expectedMinor: number | null;
  actualMinor: number | null;
  occurrences: number;
  lastSeenAt: string;
  evidenceRef: string | null;
};

export type ReconRun = {
  id: string;
  mode: string;
  scopeKey: string;
  status: string;
  trigger: string;
  startedAt: string;
  finishedAt: string | null;
  pagesFetched: number;
  transactionsSeen: number;
  findingsCount: number;
  errorCode: string | null;
};

const REPAIRABLE = new Set([
  'refund_unknown_confirmed_at_provider',
  'lost_callback',
  'capture_missing',
  'capture_on_cancelled_order'
]);

/** Kuruş → ₺ (tam sayıdan; işaret korunur) */
export const formatMinorTry = (minor: number) => {
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(minor));
  return `${sign}₺${Math.floor(abs / 100).toLocaleString('tr-TR')},${String(abs % 100).padStart(2, '0')}`;
};
const when = (s: string | null) => (s ? new Date(s).toLocaleString('tr-TR') : '—');

const SEVERITY_VARIANT = { critical: 'destructive', warning: 'warning', info: 'secondary' } as const;
const SEVERITY_LABEL = { critical: 'Kritik', warning: 'Uyarı', info: 'Bilgi' } as const;
const FINDING_STATUS_LABEL: Record<string, string> = {
  open: 'Açık',
  acknowledged: 'İnceleniyor',
  resolved: 'Çözüldü',
  ignored: 'Yok sayıldı'
};
const RUN_STATUS_VARIANT: Record<string, 'success' | 'warning' | 'destructive' | 'secondary'> = {
  succeeded: 'success',
  partial: 'warning',
  running: 'secondary',
  failed: 'destructive',
  aborted: 'secondary'
};

const FILTER_FIELDS: Array<{ key: keyof FinanceFilterValues; label: string; type?: string; options?: string[] }> = [
  { key: 'from', label: 'Başlangıç', type: 'date' },
  { key: 'to', label: 'Bitiş', type: 'date' },
  { key: 'eventId', label: 'Etkinlik ID' },
  { key: 'organizerId', label: 'Organizatör ID' },
  { key: 'orderStatus', label: 'Sipariş durumu', options: ['pending', 'paid', 'cancelled', 'refunded'] },
  {
    key: 'paymentStatus',
    label: 'Tahsilat durumu',
    options: ['captured', 'fulfilled', 'refund_required', 'manual_review', 'refunded', 'resolved']
  },
  {
    key: 'refundStatus',
    label: 'İade durumu',
    options: ['pending', 'processing', 'succeeded', 'failed', 'unknown', 'manual_review']
  },
  { key: 'reconStatus', label: 'Mutabakat durumu', options: ['open', 'acknowledged', 'resolved', 'ignored'] },
  { key: 'provider', label: 'Sağlayıcı', options: ['iyzico', 'tosla', 'mock'] },
  { key: 'txId', label: 'İşlem / ödeme no' }
];

export function FinanceControlCenter(props: {
  metrics: ControlMetrics;
  findings: Finding[];
  runs: ReconRun[];
  repairEnabled: boolean;
  cronMode: string;
  filters: FinanceFilterValues;
  busy: string | null;
  onFilters: (f: FinanceFilterValues) => void;
  onPost: (url: string, body: unknown, key: string) => Promise<void>;
}) {
  const { metrics: m } = props;
  const [draft, setDraft] = useState<FinanceFilterValues>(props.filters);
  const [runMode, setRunMode] = useState<'dry_run' | 'reconciliation'>('dry_run');
  const [scopeType, setScopeType] = useState<'daily' | 'range' | 'order' | 'payment' | 'refund'>('daily');
  const [scopeValue, setScopeValue] = useState({ from: '', to: '', id: '' });

  const tiles: Array<[string, string, string?]> = [
    ['Doğrulanmış tahsilat', formatMinorTry(m.verifiedCaptures.amountMinor), `${m.verifiedCaptures.count} işlem`],
    ['Başarılı iade', formatMinorTry(m.succeededRefunds.amountMinor), `${m.succeededRefunds.count} iade`],
    ['Net müşteri tahsilatı', formatMinorTry(m.netCustomerCollectionMinor), 'Kâr / ödeme / banka neti değildir'],
    ['Bekleyen iade', formatMinorTry(m.pendingRefunds.amountMinor), `${m.pendingRefunds.count} iade`],
    ['Sonucu belirsiz iade', formatMinorTry(m.uncertainRefunds.amountMinor), `${m.uncertainRefunds.count} iade`],
    ['İade gerektiren sipariş', String(m.refundRequiredOrders)],
    ['Ödendi, bilet yok', String(m.paidWithoutTickets)],
    [
      'Mutabakat farkı (açık)',
      String(m.reconciliationDifferences.open),
      `kritik ${m.reconciliationDifferences.critical} · uyarı ${m.reconciliationDifferences.warning} · bilgi ${m.reconciliationDifferences.info}`
    ],
    ['Başarılı mutabakat', String(m.successfulReconciliations), 'seçili dönemde'],
    [
      'Son başarılı mutabakat',
      m.lastSuccessfulReconciliation?.at ? when(m.lastSuccessfulReconciliation.at) : 'Henüz yok',
      m.lastSuccessfulReconciliation ? `${m.lastSuccessfulReconciliation.mode} · ${m.lastSuccessfulReconciliation.scope}` : undefined
    ]
  ];

  function startRun() {
    const scope =
      scopeType === 'daily'
        ? { type: 'daily' }
        : scopeType === 'range'
          ? { type: 'range', from: scopeValue.from, to: scopeValue.to }
          : scopeType === 'order'
            ? { type: 'order', orderId: scopeValue.id.trim() }
            : scopeType === 'payment'
              ? { type: 'payment', paymentId: scopeValue.id.trim() }
              : { type: 'refund', refundId: scopeValue.id.trim() };
    if (
      runMode === 'reconciliation' &&
      !window.confirm('Mutabakat bulguları finansal inceleme kuyruğuna yazılacak. Para hareketi yapılmaz. Devam?')
    ) {
      return;
    }
    return props.onPost('/api/admin/finance/reconciliation', { mode: runMode, scope }, 'recon-run');
  }

  function findingAction(f: Finding, action: 'acknowledged' | 'resolved' | 'ignored' | 'repair') {
    const url = `/api/admin/finance/reconciliation/findings/${f.id}`;
    if (action === 'repair') {
      const ok = window.confirm(
        'Doğrulanmış düzeltme: sağlayıcıdan yeniden sorgulanır; doğrulanırsa kayıt düzeltilir. Para hareketi yapılmaz. Devam?'
      );
      if (!ok) return;
      const note = window.prompt('Açıklama (en az 5 karakter)');
      if (!note || note.trim().length < 5) return;
      return props.onPost(url, { action: 'repair', note }, f.id);
    }
    let evidenceRef: string | undefined;
    if (action === 'resolved') {
      evidenceRef =
        window.prompt('Kanıt referansı (sağlayıcı işlem no veya yetkili finansal belge no — zorunlu)')?.trim() || undefined;
      if (!evidenceRef || evidenceRef.length < 4) return;
    }
    const note = window.prompt('Açıklama (en az 5 karakter)');
    if (!note || note.trim().length < 5) return;
    return props.onPost(url, { action: 'status', status: action, note, evidenceRef }, f.id);
  }

  const input = 'h-9 rounded-md border border-input bg-background px-2 text-sm';

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">Finansal kontrol merkezi</h2>
        <p className="text-xs text-muted-foreground">
          Dönem: {when(m.window.from)} – {when(m.window.to)} · otomatik mutabakat modu: {props.cronMode}
        </p>
      </div>

      <form
        {...SAFE_FORM_PROPS}
        className="grid grid-cols-2 gap-2 md:grid-cols-5"
        onSubmit={(e) => {
          e.preventDefault();
          props.onFilters(Object.fromEntries(Object.entries(draft).filter(([, v]) => v)));
        }}
      >
        {FILTER_FIELDS.map((f) => (
          <label key={f.key} className="flex flex-col gap-1 text-xs text-muted-foreground">
            {f.label}
            {f.options ? (
              <select
                className={input}
                value={draft[f.key] ?? ''}
                onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}
              >
                <option value="">Tümü</option>
                {f.options.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            ) : (
              <input
                className={input}
                type={f.type ?? 'text'}
                value={draft[f.key] ?? ''}
                onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}
              />
            )}
          </label>
        ))}
        <div className="col-span-2 flex items-end gap-2 md:col-span-5">
          <Button type="submit" size="sm">
            Filtrele
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setDraft({});
              props.onFilters({});
            }}
          >
            Temizle
          </Button>
        </div>
      </form>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {tiles.map(([label, value, sub]) => (
          <div key={label} className="rounded-lg border p-3">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="text-lg font-semibold">{value}</p>
            {sub ? <p className="text-[11px] text-muted-foreground">{sub}</p> : null}
          </div>
        ))}
      </div>

      <div className="space-y-2 rounded-lg border p-3">
        <h3 className="font-semibold">Sağlayıcı mutabakatı çalıştır</h3>
        <div className="flex flex-wrap items-end gap-2">
          <select className={input} value={runMode} onChange={(e) => setRunMode(e.target.value as typeof runMode)}>
            <option value="dry_run">Deneme (yalnızca rapor)</option>
            <option value="reconciliation">Mutabakat (bulgu kaydet)</option>
          </select>
          <select className={input} value={scopeType} onChange={(e) => setScopeType(e.target.value as typeof scopeType)}>
            <option value="daily">Günlük (son 3 gün)</option>
            <option value="range">Tarih aralığı</option>
            <option value="order">Sipariş</option>
            <option value="payment">Ödeme no</option>
            <option value="refund">İade</option>
          </select>
          {scopeType === 'range' ? (
            <>
              <input className={input} type="date" value={scopeValue.from} onChange={(e) => setScopeValue({ ...scopeValue, from: e.target.value })} />
              <input className={input} type="date" value={scopeValue.to} onChange={(e) => setScopeValue({ ...scopeValue, to: e.target.value })} />
            </>
          ) : scopeType !== 'daily' ? (
            <input
              className={input}
              placeholder={scopeType === 'payment' ? 'iyzico ödeme no' : 'Kayıt ID (UUID)'}
              value={scopeValue.id}
              onChange={(e) => setScopeValue({ ...scopeValue, id: e.target.value })}
            />
          ) : null}
          <Button size="sm" disabled={props.busy === 'recon-run'} onClick={() => void startRun()}>
            {props.busy === 'recon-run' ? 'Çalışıyor…' : 'Çalıştır'}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Mutabakat hiçbir zaman iade/iptal isteği göndermez ve geçmiş kayıtları kendiliğinden düzeltmez.
        </p>
      </div>

      <div className="space-y-2">
        <h3 className="font-semibold">Mutabakat bulguları</h3>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/50 text-left">
              <tr>
                <th className="p-3">Önem</th>
                <th className="p-3">Bulgu</th>
                <th className="p-3">Sipariş</th>
                <th className="p-3">Ödeme / işlem</th>
                <th className="p-3">Beklenen / Sağlayıcı</th>
                <th className="p-3">Son görülme</th>
                <th className="p-3">Durum</th>
                <th className="p-3">İşlem</th>
              </tr>
            </thead>
            <tbody>
              {props.findings.map((f) => (
                <tr key={f.id} className="border-b last:border-0">
                  <td className="p-3">
                    <Badge variant={SEVERITY_VARIANT[f.severity]}>{SEVERITY_LABEL[f.severity]}</Badge>
                  </td>
                  <td className="p-3">
                    <div>{f.label}</div>
                    <div className="text-xs text-muted-foreground">
                      {f.businessDate ?? ''}
                      {f.occurrences > 1 ? ` · ×${f.occurrences}` : ''}
                    </div>
                  </td>
                  <td className="p-3">
                    <span className="font-mono text-xs">{f.orderRef ?? '—'}</span>
                    <div className="max-w-[160px] truncate text-xs text-muted-foreground">{f.event ?? ''}</div>
                  </td>
                  <td className="p-3 font-mono text-xs">
                    {f.providerPaymentId ?? '—'}
                    {f.providerTxId ? <div className="text-muted-foreground">{f.providerTxId}</div> : null}
                  </td>
                  <td className="p-3 whitespace-nowrap text-xs">
                    {f.expectedMinor != null ? formatMinorTry(f.expectedMinor) : '—'} /{' '}
                    {f.actualMinor != null ? formatMinorTry(f.actualMinor) : '—'}
                  </td>
                  <td className="p-3 whitespace-nowrap text-xs text-muted-foreground">{when(f.lastSeenAt)}</td>
                  <td className="p-3 text-xs">
                    {FINDING_STATUS_LABEL[f.status] ?? f.status}
                    {f.evidenceRef ? <div className="font-mono text-muted-foreground">{f.evidenceRef}</div> : null}
                  </td>
                  <td className="p-3">
                    {f.status === 'open' || f.status === 'acknowledged' ? (
                      <div className="flex flex-wrap gap-1">
                        {f.status === 'open' ? (
                          <Button size="sm" variant="outline" className="h-8 text-xs" disabled={props.busy === f.id} onClick={() => void findingAction(f, 'acknowledged')}>
                            İnceleniyor
                          </Button>
                        ) : null}
                        {props.repairEnabled && REPAIRABLE.has(f.type) ? (
                          <Button size="sm" className="h-8 text-xs" disabled={props.busy === f.id} onClick={() => void findingAction(f, 'repair')}>
                            Doğrula ve düzelt
                          </Button>
                        ) : null}
                        <Button size="sm" variant="outline" className="h-8 text-xs" disabled={props.busy === f.id} onClick={() => void findingAction(f, 'resolved')}>
                          Kanıtla çöz
                        </Button>
                        <Button size="sm" variant="ghost" className="h-8 text-xs" disabled={props.busy === f.id} onClick={() => void findingAction(f, 'ignored')}>
                          Yok say
                        </Button>
                      </div>
                    ) : null}
                  </td>
                </tr>
              ))}
              {props.findings.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-4 text-center text-muted-foreground">
                    Açık mutabakat bulgusu yok
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>

      <div className="space-y-2">
        <h3 className="font-semibold">Mutabakat çalıştırmaları</h3>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/50 text-left">
              <tr>
                <th className="p-3">Başlangıç</th>
                <th className="p-3">Mod</th>
                <th className="p-3">Kapsam</th>
                <th className="p-3">Durum</th>
                <th className="p-3">Sayfa / işlem</th>
                <th className="p-3">Bulgu</th>
              </tr>
            </thead>
            <tbody>
              {props.runs.map((r) => (
                <tr key={r.id} className="border-b last:border-0">
                  <td className="p-3 whitespace-nowrap text-xs text-muted-foreground">{when(r.startedAt)}</td>
                  <td className="p-3 text-xs">
                    {r.mode} · {r.trigger}
                  </td>
                  <td className="p-3 font-mono text-xs">{r.scopeKey}</td>
                  <td className="p-3">
                    <Badge variant={RUN_STATUS_VARIANT[r.status] ?? 'secondary'}>{r.status}</Badge>
                    {r.errorCode ? <div className="text-xs text-muted-foreground">{r.errorCode}</div> : null}
                  </td>
                  <td className="p-3 text-xs">
                    {r.pagesFetched} / {r.transactionsSeen}
                  </td>
                  <td className="p-3 text-xs">{r.findingsCount}</td>
                </tr>
              ))}
              {props.runs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-4 text-center text-muted-foreground">
                    Henüz mutabakat çalıştırılmadı
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
