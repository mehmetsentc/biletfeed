import { prisma, ensureDbConnection, isDatabaseConfigured } from '@/lib/db/prisma';
import { excludeNonSaleProviders } from '@/lib/tickets/print/constants';
import { getPayoutReviewSummary } from '@/lib/services/accounting-admin';
import {
  hasAdminPermission,
  type AdminAccessContext,
  type AdminPermission
} from '@/lib/auth/admin-permissions';

/**
 * Admin Control Center veri katmanı — yalnız okuma.
 *
 * Her gösterge ayrı sorgulanır ve `Metric` olarak döner: sorgu hatası
 * (`ok: false`) gerçek sıfırdan (`ok: true, value: 0`) ayrılır; ekranda hata
 * "0" diye gösterilmez. Bütün listeler sayım/toplama (count/aggregate) ile
 * hesaplanır; kayıtlar tarayıcıya ya da belleğe topluca yüklenmez.
 */

export type Metric<T = number> = { ok: true; value: T } | { ok: false };

async function metric<T>(fn: () => Promise<T>, label: string): Promise<Metric<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (error) {
    console.error(`[admin-control-center] ${label} sorgusu başarısız`, error instanceof Error ? error.message : 'unknown');
    return { ok: false };
  }
}

const DAY_MS = 86_400_000;

/** Ödenmiş ve gerçek satış sayılan sipariş (davetiye ve baskı hariç). */
export const SALE_ORDER_WHERE = {
  status: 'paid' as const,
  deletedAt: null,
  paymentProvider: excludeNonSaleProviders()
};

export interface ControlCenterKpis {
  totalUsers: Metric;
  newUsers30d: Metric;
  activeOrganizers: Metric;
  organizerApplications: Metric;
  totalEvents: Metric;
  publishedEvents: Metric;
  upcomingEvents: Metric;
  pendingEvents: Metric;
  ticketsSold: Metric;
  paidOrders: Metric;
  checkIns: Metric;
  openSupport: Metric;
}

export async function getControlCenterKpis(now = new Date()): Promise<ControlCenterKpis | null> {
  if (!isDatabaseConfigured()) return null;
  await ensureDbConnection();
  const since30 = new Date(now.getTime() - 30 * DAY_MS);
  const internal = { deletedAt: null, listingType: 'internal' as const };

  const [
    totalUsers,
    newUsers30d,
    activeOrganizers,
    organizerApplications,
    totalEvents,
    publishedEvents,
    upcomingEvents,
    pendingEvents,
    ticketsSold,
    paidOrders,
    checkIns,
    openSupport
  ] = await Promise.all([
    metric(() => prisma.user.count({ where: { deletedAt: null } }), 'totalUsers'),
    metric(() => prisma.user.count({ where: { deletedAt: null, createdAt: { gte: since30 } } }), 'newUsers30d'),
    metric(() => prisma.organizer.count({ where: { deletedAt: null, status: 'approved' } }), 'activeOrganizers'),
    metric(() => prisma.organizer.count({ where: { deletedAt: null, status: 'pending' } }), 'organizerApplications'),
    metric(() => prisma.event.count({ where: internal }), 'totalEvents'),
    metric(() => prisma.event.count({ where: { ...internal, status: 'published' } }), 'publishedEvents'),
    metric(
      () => prisma.event.count({ where: { ...internal, status: 'published', startDate: { gte: now } } }),
      'upcomingEvents'
    ),
    metric(() => prisma.event.count({ where: { ...internal, status: 'pending' } }), 'pendingEvents'),
    metric(
      () =>
        prisma.purchasedTicket.count({
          where: { deletedAt: null, order: SALE_ORDER_WHERE }
        }),
      'ticketsSold'
    ),
    metric(() => prisma.order.count({ where: SALE_ORDER_WHERE }), 'paidOrders'),
    metric(() => prisma.purchasedTicket.count({ where: { deletedAt: null, status: 'USED' } }), 'checkIns'),
    metric(async () => {
      const [u, o] = await Promise.all([
        prisma.userSupportTicket.count({ where: { deletedAt: null, status: { not: 'closed' } } }),
        prisma.organizerSupportTicket.count({ where: { deletedAt: null, status: { not: 'closed' } } })
      ]);
      return u + o;
    }, 'openSupport')
  ]);

  return {
    totalUsers,
    newUsers30d,
    activeOrganizers,
    organizerApplications,
    totalEvents,
    publishedEvents,
    upcomingEvents,
    pendingEvents,
    ticketsSold,
    paidOrders,
    checkIns,
    openSupport
  };
}

