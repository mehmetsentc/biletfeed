import { redirect } from 'next/navigation';
import { NotificationsPageClient } from '@/components/account/notifications-page-client';
import { getNotificationsByUser } from '@/lib/services/tickets';
import { verifySessionCookie } from '@/lib/auth/session';
import { createPageMetadata } from '@/lib/seo/metadata';

export const dynamic = 'force-dynamic';

export const metadata = createPageMetadata({
  noIndex: true,
  title: 'Bildirimler',
  path: '/bildirimler'
});

export default async function NotificationsPage() {
  const session = await verifySessionCookie();
  if (!session) redirect('/giris?redirect=/bildirimler');

  let notifications: Awaited<ReturnType<typeof getNotificationsByUser>> | null = null;
  try {
    notifications = await getNotificationsByUser(session.uid);
  } catch {
    notifications = null;
  }

  return (
    <div className="max-w-3xl space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Bildirimler</h1>
        <p className="mt-1 text-sm text-muted-foreground">Bilet, aktarım ve etkinlik güncellemeleriniz.</p>
      </header>
      {notifications === null ? (
        <p role="alert" className="rounded-xl bg-[var(--bf-danger-soft)] px-4 py-3 text-sm text-[var(--danger-text)]">
          Bildirimler şu an yüklenemedi. Lütfen sayfayı yenileyin.
        </p>
      ) : (
        <NotificationsPageClient key={session.uid} initialNotifications={notifications} />
      )}
    </div>
  );
}
