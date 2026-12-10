import Link from 'next/link';
import { ArrowRight, Inbox, Lock } from 'lucide-react';
import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { getActionCenter } from '@/lib/services/admin-control-center';
import {
  AdminPageHeader,
  AdminSection,
  StatusPill,
  formatDateTime
} from '@/components/admin/control-center/ui';
import { EmptyState } from '@/components/ui/empty-state';
import { adminHref } from '@/lib/config/domain';

export const dynamic = 'force-dynamic';

/**
 * İşlem Merkezi: mevcut onay/inceleme kuyruklarını tek ekranda toplar.
 * Yeni bir onay akışı yoktur; her kayıt kendi mevcut ekranına bağlanır ve
 * işlem orada, o ekranın yetki kontrolüyle yapılır. Toplu veya otomatik
 * onay yoktur. Finans kuyruğu salt okunurdur.
 */
export default async function ActionCenterPage() {
  const access = await enforceAdminPageAccess('/admin/islem-merkezi');
  const queues = await getActionCenter(access);

  const total = queues?.reduce((s, q) => s + (q.count.ok ? q.count.value : 0), 0) ?? 0;
  const failed = queues?.filter((q) => !q.count.ok).length ?? 0;

  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="Kontrol Merkezi"
        title="İşlem Merkezi"
        description="Onay, inceleme ve destek bekleyen kayıtlar. Yalnız yetkili olduğunuz kuyruklar görünür; işlemler kaydın kendi ekranında yapılır."
      />

      {!queues ? (
        <p role="alert" className="rounded-[var(--radius-card)] border border-[var(--bf-warning)]/40 bg-[var(--bf-warning)]/10 p-4 text-sm text-[var(--warning-text)]">
          Veritabanı yapılandırılmamış; kuyruklar okunamadı.
        </p>
      ) : queues.length === 0 ? (
        <EmptyState
          icon={Lock}
          title="Görebileceğiniz bir kuyruk yok"
          description="Hesabınızın yetkileri onay veya inceleme kuyruğu içermiyor. Yetki için bir süper admin ile görüşün."
        />
      ) : (
        <>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {total > 0 ? `${total} kayıt işlem bekliyor.` : 'Bekleyen iş yok.'}
            {failed > 0 && ` ${failed} kuyruk okunamadı.`}
          </p>
          <div className="grid gap-4 xl:grid-cols-2">
            {queues.map(({ queue, count, latest }) => (
              <AdminSection
                key={queue.kind}
                title={queue.title}
                description={queue.description}
                actions={
                  <div className="flex items-center gap-2">
                    {queue.readOnly && <StatusPill tone="neutral">Salt okunur</StatusPill>}
                    {count.ok ? (
                      <StatusPill tone={count.value > 0 ? 'warn' : 'ok'}>
                        {count.value > 0 ? `${count.value} bekliyor` : 'Temiz'}
                      </StatusPill>
                    ) : (
                      <StatusPill tone="error">Okunamadı</StatusPill>
                    )}
                  </div>
                }
              >
                {!latest.ok ? (
                  <p className="text-sm text-[var(--warning-text)]">Kayıtlar okunamadı.</p>
                ) : latest.value.length === 0 ? (
                  <p className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Inbox className="size-4" aria-hidden />
                    {count.ok && count.value > 0
                      ? 'Kayıtlar ilgili ekranda listelenir.'
                      : 'Bu kuyrukta bekleyen kayıt yok.'}
                  </p>
                ) : (
                  <ul className="divide-y divide-border">
                    {latest.value.map((item) => (
                      <li key={item.id}>
                        <Link
                          href={adminHref(item.href)}
                          className="-mx-2 flex min-h-12 items-center gap-3 rounded-lg px-2 py-2 outline-none hover:bg-[var(--bf-muted-surface)] focus-visible:shadow-[var(--shadow-focus)]"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-foreground">{item.title}</p>
                            <p className="truncate text-xs text-muted-foreground">
                              {item.subtitle ? `${item.subtitle} · ` : ''}
                              {formatDateTime(item.createdAt)}
                            </p>
                          </div>
                          <StatusPill tone="info">{item.status}</StatusPill>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
                <Link
                  href={adminHref(queue.href)}
                  className="mt-4 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-[var(--bf-accent-ink)] hover:underline"
                >
                  {queue.readOnly ? 'Kayıtları görüntüle' : 'Kuyruğa git'}
                  <ArrowRight className="size-4" aria-hidden />
                </Link>
              </AdminSection>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            En eski kayıt önce gösterilir (her kuyrukta ilk 5). Toplu onay veya otomatik işlem yoktur.
          </p>
        </>
      )}
    </div>
  );
}