export interface ControlCenterFinance {
  /** Kayıtlı brüt satış (ödenmiş, satış sayılan siparişler) — banka mutabakatı değildir */
  grossRecorded: Metric;
  /** Siparişte hesaplanmış platform komisyonu — fatura/mutabakat değildir */
  commissionCalculated: Metric;
  /** Hakediş inceleme sınıfları (classifyPayout) */
  payouts: Metric<Awaited<ReturnType<typeof getPayoutReviewSummary>>['categories']>;
}

export async function getControlCenterFinance(): Promise<ControlCenterFinance | null> {
  if (!isDatabaseConfigured()) return null;
  await ensureDbConnection();
  const [agg, payouts] = await Promise.all([
    metric(
      () => prisma.order.aggregate({ where: SALE_ORDER_WHERE, _sum: { total: true, commission: true } }),
      'finance.aggregate'
    ),
    metric(async () => (await getPayoutReviewSummary()).categories, 'finance.payouts')
  ]);
  const round = (n: number | null | undefined) => Math.round((n ?? 0) * 100) / 100;
  return {
    grossRecorded: agg.ok ? { ok: true, value: round(agg.value._sum.total) } : { ok: false },
    commissionCalculated: agg.ok ? { ok: true, value: round(agg.value._sum.commission) } : { ok: false },
    payouts
  };
}

/* ------------------------------------------------------------------ */
/* İşlem Merkezi                                                       */
/* ------------------------------------------------------------------ */

export type ActionKind =
  | 'event_approval'
  | 'organizer_application'
  | 'refund_request'
  | 'feed_review'
  | 'support_user'
  | 'support_organizer'
  | 'payout_review';

export interface ActionQueueDefinition {
  kind: ActionKind;
  title: string;
  description: string;
  /** Kayıtların ele alındığı mevcut admin sayfası */
  href: string;
  /** Bu kuyruğu görmek için gereken yetki; superAdminOnly ise yalnız süper admin */
  permission?: AdminPermission;
  superAdminOnly?: boolean;
  /** Finansal kuyruklar salt okunurdur */
  readOnly?: boolean;
}

export const ACTION_QUEUES: ActionQueueDefinition[] = [
  {
    kind: 'event_approval',
    title: 'Onay bekleyen etkinlikler',
    description: 'Organizatörlerin onaya gönderdiği etkinlikler.',
    href: '/admin/etkinlik-onay',
    permission: 'events.approve'
  },
  {
    kind: 'organizer_application',
    title: 'Organizatör başvuruları',
    description: 'Onay bekleyen organizatör hesapları.',
    href: '/admin/organizatorler',
    permission: 'organizers.manage'
  },
  {
    kind: 'refund_request',
    title: 'İade talepleri',
    description: 'Organizatörlerin açtığı, incelenmeyi bekleyen iade talepleri.',
    href: '/admin/iade-islemleri',
    permission: 'orders.refund'
  },
  {
    kind: 'feed_review',
    title: 'İncelenecek Feed içerikleri',
    description: 'Editör incelemesinde bekleyen haberler. Otomatik yayın kapalıdır.',
    href: '/admin/feed',
    permission: 'feed.manage'
  },
  {
    kind: 'support_user',
    title: 'Kullanıcı destek talepleri',
    description: 'Açık veya yanıtlanmış, kapanmamış talepler.',
    href: '/admin/destek?kaynak=kullanici',
    superAdminOnly: true
  },
  {
    kind: 'support_organizer',
    title: 'Organizatör destek talepleri',
    description: 'Organizatör panelinden açılmış, kapanmamış talepler.',
    href: '/admin/destek?kaynak=organizator',
    superAdminOnly: true
  },
  {
    kind: 'payout_review',
    title: 'İnceleme gerektiren hakedişler',
    description: 'Banka referansı, aktif fatura veya test şüphesi nedeniyle incelenmesi gereken kayıtlar. Salt okunur.',
    href: '/admin/muhasebe',
    permission: 'accounting.view',
    readOnly: true
  }
];

