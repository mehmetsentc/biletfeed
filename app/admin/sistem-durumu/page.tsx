import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { prisma, isDatabaseConfigured } from '@/lib/db/prisma';
import {
  buildConfigStatus,
  CHECK_STATE_LABELS,
  CRON_JOBS,
  type CheckState,
  type StatusRow
} from '@/lib/services/admin-system-status';
import {
  AdminPageHeader,
  AdminSection,
  StatusPill,
  formatDateTime,
  type StatusTone
} from '@/components/admin/control-center/ui';

export const dynamic = 'force-dynamic';

const TONE: Record<CheckState, StatusTone> = {
  tested_ok: 'ok',
  tested_fail: 'error',
  configured: 'info',
  missing: 'warn',
  disabled: 'neutral',
  info: 'neutral',
  unknown: 'neutral'
};

async function pingDatabase(): Promise<StatusRow> {
  if (!isDatabaseConfigured()) {
    return { id: 'db', label: 'Veritabanı (Neon)', state: 'missing', detail: 'DATABASE_URL yok', envNames: ['DATABASE_URL'] };
  }
  const started = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return {
      id: 'db',
      label: 'Veritabanı (Neon)',
      state: 'tested_ok',
      detail: `Bu istekte SELECT 1 yanıtı ${Date.now() - started} ms`,
      envNames: ['DATABASE_URL']
    };
  } catch {
    // Hata mesajı bağlantı bilgisi içerebileceği için gösterilmez
    return { id: 'db', label: 'Veritabanı (Neon)', state: 'tested_fail', detail: 'Bu istekte bağlanılamadı', envNames: ['DATABASE_URL'] };
  }
}

async function lastScrapeRun() {
  if (!isDatabaseConfigured()) return null;
  try {
    return await prisma.scrapeRun.findFirst({
      orderBy: { startedAt: 'desc' },
      select: { status: true, startedAt: true, finishedAt: true }
    });
  } catch {
    return undefined;
  }
}

function Row({ row }: { row: StatusRow }) {
  return (
    <li className="flex flex-col items-start gap-1.5 py-3 sm:flex-row sm:items-center sm:gap-4">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-foreground">{row.label}</p>
        <p className="text-xs text-muted-foreground">{row.detail}</p>
        {row.envNames && row.envNames.length > 0 && (
          <p className="mt-0.5 font-mono text-[11px] text-muted-foreground/80">{row.envNames.join(' · ')}</p>
        )}
      </div>
      <StatusPill tone={TONE[row.state]}>{CHECK_STATE_LABELS[row.state]}</StatusPill>
    </li>
  );
}

export default async function SystemStatusPage() {
  await enforceAdminPageAccess('/admin/sistem-durumu');
  const [db, scrape] = await Promise.all([pingDatabase(), lastScrapeRun()]);
  const groups = buildConfigStatus();
  const checkedAt = new Date();

  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="Kontrol Merkezi"
        title="Sistem Durumu"
        description="Yalnız veritabanı bu istekte test edilir. Diğer servisler sayfa açılışında çağrılmaz; “Yapılandırıldı” çalıştığı anlamına gelmez. Gizli değerler gösterilmez."
      />

      <div className="flex flex-wrap gap-2 text-xs">
        {(['tested_ok', 'configured', 'disabled', 'missing', 'unknown'] as CheckState[]).map((s) => (
          <StatusPill key={s} tone={TONE[s]}>
            {CHECK_STATE_LABELS[s]}
          </StatusPill>
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <AdminSection title="Veritabanı" description={`Kontrol: ${formatDateTime(checkedAt)}`}>
          <ul className="divide-y divide-border">
            <Row row={db} />
          </ul>
        </AdminSection>
        {groups.map((g) => (
          <AdminSection key={g.id} title={g.title}>
            <ul className="divide-y divide-border">
              {g.rows.map((r) => (
                <Row key={r.id} row={r} />
              ))}
            </ul>
          </AdminSection>
        ))}
      </div>

      <AdminSection
        title="Zamanlanmış işler"
        description="Tanımlar vercel.json’dan. Son çalışma yalnız kayıt tutan işler için gösterilir; diğerleri için kayıt yok ve durum bilinmiyor."
      >
        <div className="relative -mx-5 overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th scope="col" className="px-5 py-2 font-semibold">İş</th>
                <th scope="col" className="px-5 py-2 font-semibold">Zamanlama (UTC)</th>
                <th scope="col" className="px-5 py-2 font-semibold">Son çalışma</th>
              </tr>
            </thead>
            <tbody>
              {CRON_JOBS.map((job) => {
                const isScrape = job.path === '/api/cron/scrape-events';
                return (
                  <tr key={job.path} className="border-b border-border last:border-0">
                    <td className="px-5 py-2.5">
                      <p className="font-medium text-foreground">{job.label}</p>
                      <p className="font-mono text-[11px] text-muted-foreground">{job.path}</p>
                    </td>
                    <td className="px-5 py-2.5 font-mono text-xs">{job.schedule}</td>
                    <td className="px-5 py-2.5">
                      {!isScrape ? (
                        <StatusPill tone="neutral">Kayıt yok</StatusPill>
                      ) : scrape === undefined ? (
                        <StatusPill tone="error">Okunamadı</StatusPill>
                      ) : scrape === null ? (
                        <StatusPill tone="neutral">Hiç çalışmamış</StatusPill>
                      ) : (
                        <span className="flex flex-wrap items-center gap-2">
                          <StatusPill tone={scrape.status === 'success' ? 'ok' : scrape.status === 'failed' ? 'error' : scrape.status === 'partial' ? 'warn' : 'info'}>
                            {scrape.status}
                          </StatusPill>
                          <span className="text-xs text-muted-foreground">{formatDateTime(scrape.startedAt)}</span>
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </AdminSection>
    </div>
  );
}
