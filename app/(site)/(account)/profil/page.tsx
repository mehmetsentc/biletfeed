import Link from 'next/link';
import { redirect } from 'next/navigation';
import {
  Bell,
  Calendar,
  ChevronRight,
  Heart,
  LifeBuoy,
  MapPin,
  QrCode,
  Receipt,
  ShieldCheck,
  Ticket,
  UserCheck,
  UserPen
} from 'lucide-react';
import { verifySessionCookie } from '@/lib/auth/session';
import { getAccountOverview } from '@/lib/account/account-overview';
import { daysUntilLabel } from '@/lib/account/ticket-tabs';
import { formatEventDate, formatEventTime } from '@/lib/data/mock-events';
import { EventCoverFrame } from '@/components/events/event-cover-media';
import { EmptyState } from '@/components/ui/empty-state';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { createPageMetadata } from '@/lib/seo/metadata';

export const dynamic = 'force-dynamic';

export const metadata = createPageMetadata({
  noIndex: true,
  title: 'Hesabım',
  path: '/profil'
});

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .map((p) => p[0])
      .join('')
      .slice(0, 2)
      .toLocaleUpperCase('tr') || 'BF'
  );
}

function Stat({
  href,
  label,
  value,
  icon: Icon
}: {
  href: string;
  label: string;
  value: number | null;
  icon: typeof Ticket;
}) {
  return (
    <Link
      href={href}
      className="flex items-center gap-3 rounded-[var(--radius-card)] border border-border bg-card p-4 shadow-[var(--shadow-sm)] transition-colors hover:bg-[var(--bf-muted-surface)]/60 focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]"
    >
      <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-[var(--bf-muted-surface)]" aria-hidden>
        <Icon className="size-5" />
      </span>
      <span className="min-w-0">
        <span className="block text-2xl font-bold tabular-nums leading-none">{value ?? '—'}</span>
        <span className="mt-1 block truncate text-xs text-muted-foreground">
          {label}
          {value === null ? ' · yüklenemedi' : ''}
        </span>
      </span>
    </Link>
  );
}

const ORDER_LABEL: Record<string, string> = {
  paid: 'Tamamlandı',
  pending: 'Ödeme bekleniyor',
  expired: 'Süresi doldu',
  cancelled: 'İptal edildi',
  refunded: 'İade edildi'
};