export function visibleActionQueues(
  access: Pick<AdminAccessContext, 'isSuperAdmin' | 'permissions'>
): ActionQueueDefinition[] {
  return ACTION_QUEUES.filter((q) =>
    q.superAdminOnly ? access.isSuperAdmin : q.permission ? hasAdminPermission(access as AdminAccessContext, q.permission) : false
  );
}

export interface ActionItem {
  id: string;
  title: string;
  subtitle?: string;
  status: string;
  createdAt: string;
  href: string;
}

export interface ActionQueueResult {
  queue: ActionQueueDefinition;
  count: Metric;
  latest: Metric<ActionItem[]>;
}

const LATEST = 5;

async function loadQueue(q: ActionQueueDefinition): Promise<ActionQueueResult> {
  switch (q.kind) {
    case 'event_approval': {
      const where = { deletedAt: null, status: 'pending' as const, listingType: 'internal' as const };
      const [count, latest] = await Promise.all([
        metric(() => prisma.event.count({ where }), q.kind),
        metric(
          async () =>
            (
              await prisma.event.findMany({
                where,
                orderBy: { updatedAt: 'asc' },
                take: LATEST,
                select: { id: true, title: true, updatedAt: true, organizer: { select: { name: true } } }
              })
            ).map((e) => ({
              id: e.id,
              title: e.title,
              subtitle: e.organizer?.name,
              status: 'Onay bekliyor',
              createdAt: e.updatedAt.toISOString(),
              href: `/admin/etkinlikler/${e.id}`
            })),
          q.kind
        )
      ]);
      return { queue: q, count, latest };
    }
    case 'organizer_application': {
      const where = { deletedAt: null, status: 'pending' as const };
      const [count, latest] = await Promise.all([
        metric(() => prisma.organizer.count({ where }), q.kind),
        metric(
          async () =>
            (
              await prisma.organizer.findMany({
                where,
                orderBy: { createdAt: 'asc' },
                take: LATEST,
                select: { id: true, name: true, createdAt: true }
              })
            ).map((o) => ({
              id: o.id,
              title: o.name,
              status: 'Başvuru',
              createdAt: o.createdAt.toISOString(),
              href: '/admin/organizatorler'
            })),
          q.kind
        )
      ]);
      return { queue: q, count, latest };
    }
    case 'refund_request': {
      const where = { status: 'pending' as const };
      const [count, latest] = await Promise.all([
        metric(() => prisma.orderRefundRequest.count({ where }), q.kind),
        metric(
          async () =>
            (
              await prisma.orderRefundRequest.findMany({
                where,
                orderBy: { createdAt: 'asc' },
                take: LATEST,
                select: { id: true, createdAt: true, orderId: true, organizer: { select: { name: true } } }
              })
            ).map((r) => ({
              id: r.id,
              title: `Sipariş #${r.orderId.replace(/-/g, '').slice(0, 8).toUpperCase()}`,
              subtitle: r.organizer?.name,
              status: 'İnceleme bekliyor',
              createdAt: r.createdAt.toISOString(),
              href: '/admin/iade-islemleri'
            })),
          q.kind
        )
      ]);
      return { queue: q, count, latest };
    }
    case 'feed_review': {
      const where = { deletedAt: null, status: 'review' as const };
      const [count, latest] = await Promise.all([
        metric(() => prisma.feedPost.count({ where }), q.kind),
        metric(
          async () =>
            (
              await prisma.feedPost.findMany({
                where,
                orderBy: { createdAt: 'asc' },
                take: LATEST,
                select: { id: true, title: true, createdAt: true }
              })
            ).map((p) => ({
              id: p.id,
              title: p.title,
              status: 'Editör incelemesi',
              createdAt: p.createdAt.toISOString(),
              href: `/admin/feed/${p.id}`
            })),
          q.kind
        )
      ]);
      return { queue: q, count, latest };
    }
    case 'support_user':
    case 'support_organizer': {
      const where = { deletedAt: null, status: { not: 'closed' as const } };
      const isUser = q.kind === 'support_user';
      const [count, latest] = await Promise.all([
        metric(
          () => (isUser ? prisma.userSupportTicket.count({ where }) : prisma.organizerSupportTicket.count({ where })),
          q.kind
        ),
        metric(async () => {
          const rows = isUser
            ? await prisma.userSupportTicket.findMany({
                where,
                orderBy: { createdAt: 'asc' },
                take: LATEST,
                select: { id: true, subject: true, status: true, createdAt: true }
              })
            : await prisma.organizerSupportTicket.findMany({
                where,
                orderBy: { createdAt: 'asc' },
                take: LATEST,
                select: { id: true, subject: true, status: true, createdAt: true }
              });
          return rows.map((t) => ({
            id: t.id,
            title: t.subject,
            status: SUPPORT_STATUS_LABELS[t.status] ?? t.status,
            createdAt: t.createdAt.toISOString(),
            href: q.href
          }));
        }, q.kind)
      ]);
      return { queue: q, count, latest };
    }
    case 'payout_review': {
      const count = await metric(async () => (await getPayoutReviewSummary()).categories.needs_review.count, q.kind);
      // Ayrıntı muhasebe sayfasında; burada yalnız sayı (salt okunur).
      return { queue: q, count, latest: { ok: true, value: [] } };
    }
  }
}

