'use client';

/**
 * GÖREV 02 — Finansal inceleme kuyruğu (İade işlemleri sayfasının parçası).
 * GÖREV 03 — üstte finansal kontrol merkezi (metrik, filtre, mutabakat).
 * Biletsiz tahsilatlar, açık/sonucu belirsiz iadeler ve özet sayılar.
 * Kişisel veri göstermez; işlemler `orders.refund` yetkisi ister ve audit'e yazılır.
 */
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  FinanceControlCenter,
  formatMinorTry,
  type ControlMetrics,
  type FinanceFilterValues,
  type Finding,
  type ReconRun
} from '@/components/admin/admin-finance-control-center';

type Summary = {
  capturesFulfilled30d: number;
  failedPayments30d: number;
  paidWithoutTickets: number;
  capturesAwaiting: number;
  refundRequired: number;
  manualReview: number;
  refundsPending: number;
  refundsUnknown: number;
  refunds30d: { status: string; count: number; amountMinor: number }[];
  accountingJobs?: Record<string, number>;
};

type AccountingJobRow = {
  id: string;
  kind: 'sale' | 'refund';
  orderRef: string;
  event: string | null;
  orderStatus: string;
  status: string;
  attempts: number;
  reason: string | null;
  lastError: string | null;
  invoiceStep: string | null;
  einvoiceStep: string | null;
  createdAt: string;
};

type Flags = {
  cardRefundKillSwitch: boolean;
  captureRefund: boolean;
  autoRefund: boolean;
  refundV2: boolean;
  multiItemRefund: boolean;
  signatureMode: 'log' | 'enforce';
  reconCronMode?: string;
  reconRepair?: boolean;
};

type CaptureRow = {
  id: string;
  orderRef: string;
  event: string | null;
  orderStatus: string;
  amountMinor: number;
  paymentIdConflict?: boolean;
  status: string;
  reason: string | null;
  attempts: number;
  createdAt: string;
};

type RefundRow = {
  id: string;
  orderRef: string;
  event: string | null;
  amountMinor: number;
  status: string;
  errorCode: string | null;
  ticketCount?: number;
  createdAt: string;
};

type PaidNoTicket = {
  orderId: string;
  orderRef: string;
  event: string | null;
  totalMinor: number;
  paidAt: string | null;
  provider: string | null;
};

type Overview = {
  summary: Summary;
  flags?: Flags;
  paidWithoutTickets: PaidNoTicket[];
  captures: CaptureRow[];
  refunds: RefundRow[];
  recentRefunds: RefundRow[];
  accountingJobs?: AccountingJobRow[];
  control?: ControlMetrics;
  reconciliation?: { findings: Finding[]; runs: ReconRun[] };
};

const JOB_STATUS_LABEL: Record<string, string> = {
  pending: 'Sırada',
  processing: 'İşleniyor',
  failed: 'Hata — yeniden denenecek',
  manual_review: 'Manuel inceleme',
  succeeded: 'Tamam'
};

const STEP_LABEL: Record<string, string> = {
  done: 'tamam',
  skipped: 'atlandı',
  started: 'başladı',
  failed: 'başarısız',
  unknown: 'sonuç bilinmiyor'
};

const STATUS_LABEL: Record<string, string> = {
  captured: 'Bilet bekliyor',
  refund_required: 'İade gerekli',
  manual_review: 'Manuel inceleme',
  pending: 'Beklemede',
  processing: 'İşleniyor',
  unknown: 'Sonuç belirsiz',
  succeeded: 'Başarılı',
  failed: 'Başarısız'
};

/** Kuruş → ₺ gösterimi (tam sayıdan; Float hesap yok) */
const money = formatMinorTry;
const date = (s: string | null) => (s ? new Date(s).toLocaleString('tr-TR') : '—');

