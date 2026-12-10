import { LifeBuoy } from 'lucide-react';
import { enforceSuperAdminPageAccess } from '@/lib/auth/admin-api';
import { prisma, ensureDbConnection, isDatabaseConfigured } from '@/lib/db/prisma';
import { SUPPORT_STATUS_LABELS } from '@/lib/services/admin-control-center';
import { SUPPORT_SUBJECTS } from '@/lib/support/subjects';
import {
  firstParam,
  pageWindow,
  parseEnum,
  parsePage,
  parseQuery,
  type RawSearchParams
} from '@/lib/admin/list-params';
import { AdminListFooter, AdminListToolbar } from '@/components/admin/control-center/list-toolbar';
import { AdminPageHeader, StatusPill, formatDateTime } from '@/components/admin/control-center/ui';
import { EmptyState } from '@/components/ui/empty-state';
import { adminHref } from '@/lib/config/domain';

export const dynamic = 'force-dynamic';

const SOURCES = ['kullanici', 'organizator'] as const;
const STATUSES = ['open', 'replied', 'closed'] as const;

type Row = {
  id: string;
  subject: string;
  body: string;
  status: string;
  category?: string;
  owner: string;
  createdAt: Date;
};

/**
 * Destek talepleri (salt okunur, yalnız süper admin).
 * Yanıt/kapama akışı henüz yoktur; bu ekran yalnız görünürlük sağlar.
 * Kullanıcının e-posta/telefonu gösterilmez; talep sahibi adla belirtilir.
 */
export default async function AdminSupportPage({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  await enforceSuperAdminPageAccess();
  const sp = await searchParams;
  const source = parseEnum(sp, 'kaynak', SOURCES) ?? 'kullanici';
  const status = parseEnum(sp, 'durum', STATUSES);
  const q = parseQuery(sp);
  const page = parsePage(sp);
  const current = { kaynak: source === 'kullanici' ? undefined : source, durum: status, q, sayfa: firstParam(sp, 'sayfa') };
  const basePath = adminHref('/destek');

  let rows: Row[] = [];
  let total = 0;
  let failed = false;

  if (isDatabaseConfigured()) {
    try {
      await ensureDbConnection();
      const textFilter = q
        ? { OR: [{ subject: { contains: q, mode: 'insensitive' as const } }, { body: { contains: q, mode: 'insensitive' as const } }] }
        : {};
      const where = { deletedAt: null, ...(status ? { status } : { status: { not: 'closed' as const } }), ...textFilter };
      const win = pageWindow(page);
      if (source === 'kullanici') {
        const [count, list] = await Promise.all([
          prisma.userSupportTicket.count({ where }),
          prisma.userSupportTicket.findMany({
            where,
            orderBy: { createdAt: 'asc' },
            ...win,
            select: { id: true, subject: true, body: true, status: true, category: true, createdAt: true, user: { select: { displayName: true } } }
          })
        ]);
        total = count;
        rows = list.map((t) => ({ ...t, owner: t.user?.displayName?.trim() || 'Kullanıcı' }));
      } else {
        const [count, list] = await Promise.all([
          prisma.organizerSupportTicket.count({ where }),
          prisma.organizerSupportTicket.findMany({
            where,
            orderBy: { createdAt: 'asc' },
            ...win,
            select: { id: true, subject: true, body: true, status: true, createdAt: true, organizer: { select: { name: true } } }
          })
        ]);
        total = count;
        rows = list.map((t) => ({ ...t, owner: t.organizer?.name ?? 'Organizatör' }));
      }
    } catch {
      failed = true;
    }
  } else {
    failed = true;
  }

  const tabs = [
    { key: 'kullanici', label: 'Kullanıcı talepleri' },
    { key: 'organizator', label: 'Organizatör talepleri' }
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Platform Yönetimi"
        title="Destek Talepleri"
        description="Salt okunur görünüm. Varsayılan olarak kapanmamış talepler, en eskisi önce listelenir. İletişim bilgileri bu ekranda gösterilmez."
      />

      <nav aria-label="Talep kaynağı" className="flex gap-1 rounded-xl border border-border bg-card p-1 sm:w-fit">
        {tabs.map((t) => {
          const active = source === t.key;
          return (
            <a
              key={t.key}
              href={t.key === 'kullanici' ? basePath : `${basePath}?kaynak=${t.key}`}
              aria-current={active ? 'page' : undefined}
              className={
                active
                  ? 'flex-1 rounded-lg bg-primary px-4 py-2.5 text-center text-sm font-semibold text-primary-foreground'
                  : 'flex-1 rounded-lg px-4 py-2.5 text-center text-sm font-medium text-muted-foreground hover:text-foreground'
              }
            >
              {t.label}
            </a>
          );
        })}
      </nav>

      <section className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-card shadow-[var(--shadow-sm)]">
        <div className="border-b border-border p-4">
          <AdminListToolbar
            action={basePath}
            query={q}
            searchPlaceholder="Konu veya mesaj içinde ara"
            keep={{ kaynak: current.kaynak }}
            selects={[
              {
                name: 'durum',
                label: 'Durum',
                value: status,
                options: STATUSES.map((s) => ({ value: s, label: SUPPORT_STATUS_LABELS[s] }))
              }
            ]}
            hasFilters={Boolean(q || status)}
          />
          {!status && <p className="mt-2 text-xs text-muted-foreground">“Tümü” kapalı talepleri hariç tutar; kapalıları görmek için durumu seçin.</p>}
        </div>

        {failed ? (
          <p role="alert" className="p-6 text-sm text-[var(--warning-text)]">Talepler okunamadı. Bu bir “talep yok” durumu değildir.</p>
        ) : rows.length === 0 ? (
          <div className="p-6">
            <EmptyState
              size="compact"
              icon={LifeBuoy}
              title={q || status ? 'Filtreye uyan talep yok' : 'Açık destek talebi yok'}
              description={q || status ? 'Filtreleri değiştirip tekrar deneyin.' : 'Yeni talepler burada en eskisi önce görünür.'}
            />
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((r) => (
              <li key={r.id} className="p-4">
                <details className="group">
                  <summary className="flex min-h-11 cursor-pointer list-none flex-col gap-1 rounded-lg outline-none focus-visible:shadow-[var(--shadow-focus)] sm:flex-row sm:items-center sm:gap-4">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-foreground">{r.subject}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {r.owner}
                        {r.category ? ` · ${SUPPORT_SUBJECTS[r.category as keyof typeof SUPPORT_SUBJECTS]?.label ?? r.category}` : ''} ·{' '}
                        {formatDateTime(r.createdAt)}
                      </p>
                    </div>
                    <StatusPill tone={r.status === 'open' ? 'warn' : r.status === 'replied' ? 'info' : 'neutral'}>
                      {SUPPORT_STATUS_LABELS[r.status] ?? r.status}
                    </StatusPill>
                  </summary>
                  <p className="mt-3 whitespace-pre-wrap rounded-lg bg-[var(--bf-muted-surface)] p-3 text-sm text-foreground">{r.body}</p>
                </details>
              </li>
            ))}
          </ul>
        )}
        {!failed && <AdminListFooter basePath={basePath} current={current} page={page} shown={rows.length} total={total} />}
      </section>
    </div>
  );
}