export const SUPPORT_STATUS_LABELS: Record<string, string> = {
  open: 'Açık',
  replied: 'Yanıtlandı',
  closed: 'Kapalı'
};

export async function getActionCenter(
  access: Pick<AdminAccessContext, 'isSuperAdmin' | 'permissions'>
): Promise<ActionQueueResult[] | null> {
  if (!isDatabaseConfigured()) return null;
  await ensureDbConnection();
  return Promise.all(visibleActionQueues(access).map(loadQueue));
}

/** Üst çubuktaki rozet: yetkili olunan kuyruklardaki toplam bekleyen iş. */
export function totalPending(results: ActionQueueResult[]): number {
  return results.reduce((sum, r) => sum + (r.count.ok ? r.count.value : 0), 0);
}

/**
 * Üst çubuk rozeti için hafif sayım: yalnız indeksli count sorguları.
 * Hakediş incelemesi (bütün hakedişlerin sınıflandırılmasını gerektirir) ve
 * kayıt listeleri burada yoktur. Herhangi bir hata → null.
 */
export async function countPendingActions(
  access: Pick<AdminAccessContext, 'isSuperAdmin' | 'permissions'>
): Promise<number | null> {
  if (!isDatabaseConfigured()) return null;
  try {
    await ensureDbConnection();
    const kinds = new Set(visibleActionQueues(access).map((q) => q.kind));
    const counts = await Promise.all([
      kinds.has('event_approval')
        ? prisma.event.count({ where: { deletedAt: null, status: 'pending', listingType: 'internal' } })
        : 0,
      kinds.has('organizer_application')
        ? prisma.organizer.count({ where: { deletedAt: null, status: 'pending' } })
        : 0,
      kinds.has('refund_request') ? prisma.orderRefundRequest.count({ where: { status: 'pending' } }) : 0,
      kinds.has('feed_review') ? prisma.feedPost.count({ where: { deletedAt: null, status: 'review' } }) : 0,
      kinds.has('support_user')
        ? prisma.userSupportTicket.count({ where: { deletedAt: null, status: 'open' } })
        : 0,
      kinds.has('support_organizer')
        ? prisma.organizerSupportTicket.count({ where: { deletedAt: null, status: 'open' } })
        : 0
    ]);
    return counts.reduce((a, b) => a + b, 0);
  } catch {
    return null;
  }
}
