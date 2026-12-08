import { SOURCE_BADGE_LABELS, type SourceBadge } from '@/lib/discovery/sources';
import Link from 'next/link';
import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { ensureDbConnection } from '@/lib/db/prisma';
import { getSourceControlCenter, listOpenReviewItems } from '@/lib/discovery/admin-report';
import { hasAdminPermission } from '@/lib/auth/admin-permissions';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ScrapeNowButton } from '@/components/admin/scrape-now-button';
import { DiscoveryReviewActions } from '@/components/admin/discovery-review-actions';
import { adminHref } from '@/lib/config/domain';

export const dynamic = 'force-dynamic';

const BADGE_VARIANT: Partial<Record<SourceBadge, 'default' | 'secondary' | 'destructive' | 'outline'>> = {
  active: 'default',
  failed: 'destructive',
  open_license_verified: 'secondary',
  technically_ready: 'secondary'
};

const KIND_LABEL: Record<string, string> = {
  OPEN_DATA: 'Açık veri',
  PARTNER_API: 'Ortak API',
  ORGANIZER_SUBMISSION: 'Organizatör gönderimi',
  MANUAL_EDITORIAL: 'Editoryal',
  TICKET_PLATFORM: 'Bilet platformu'
};

const STATUS_VARIANT: Record<string, 'success' | 'warning' | 'destructive' | 'secondary' | 'outline'> = {
  ACTIVE: 'success',
  API_AVAILABLE: 'outline',
  CONFIGURATION_REQUIRED: 'outline',
  PERMISSION_REQUIRED: 'warning',
  INACTIVE: 'secondary',
  NOT_IMPLEMENTED: 'secondary',
  BROKEN: 'destructive',
  BLOCKED: 'destructive'
};

const OUTCOME_LABEL: Record<string, string> = {
  success: 'Tam tarama',
  partial: 'Eksik',
  failed: 'Başarısız',
  timeout: 'Zaman aşımı',
  blocked: 'Engellendi',
  skipped: 'Atlandı'
};

const REVIEW_LABEL: Record<string, string> = {
  location_unknown: 'Konum bilinmiyor',
  location_conflict: 'Konum çelişkili',
  duplicate_ambiguous: 'Belirsiz kopya',
  stale_candidate: 'Kaynakta görünmüyor',
  validation_rejected: 'Doğrulama reddi'
};

function fmtDate(iso: string | null) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'short' });
}

function Metric({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="rounded-lg border border-border bg-card p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-xl font-semibold tabular-nums">{value}</div>
      {hint ? <div className="text-[11px] text-muted-foreground">{hint}</div> : null}
    </div>
  );
}

