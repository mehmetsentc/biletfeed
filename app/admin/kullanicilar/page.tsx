import { Users } from 'lucide-react';
import type { Prisma } from '@prisma/client';
import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { hasAdminPermission } from '@/lib/auth/admin-permissions';
import { prisma, ensureDbConnection, isDatabaseConfigured } from '@/lib/db/prisma';
import { ROLES } from '@/lib/auth/roles';
import { maskDisplayName, maskEmail } from '@/lib/admin/pii';
import { firstParam, pageWindow, parseEnum, parsePage, parseQuery, type RawSearchParams } from '@/lib/admin/list-params';
import { AdminListFooter, AdminListToolbar } from '@/components/admin/control-center/list-toolbar';
import { AdminPageHeader, StatusPill, formatDateTime, type StatusTone } from '@/components/admin/control-center/ui';
import { EmptyState } from '@/components/ui/empty-state';
import { adminHref } from '@/lib/config/domain';

export const dynamic = 'force-dynamic';

const ROLE_VALUES = [ROLES.USER, ROLES.ORGANIZER, ROLES.ADMIN, ROLES.SUPER_ADMIN] as const;
const ROLE_LABEL: Record<string, string> = {
  [ROLES.USER]: 'Kullanıcı',
  [ROLES.ORGANIZER]: 'Organizatör',
  [ROLES.ADMIN]: 'Admin',
  [ROLES.SUPER_ADMIN]: 'Süper Admin'
};
const ROLE_TONE: Record<string, StatusTone> = {
  [ROLES.USER]: 'neutral',
  [ROLES.ORGANIZER]: 'info',
  [ROLES.ADMIN]: 'warn',
  [ROLES.SUPER_ADMIN]: 'error'
};

/**
 * Kullanıcılar (salt okunur). Rol değişikliği bu ekrandan yapılmaz; yönetici
 * yetkileri yalnız süper admin tarafından "Yöneticiler ve Yetkiler"de verilir.
 * Normal admin e-postayı maskeli görür; süper admin tam görür.
 */