function StatusBadge({ status }: { status: string }) {
  const variant =
    status === 'succeeded'
      ? 'success'
      : status === 'failed' || status === 'unknown' || status === 'manual_review'
        ? 'destructive'
        : 'warning';
  return <Badge variant={variant}>{STATUS_LABEL[status] ?? status}</Badge>;
}

export function AdminFinanceQueuePanel() {
  const [data, setData] = useState<Overview | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [filters, setFilters] = useState<FinanceFilterValues>({});

  const load = useCallback(async () => {
    const qs = new URLSearchParams(filters as Record<string, string>).toString();
    const res = await fetch(`/api/admin/finance${qs ? `?${qs}` : ''}`, { credentials: 'same-origin' });
    if (res.ok) setData((await res.json()) as Overview);
    else setMsg('Finansal kuyruk yüklenemedi');
  }, [filters]);

  useEffect(() => {
    void load();
  }, [load]);

  async function post(url: string, body: unknown, key: string) {
    setBusy(key);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(body)
      });
      const out = (await res.json().catch(() => ({}))) as {
        error?: string;
        outcome?: string;
        status?: string;
        mode?: string;
        findingsCount?: number;
        pagesFetched?: number;
        errorCode?: string;
      };
      const run = out.mode && out.status
        ? ` — mutabakat ${out.mode}: ${out.status}, ${out.pagesFetched ?? 0} sayfa, ${out.findingsCount ?? 0} bulgu${out.errorCode ? ` (${out.errorCode})` : ''}`
        : '';
      setMsg(
        res.ok
          ? `Tamam${out.outcome ? ` (${out.outcome})` : ''}${run}`
          : `${out.error ?? 'İşlem başarısız'}${out.outcome ? ` (${out.outcome})` : ''}`
      );
      await load();
    } finally {
      setBusy(null);
    }
  }

  function captureAction(row: CaptureRow, action: 'retry' | 'refund' | 'resolve') {
    const url = `/api/admin/finance/captures/${row.id}`;
    if (action === 'retry') return post(url, { action }, row.id);
    if (action === 'refund') {
      const manual = row.status === 'manual_review';
      const ok = window.confirm(
        `${row.orderRef} için ${money(row.amountMinor)} GERÇEK kart iadesi başlatılacak.` +
          (manual ? '\nBu kayıt manuel incelemede; PSP panelini kontrol ettiğinizden emin olun.' : '') +
          '\nDevam edilsin mi?'
      );
      if (!ok) return;
      const reason = window.prompt('İade nedeni (opsiyonel)') ?? undefined;
      return post(url, { action, reason, confirmManualReview: manual }, row.id);
    }
    const note = window.prompt('Kapatma açıklaması (en az 5 karakter)');
    if (!note || note.trim().length < 5) return;
    const providerReference =
      window.prompt('Para iyzico panelinden iade edildiyse iade işlem numarası (yoksa boş bırakın)')?.trim() || undefined;
    return post(url, { action, note, providerReference }, row.id);
  }

  function resolveRefund(row: RefundRow) {
    const answer = window.prompt(
      'PSP panelinde iadenin sonucunu doğrulayın.\n"basarili" veya "basarisiz" yazın:'
    );
    const outcome =
      answer?.trim().toLowerCase() === 'basarili'
        ? 'succeeded'
        : answer?.trim().toLowerCase() === 'basarisiz'
          ? 'failed'
          : null;
    if (!outcome) return;
    let providerReference: string | undefined;
    if (outcome === 'succeeded') {
      providerReference =
        window.prompt('iyzico panelindeki iade işlem numarası (kanıt, zorunlu)')?.trim() || undefined;
      if (!providerReference || providerReference.length < 4) return;
    }
    const note = window.prompt('Açıklama (en az 5 karakter)');
    if (!note || note.trim().length < 5) return;
    return post(`/api/admin/finance/refunds/${row.id}`, { outcome, note, providerReference }, row.id);
  }

  if (!data) {
    return (
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Finansal inceleme</h2>
        <p className="text-sm text-muted-foreground">{msg ?? 'Yükleniyor…'}</p>
      </section>
    );
  }

  const s = data.summary;
  const tiles: [string, number][] = [
    ['Başarılı tahsilat (30g)', s.capturesFulfilled30d],
    ['Başarısız ödeme (30g)', s.failedPayments30d],
    ['Ödendi, bilet yok', s.paidWithoutTickets],
    ['Bilet bekleyen tahsilat', s.capturesAwaiting],
    ['İade gerekli', s.refundRequired],
    ['Manuel inceleme', s.manualReview],
    ['Bekleyen iade', s.refundsPending],
    ['Sonucu belirsiz iade', s.refundsUnknown],
    ['Muhasebe hatası (fatura)', s.accountingJobs?.failed ?? 0],
    ['Muhasebe manuel inceleme', s.accountingJobs?.manual_review ?? 0]
  ];

  return (
    <div className="space-y-6">
      {msg ? <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">{msg}</p> : null}
      {data.control && data.reconciliation ? (
        <FinanceControlCenter
          metrics={data.control}
          findings={data.reconciliation.findings}
          runs={data.reconciliation.runs}
          repairEnabled={Boolean(data.flags?.reconRepair)}
          cronMode={data.flags?.reconCronMode ?? 'dry_run'}
          filters={filters}
          busy={busy}
          onFilters={setFilters}
          onPost={post}
        />
      ) : null}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Finansal inceleme</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {tiles.map(([label, value]) => (
            <div key={label} className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">{label}</p>
              <p className="text-xl font-semibold">{value}</p>
            </div>
          ))}
        </div>
        {s.refunds30d.length > 0 ? (
          <p className="text-xs text-muted-foreground">
            Son 30 gün iadeler:{' '}
            {s.refunds30d
              .map((r) => `${STATUS_LABEL[r.status] ?? r.status} ${r.count} (${money(r.amountMinor)})`)
              .join(' · ')}
          </p>
        ) : null}
      </section>

      {data.flags ? (
        <p className="text-xs text-muted-foreground">
          Finansal yollar: biletsiz tahsilat iadesi {data.flags.captureRefund ? 'açık' : 'kapalı'} · otomatik iade{' '}
          {data.flags.autoRefund ? 'açık' : 'kapalı'} · iyzico v2 {data.flags.refundV2 ? 'açık' : 'kapalı'} · çok
          kırılımlı iade {data.flags.multiItemRefund ? 'açık' : 'kapalı'} · imza {data.flags.signatureMode}
          {data.flags.cardRefundKillSwitch ? ' · KART İADESİ DURDURULDU' : ''}
          {!data.flags.captureRefund
            ? ' — Biletsiz tahsilatı iyzico panelinden iade edip iade numarasıyla “Not ile kapat”.'
            : ''}
        </p>
      ) : null}

      <section className="space-y-3">
        <h3 className="font-semibold">Biletsiz tahsilatlar</h3>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/50 text-left">
              <tr>
                <th className="p-3">Tarih</th>
                <th className="p-3">Sipariş</th>
                <th className="p-3">Etkinlik</th>
                <th className="p-3">Tutar</th>
                <th className="p-3">Durum</th>
                <th className="p-3">Neden</th>
                <th className="p-3">İşlem</th>
              </tr>
            </thead>
            <tbody>
              {data.captures.map((c) => (
                <tr key={c.id} className="border-b last:border-0">
                  <td className="p-3 whitespace-nowrap text-muted-foreground">{date(c.createdAt)}</td>
                  <td className="p-3 font-mono text-xs">{c.orderRef}</td>
                  <td className="p-3 max-w-[160px] truncate">{c.event ?? '—'}</td>
                  <td className="p-3 font-medium">{money(c.amountMinor)}</td>
                  <td className="p-3">
                    <StatusBadge status={c.status} />
                    {c.paymentIdConflict ? (
                      <Badge variant="destructive" className="ml-1">Ödeme kimliği çakışması</Badge>
                    ) : null}
                    {c.attempts > 0 ? (
                      <span className="ml-1 text-xs text-muted-foreground">×{c.attempts}</span>
                    ) : null}
                  </td>
                  <td className="p-3 text-xs text-muted-foreground">{c.reason ?? '—'}</td>
                  <td className="p-3">
                    <div className="flex flex-wrap gap-1">
                      {c.status === 'captured' ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-xs"
                          disabled={busy === c.id}
                          onClick={() => void captureAction(c, 'retry')}
                        >
                          Yeniden dene
                        </Button>
                      ) : null}
                      {c.status !== 'captured' ? (
                        <>
                          {data.flags?.captureRefund ? (
                            <Button
                              size="sm"
                              className="h-8 text-xs"
                              disabled={busy === c.id}
                              onClick={() => void captureAction(c, 'refund')}
                            >
                              İade et
                            </Button>
                          ) : null}
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 text-xs"
                            disabled={busy === c.id}
                            onClick={() => void captureAction(c, 'resolve')}
                          >
                            Not ile kapat
                          </Button>
                        </>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
              {data.captures.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-muted-foreground">
                    İnceleme bekleyen tahsilat yok
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {data.paidWithoutTickets.length > 0 ? (
        <section className="space-y-3">
          <h3 className="font-semibold">Ödendi görünen, bileti olmayan siparişler</h3>
          <p className="text-xs text-muted-foreground">
            Tahsilat kaydı olmayan eski siparişler dahil. Otomatik işlem yapılmaz; sipariş detayından inceleyin.
          </p>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/50 text-left">
                <tr>
                  <th className="p-3">Ödeme tarihi</th>
                  <th className="p-3">Sipariş</th>
                  <th className="p-3">Etkinlik</th>
                  <th className="p-3">Tutar</th>
                  <th className="p-3">Sağlayıcı</th>
                </tr>
              </thead>
              <tbody>
                {data.paidWithoutTickets.map((o) => (
                  <tr key={o.orderId} className="border-b last:border-0">
                    <td className="p-3 whitespace-nowrap text-muted-foreground">{date(o.paidAt)}</td>
                    <td className="p-3 font-mono text-xs">{o.orderRef}</td>
                    <td className="p-3 max-w-[160px] truncate">{o.event ?? '—'}</td>
                    <td className="p-3 font-medium">{money(o.totalMinor)}</td>
                    <td className="p-3">{o.provider ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {data.accountingJobs && data.accountingJobs.length > 0 ? (
        <section className="space-y-3">
          <h3 className="font-semibold">Muhasebe / fatura işleri</h3>
          <p className="text-xs text-muted-foreground">
            Tahsilattan ayrı izlenir: ödeme alınmış olsa da fatura, e-belge, hakediş veya iade faturası adımı
            tamamlanmamış işler. &ldquo;Hata&rdquo; durumundakiler muhasebe cron&apos;u ile otomatik yeniden denenir.
            &ldquo;Manuel inceleme&rdquo; durumundakiler otomatik denenmez (ör. e-belge sonucu bilinmiyor — sağlayıcı
            panelinden doğrulayın; tekrar gönderim çift belge üretebilir).
          </p>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/50 text-left">
                <tr>
                  <th className="p-3">Tarih</th>
                  <th className="p-3">Sipariş</th>
                  <th className="p-3">Tür</th>
                  <th className="p-3">Etkinlik</th>
                  <th className="p-3">Durum</th>
                  <th className="p-3">Fatura</th>
                  <th className="p-3">e-Belge</th>
                  <th className="p-3">Deneme</th>
                  <th className="p-3">Neden</th>
                </tr>
              </thead>
              <tbody>
                {data.accountingJobs.map((j) => (
                  <tr key={j.id} className="border-b last:border-0">
                    <td className="p-3 whitespace-nowrap text-muted-foreground">{date(j.createdAt)}</td>
                    <td className="p-3 font-mono text-xs">{j.orderRef}</td>
                    <td className="p-3">{j.kind === 'sale' ? 'Satış' : 'İade'}</td>
                    <td className="p-3 max-w-[160px] truncate">{j.event ?? '—'}</td>
                    <td className="p-3">
                      <Badge variant={j.status === 'manual_review' || j.status === 'failed' ? 'destructive' : 'secondary'}>
                        {JOB_STATUS_LABEL[j.status] ?? j.status}
                      </Badge>
                    </td>
                    <td className="p-3">{j.invoiceStep ? STEP_LABEL[j.invoiceStep] ?? j.invoiceStep : '—'}</td>
                    <td className="p-3">{j.einvoiceStep ? STEP_LABEL[j.einvoiceStep] ?? j.einvoiceStep : '—'}</td>
                    <td className="p-3">{j.attempts}</td>
                    <td className="p-3 max-w-[240px] truncate text-xs text-muted-foreground" title={j.lastError ?? undefined}>
                      {j.reason ?? j.lastError ?? '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section className="space-y-3">
        <h3 className="font-semibold">Açık iadeler</h3>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/50 text-left">
              <tr>
                <th className="p-3">Tarih</th>
                <th className="p-3">Sipariş</th>
                <th className="p-3">Etkinlik</th>
                <th className="p-3">Tutar</th>
                <th className="p-3">Durum</th>
                <th className="p-3">Hata</th>
                <th className="p-3">İşlem</th>
              </tr>
            </thead>
            <tbody>
              {data.refunds.map((r) => (
                <tr key={r.id} className="border-b last:border-0">
                  <td className="p-3 whitespace-nowrap text-muted-foreground">{date(r.createdAt)}</td>
                  <td className="p-3 font-mono text-xs">{r.orderRef}</td>
                  <td className="p-3 max-w-[160px] truncate">{r.event ?? '—'}</td>
                  <td className="p-3 font-medium">{money(r.amountMinor)}</td>
                  <td className="p-3">
                    <StatusBadge status={r.status} />
                  </td>
                  <td className="p-3 text-xs text-muted-foreground">{r.errorCode ?? '—'}</td>
                  <td className="p-3">
                    {r.status === 'unknown' || r.status === 'manual_review' ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs"
                        disabled={busy === r.id}
                        onClick={() => void resolveRefund(r)}
                      >
                        Sonucu işle
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">Otomatik</span>
                    )}
                  </td>
                </tr>
              ))}
              {data.refunds.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-muted-foreground">
                    Açık iade yok
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">
          “Sonuç belirsiz” iadeleri yeniden göndermeyin: önce iyzico panelinde durumu doğrulayıp sonucu buradan işleyin.
        </p>
      </section>

      <section className="space-y-3">
        <h3 className="font-semibold">Son iadeler (30 gün)</h3>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/50 text-left">
              <tr>
                <th className="p-3">Tarih</th>
                <th className="p-3">Sipariş</th>
                <th className="p-3">Etkinlik</th>
                <th className="p-3">Tutar</th>
                <th className="p-3">Durum</th>
                <th className="p-3">Hata</th>
              </tr>
            </thead>
            <tbody>
              {data.recentRefunds.map((r) => (
                <tr key={r.id} className="border-b last:border-0">
                  <td className="p-3 whitespace-nowrap text-muted-foreground">{date(r.createdAt)}</td>
                  <td className="p-3 font-mono text-xs">{r.orderRef}</td>
                  <td className="p-3 max-w-[160px] truncate">{r.event ?? '—'}</td>
                  <td className="p-3 font-medium">{money(r.amountMinor)}</td>
                  <td className="p-3">
                    <StatusBadge status={r.status} />
                  </td>
                  <td className="p-3 text-xs text-muted-foreground">{r.errorCode ?? '—'}</td>
                </tr>
              ))}
              {data.recentRefunds.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-muted-foreground">
                    Kayıt yok
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