export default async function AccountHomePage() {
  const session = await verifySessionCookie();
  if (!session) redirect('/giris?redirect=/profil');

  const o = await getAccountOverview(session.uid, session.email);
  const name = o.profile?.displayName || 'BiletFeed kullanıcısı';

  const quick = [
    { href: '/biletlerim', label: 'Biletlerim', icon: Ticket },
    { href: '/siparislerim', label: 'Siparişlerim', icon: Receipt },
    { href: '/profil/bilgilerim', label: 'Bilgilerimi düzenle', icon: UserPen },
    { href: '/profil/guvenlik', label: 'Güvenlik ve oturumlar', icon: ShieldCheck },
    { href: '/profil/destek', label: 'Destek', icon: LifeBuoy }
  ];

  return (
    <div className="max-w-5xl space-y-6">
      <header className="flex items-center gap-4">
        <Avatar className="size-14 shrink-0 md:size-16">
          {o.profile?.photoURL ? <AvatarImage src={o.profile.photoURL} alt="" /> : null}
          <AvatarFallback className="bg-primary font-bold text-primary-foreground">{initials(name)}</AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">Hoş geldiniz</p>
          <h1 className="truncate text-2xl font-bold tracking-tight md:text-3xl">{name}</h1>
        </div>
      </header>

      {o.nextTicket ? (
        <section
          aria-label="Sıradaki etkinliğiniz"
          className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-card shadow-[var(--shadow-sm)]"
        >
          <div className="flex flex-col sm:flex-row">
            {o.nextTicket.eventImage ? (
              <EventCoverFrame src={o.nextTicket.eventImage} alt="" sizes="(max-width: 640px) 100vw, 224px" className="aspect-[16/9] w-full bg-muted sm:aspect-auto sm:w-56" unoptimized />
            ) : (
              <div className="aspect-[16/9] w-full bg-[var(--bf-muted-surface)] sm:aspect-auto sm:w-56" aria-hidden />
            )}
            <div className="flex min-w-0 flex-1 flex-col gap-2 p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Sıradaki etkinlik · {daysUntilLabel(o.nextTicket.eventDate)}
              </p>
              <h2 className="line-clamp-2 text-xl font-bold tracking-tight">{o.nextTicket.eventTitle}</h2>
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Calendar className="size-4 shrink-0" aria-hidden />
                {formatEventDate(o.nextTicket.eventDate)} · {formatEventTime(o.nextTicket.eventDate)}
              </p>
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <MapPin className="size-4 shrink-0" aria-hidden />
                {o.nextTicket.venue}, {o.nextTicket.city}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Link
                  href={`/biletlerim/${o.nextTicket.id}`}
                  className="inline-flex min-h-11 items-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground hover:opacity-90 focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus)]"
                >
                  <QrCode className="size-4" aria-hidden />
                  QR biletini aç
                </Link>
                <Link
                  href="/biletlerim"
                  className="inline-flex min-h-11 items-center rounded-full border border-border px-5 text-sm font-semibold hover:bg-[var(--bf-muted-surface)]"
                >
                  Tüm biletler
                </Link>
              </div>
            </div>
          </div>
        </section>
      ) : o.activeTicketCount === 0 ? (
        <EmptyState
          icon={Ticket}
          title="Yaklaşan biletiniz yok"
          description="Şehrinizdeki konser, tiyatro ve festivalleri keşfedin; aldığınız biletler burada, girişe hazır olarak görünür."
          action={{ label: 'Etkinlikleri keşfet', href: '/etkinlikler' }}
          secondaryAction={{ label: 'Geçmiş biletlerim', href: '/biletlerim' }}
        />
      ) : null}

      <section aria-label="Hesap özeti" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat href="/biletlerim" label="Yaklaşan bilet" value={o.activeTicketCount} icon={Ticket} />
        <Stat href="/favorilerim" label="Favori etkinlik" value={o.favoriteCount} icon={Heart} />
        <Stat href="/takip-ettiklerim" label="Takip edilen organizatör" value={o.followedCount} icon={UserCheck} />
        <Stat href="/bildirimler" label="Okunmamış bildirim" value={o.unreadCount} icon={Bell} />
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
        <section className="rounded-[var(--radius-card)] border border-border bg-card p-4 shadow-[var(--shadow-sm)] md:p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold">Son siparişler</h2>
            <Link href="/siparislerim" className="text-sm font-semibold text-[var(--bf-text-link)] hover:underline">
              Tümü
            </Link>
          </div>
          {o.recentOrders === null ? (
            <p role="alert" className="mt-3 text-sm text-[var(--danger-text)]">Siparişler şu an yüklenemedi.</p>
          ) : o.recentOrders.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">Henüz siparişiniz yok.</p>
          ) : (
            <ul className="mt-2 divide-y divide-border">
              {o.recentOrders.map((r) => (
                <li key={r.id}>
                  <Link href="/siparislerim" className="flex items-center gap-3 py-3 hover:opacity-80">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{r.event.title}</span>
                      <span className="block text-xs text-muted-foreground">
                        {r.shortId} · {r.createdAt.toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul' })} · {ORDER_LABEL[r.status]}
                      </span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <nav aria-label="Hızlı işlemler" className="rounded-[var(--radius-card)] border border-border bg-card p-2 shadow-[var(--shadow-sm)]">
          <ul>
            {quick.map(({ href, label, icon: Icon }) => (
              <li key={href}>
                <Link href={href} className="flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium hover:bg-[var(--bf-muted-surface)]">
                  <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="flex-1">{label}</span>
                  <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </div>
  );
}