export default async function AdminUsersPage({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  const access = await enforceAdminPageAccess('/admin/kullanicilar');
  const sp = await searchParams;
  // E-postayla arama yalnız süper admin ve users.manage yetkisinde: yalnız
  // görüntüleme yetkisi olan admin bir adresin kayıtlı olup olmadığını
  // arayarak öğrenemez. Bu yetkide arama yalnız görünen ada bakar.
  const canSearchEmail = access.isSuperAdmin || hasAdminPermission(access, 'users.manage');
  const rawQ = parseQuery(sp);
  const emailQueryBlocked = Boolean(rawQ && !canSearchEmail && rawQ.includes('@'));
  const q = emailQueryBlocked ? undefined : rawQ;
  const rol = parseEnum(sp, 'rol', ROLE_VALUES);
  const page = parsePage(sp);
  const current = { q: rawQ, rol, sayfa: firstParam(sp, 'sayfa') };
  const basePath = adminHref('/kullanicilar');

  let rows: Array<{ id: string; displayName: string; email: string; role: string; createdAt: Date; ownedOrganizer: { name: string } | null }> = [];
  let total = 0;
  let failed = !isDatabaseConfigured();

  if (!failed && !emailQueryBlocked) {
    try {
      await ensureDbConnection();
      const where: Prisma.UserWhereInput = {
        deletedAt: null,
        ...(rol ? { role: rol } : {}),
        ...(q
          ? {
              OR: canSearchEmail
                ? [
                    { displayName: { contains: q, mode: 'insensitive' } },
                    { email: { contains: q, mode: 'insensitive' } }
                  ]
                : [
                    {
                      AND: [
                        { displayName: { contains: q, mode: 'insensitive' } },
                        { NOT: { displayName: { contains: '@' } } }
                      ]
                    }
                  ]
            }
          : {})
      };
      [total, rows] = await Promise.all([
        prisma.user.count({ where }),
        prisma.user.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          ...pageWindow(page),
          select: { id: true, displayName: true, email: true, role: true, createdAt: true, ownedOrganizer: { select: { name: true } } }
        })
      ]);
    } catch {
      failed = true;
    }
  }

  const email = (e: string) => (access.isSuperAdmin ? e : maskEmail(e));
  const nameOf = (u: { displayName: string; email: string }) =>
    access.isSuperAdmin ? u.displayName || '—' : maskDisplayName(u.displayName, u.email);

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Kullanıcılar ve Güvenlik"
        title="Kullanıcılar"
        description={
          access.isSuperAdmin
            ? 'Salt okunur liste. Yönetici yetkileri “Yöneticiler ve Yetkiler” ekranından verilir.'
            : canSearchEmail
              ? 'Salt okunur liste. E-posta adresleri maskelidir; e-postayla arama yapılabilir.'
              : 'Salt okunur liste. E-posta adresleri maskelidir; arama yalnız görünen ada bakar.'
        }
      />
      <section className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-card shadow-[var(--shadow-sm)]">
        <div className="border-b border-border p-4">
          <AdminListToolbar
            action={basePath}
            query={rawQ}
            searchPlaceholder={canSearchEmail ? 'Ad veya e-posta' : 'Görünen ad'}
            hasFilters={Boolean(q || rol)}
            selects={[{ name: 'rol', label: 'Rol', value: rol, options: ROLE_VALUES.map((r) => ({ value: r, label: ROLE_LABEL[r] })) }]}
          />
        </div>
        {failed ? (
          <p role="alert" className="p-6 text-sm text-[var(--warning-text)]">Kullanıcılar okunamadı.</p>
        ) : rows.length === 0 ? (
          <div className="p-6">
            <EmptyState
              size="compact"
              icon={Users}
              title={emailQueryBlocked ? 'E-postayla arama yetkiniz yok' : 'Kullanıcı bulunamadı'}
              description={
                emailQueryBlocked
                  ? 'E-postayla arama kullanıcı yönetimi yetkisi ister. Görünen adla arayabilirsiniz.'
                  : q || rol
                    ? 'Filtreleri değiştirip tekrar deneyin.'
                    : undefined
              }
            />
          </div>
        ) : (
          <>
            <div className="relative hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <caption className="sr-only">Kullanıcı listesi</caption>
                <thead>
                  <tr className="border-b border-border bg-[var(--bf-muted-surface)]/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th scope="col" className="px-4 py-3 font-semibold">Ad</th>
                    <th scope="col" className="px-4 py-3 font-semibold">E-posta</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Rol</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Organizatör</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Kayıt</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((u) => (
                    <tr key={u.id} className="border-b border-border last:border-0">
                      <td className="px-4 py-3 font-medium text-foreground">{nameOf(u)}</td>
                      <td className="px-4 py-3 text-muted-foreground">{email(u.email)}</td>
                      <td className="px-4 py-3"><StatusPill tone={ROLE_TONE[u.role] ?? 'neutral'}>{ROLE_LABEL[u.role] ?? u.role}</StatusPill></td>
                      <td className="px-4 py-3 text-muted-foreground">{u.ownedOrganizer?.name ?? '—'}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{formatDateTime(u.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="divide-y divide-border md:hidden">
              {rows.map((u) => (
                <li key={u.id} className="flex items-start justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-foreground">{nameOf(u)}</p>
                    <p className="truncate text-xs text-muted-foreground">{email(u.email)}</p>
                    <p className="text-xs text-muted-foreground">{formatDateTime(u.createdAt)}{u.ownedOrganizer ? ` · ${u.ownedOrganizer.name}` : ''}</p>
                  </div>
                  <StatusPill tone={ROLE_TONE[u.role] ?? 'neutral'}>{ROLE_LABEL[u.role] ?? u.role}</StatusPill>
                </li>
              ))}
            </ul>
          </>
        )}
        {!failed && <AdminListFooter basePath={basePath} current={current} page={page} shown={rows.length} total={total} />}
      </section>
    </div>
  );
}