export default async function AdminEventSourcesPage() {
  const access = await enforceAdminPageAccess('/admin/etkinlikler/kaynaklar');
  const canScrape = hasAdminPermission(access, 'events.scrape');
  await ensureDbConnection();
  const [center, review] = await Promise.all([getSourceControlCenter(), listOpenReviewItems(100)]);
  const t = center.totals;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Etkinlik Kaynak Kontrol Merkezi</h1>
          <p className="text-sm text-muted-foreground">
            Çalışma modu: <strong>{center.importMode}</strong> · Güncellik: <strong>{center.freshnessMode}</strong> ·
            Kaynak verisi yalnızca tarama sırasında çekilir; bu sayfa veritabanını okur.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <Link href={adminHref('/etkinlikler/kapsama')}>Kapsama raporu</Link>
          </Button>
          <Button variant="outline" asChild>
            <Link href={adminHref('/etkinlikler')}>Etkinlikler</Link>
          </Button>
          {canScrape ? <ScrapeNowButton /> : null}
        </div>
      </div>

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
        <Metric label="Toplam kaynak" value={t.sources} />
        <Metric label="Çalıştırılabilir" value={t.runnable} hint="izinli veya açıkça etkin" />
        <Metric label="Son çalışmada başarısız" value={t.failedLastRun} />
        <Metric label="Son senkron" value={fmtDate(t.lastRunAt)} hint={t.lastRunStatus ?? undefined} />
        <Metric
          label="Süre"
          value={t.lastRunDurationMs != null ? `${Math.round(t.lastRunDurationMs / 1000)} sn` : '—'}
        />
        <Metric label="Çekilen" value={t.fetched} />
        <Metric label="Kabul" value={t.accepted} />
        <Metric label="Red" value={t.rejected} />
        <Metric label="Yeni" value={t.created} />
        <Metric label="Güncellenen" value={t.updated} />
        <Metric label="Kopya" value={t.duplicates} />
        <Metric label="Konum bilinmiyor" value={t.locationUnknown} />
        <Metric label="Geçmiş (yayında)" value={t.pastEvents} hint="listelemede tarih filtresiyle gizli" />
        <Metric label="Geçersiz fiyat" value={t.invalidPrice} />
        <Metric label="Geçersiz link" value={t.invalidLink} />
        <Metric label="Güncellik adayı" value={t.staleCandidates} />
        <Metric label="3+ gündür görülmeyen" value={t.staleOver3Days} />
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Kaynaklar</h2>
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="p-2">Kaynak</th>
                <th className="p-2">Durum</th>
                <th className="p-2">Lisans / izin</th>
                <th className="p-2">Yöntem</th>
                <th className="p-2">Son çalışma</th>
                <th className="p-2">Son başarı / hata</th>
                <th className="p-2 text-right">Yayında (yaklaşan)</th>
                <th className="p-2">Sınırlar</th>
              </tr>
            </thead>
            <tbody>
              {center.sources.map((s) => (
                <tr key={s.id} className="border-t border-border align-top">
                  <td className="p-2">
                    <div className="font-medium">{s.label}</div>
                    <div className="text-[11px] text-muted-foreground">{s.adapterFile ?? 'adaptör yok'}</div>
                    <details className="mt-1 text-xs">
                      <summary className="cursor-pointer text-muted-foreground">Ayrıntı</summary>
                      <p className="mt-1">{s.termsSummary}</p>
                      {s.termsUrl ? <p className="text-muted-foreground">{s.termsUrl}</p> : null}
                      <p className="mt-1">Alanlar: {s.fieldCoverage.join(', ') || '—'}</p>
                      <p>Güncelleme: {s.updateMechanism}</p>
                      <ul className="mt-1 list-disc pl-4">
                        {s.issues.map((i) => (
                          <li key={i}>{i}</li>
                        ))}
                      </ul>
                      <p className="mt-1 font-medium">{s.recommendation}</p>
                    </details>
                  </td>
                  <td className="p-2">
                    <div className="flex flex-wrap gap-1" data-testid={`source-badges-${s.id}`}>
                      {s.badges.map((b) => (
                        <Badge key={b} variant={BADGE_VARIANT[b] ?? 'outline'} className="whitespace-nowrap">
                          {SOURCE_BADGE_LABELS[b]}
                        </Badge>
                      ))}
                    </div>
                    <div className="mt-1 text-[11px] text-muted-foreground">
                      {s.status} · {KIND_LABEL[s.kind] ?? s.kind}
                    </div>
                    <div className="text-[11px] text-muted-foreground">{s.gateReason}</div>
                  </td>
                  <td className="p-2 text-xs">
                    <div>{s.legal.license}</div>
                    <div className="text-muted-foreground">
                      İzin: {s.permission} · Ticari: {s.legal.commercialUse} · Görsel: {s.legal.imageRights}
                    </div>
                    <div className="text-muted-foreground">
                      Yayın izni: {s.publishAllowed ? 'var' : 'yok'} · Kullanıcı onayı: {s.userApproved ? 'var' : 'yok'}
                      {s.credentialsEnv ? ` · Anahtar: ${s.credentialsEnv}` : ''}
                    </div>
                    <div className="text-muted-foreground">Doğrulandı: {s.legal.verifiedAt} ({s.legal.verifiedBy})</div>
                    {s.userApprovalNote ? <div className="text-muted-foreground">{s.userApprovalNote}</div> : null}
                  </td>
                  <td className="p-2">{s.method}</td>
                  <td className="p-2">
                    {s.lastReport ? (
                      <div>
                        <div>{OUTCOME_LABEL[s.lastReport.outcome] ?? s.lastReport.outcome}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {s.lastReport.fetched} kayıt · {Math.round(s.lastReport.durationMs / 1000)} sn · istek{' '}
                          {s.lastReport.http.requests}
                        </div>
                        <div className="text-[11px] text-muted-foreground">{s.lastReport.reason}</div>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">Rapor yok</span>
                    )}
                  </td>
                  <td className="p-2 text-xs">
                    <div>✓ {fmtDate(s.lastSuccessAt)}</div>
                    <div>✗ {fmtDate(s.lastFailureAt)}</div>
                  </td>
                  <td className="p-2 text-right tabular-nums">{s.publishedUpcoming}</td>
                  <td className="p-2 text-[11px] text-muted-foreground">
                    {Math.round(s.limits.budgetMs / 1000)} sn · {s.limits.maxRequests} istek · {s.limits.maxRecords} kayıt
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">İnceleme kuyruğu</h2>
        {!review.available ? (
          <p className="text-sm text-muted-foreground">
            İnceleme tablosu bu veritabanında henüz yok (discovery migration uygulanmadı).
          </p>
        ) : review.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">Açık inceleme kaydı yok.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="p-2">Neden</th>
                  <th className="p-2">Etkinlik</th>
                  <th className="p-2">Kaynak</th>
                  <th className="p-2">Ayrıntı</th>
                  <th className="p-2">Görülme</th>
                  {canScrape ? <th className="p-2">İşlem</th> : null}
                </tr>
              </thead>
              <tbody>
                {review.items.map((it) => (
                  <tr key={it.id} className="border-t border-border align-top">
                    <td className="p-2">
                      <Badge variant="warning">{REVIEW_LABEL[it.reason] ?? it.reason}</Badge>
                    </td>
                    <td className="p-2">
                      <div className="font-medium">{it.title}</div>
                      {it.externalUrl ? (
                        <a
                          href={it.externalUrl}
                          target="_blank"
                          rel="noopener noreferrer nofollow"
                          className="text-[11px] text-muted-foreground underline"
                        >
                          kaynak sayfası
                        </a>
                      ) : null}
                      {it.candidateEventId ? (
                        <Link
                          href={adminHref(`/etkinlikler/${it.candidateEventId}`)}
                          className="ml-2 text-[11px] underline"
                        >
                          ilgili etkinlik
                        </Link>
                      ) : null}
                    </td>
                    <td className="p-2">{it.sourceId}</td>
                    <td className="max-w-md p-2 text-xs text-muted-foreground">{it.detail}</td>
                    <td className="p-2 text-xs tabular-nums">
                      {it.seenCount}× · {fmtDate(it.updatedAt.toISOString())}
                    </td>
                    {canScrape ? (
                      <td className="p-2">
                        <DiscoveryReviewActions id={it.id} />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Son çalışmalar</h2>
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="p-2">Başlangıç</th>
                <th className="p-2">Durum</th>
                <th className="p-2">Mod</th>
                <th className="p-2 text-right">Çekilen</th>
                <th className="p-2 text-right">Yeni</th>
                <th className="p-2 text-right">Güncellenen</th>
                <th className="p-2 text-right">Atlanan</th>
              </tr>
            </thead>
            <tbody>
              {center.recentRuns.map((r) => (
                <tr key={r.id} className="border-t border-border">
                  <td className="p-2">{fmtDate(r.startedAt)}</td>
                  <td className="p-2">{r.status}</td>
                  <td className="p-2">{r.mode ?? 'eski (v1)'}</td>
                  <td className="p-2 text-right tabular-nums">{r.totalFetched}</td>
                  <td className="p-2 text-right tabular-nums">{r.totalCreated}</td>
                  <td className="p-2 text-right tabular-nums">{r.totalUpdated}</td>
                  <td className="p-2 text-right tabular-nums">{r.totalSkipped}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
