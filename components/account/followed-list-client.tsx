'use client';

import { useState } from 'react';
import Link from 'next/link';
import { BadgeCheck, Building2, MapPin, Mic2 } from 'lucide-react';
import { SafeImage } from '@/components/shared/safe-image';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';

export type FollowedOrganizerItem = {
  id: string;
  slug: string;
  name: string;
  logo?: string;
  verified: boolean;
  eventCount: number;
};

export type FollowedVenueItem = { id: string; slug: string; name: string; city: string; image?: string };

type Row = { kind: 'organizer' | 'venue'; id: string; href: string; name: string; image?: string; sub: string; verified?: boolean };

/** Takibi bırak — mevcut `POST /api/follows` (toggle) ucunu kullanır; başarısızsa satır geri gelir. */
export function FollowedListClient({
  organizers,
  venues
}: {
  organizers: FollowedOrganizerItem[];
  venues: FollowedVenueItem[];
}) {
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function unfollow(row: Row) {
    setPending(row.id);
    setError(null);
    try {
      const res = await fetch('/api/follows', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: row.kind, targetId: row.id })
      });
      const data = (await res.json().catch(() => ({}))) as { active?: boolean; error?: string };
      if (!res.ok || data.active !== false) throw new Error(data.error || 'Takip bırakılamadı');
      setRemoved((prev) => new Set(prev).add(row.id));
    } catch (e) {
      setError(`${row.name}: ${e instanceof Error ? e.message : 'Takip bırakılamadı'}`);
    } finally {
      setPending(null);
    }
  }

  const sections: { title: string; icon: typeof Mic2; rows: Row[]; empty: string }[] = [
    {
      title: 'Organizatörler',
      icon: Mic2,
      empty: 'Takip ettiğiniz organizatör yok. Organizatör sayfasındaki "Takip et" ile yeni etkinliklerinden haberdar olun.',
      rows: organizers.map((o) => ({
        kind: 'organizer',
        id: o.id,
        href: `/organizator/${o.slug}`,
        name: o.name,
        image: o.logo,
        verified: o.verified,
        sub: o.eventCount > 0 ? `${o.eventCount} etkinlik` : 'Yayında etkinlik yok'
      }))
    },
    {
      title: 'Mekânlar',
      icon: Building2,
      empty: 'Takip ettiğiniz mekân yok.',
      rows: venues.map((v) => ({ kind: 'venue', id: v.id, href: `/mekanlar/${v.slug}`, name: v.name, image: v.image, sub: v.city }))
    }
  ];

  return (
    <div className="space-y-6">
      {error && (
        <p role="alert" className="rounded-xl bg-[var(--bf-danger-soft)] px-4 py-3 text-sm text-[var(--danger-text)]">
          {error}
        </p>
      )}
      {sections.map(({ title, icon: Icon, rows, empty }) => {
        const visible = rows.filter((r) => !removed.has(r.id));
        return (
          <section key={title} className="rounded-[var(--radius-card)] border border-border bg-card p-4 shadow-[var(--shadow-sm)] md:p-5">
            <h2 className="flex items-center gap-2 font-semibold">
              <Icon className="size-4" aria-hidden />
              {title}
              <span className="text-sm font-normal text-muted-foreground">({visible.length})</span>
            </h2>
            {visible.length === 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">{empty}</p>
            ) : (
              <ul className="mt-3 divide-y divide-border">
                {visible.map((r) => (
                  <li key={r.id} className="flex items-center gap-3 py-3">
                    <Link href={r.href} className="flex min-w-0 flex-1 items-center gap-3 hover:opacity-80">
                      <span className="relative size-11 shrink-0 overflow-hidden rounded-full bg-[var(--bf-muted-surface)]">
                        {r.image ? (
                          <SafeImage src={r.image} alt="" fill className="object-cover" sizes="44px" fallback={<span className="flex size-full items-center justify-center"><Icon className="size-4" /></span>} />
                        ) : (
                          <span className="flex size-full items-center justify-center text-muted-foreground">
                            <Icon className="size-4" aria-hidden />
                          </span>
                        )}
                      </span>
                      <span className="min-w-0">
                        <span className="flex items-center gap-1 truncate text-sm font-semibold">
                          <span className="truncate">{r.name}</span>
                          {r.verified && <BadgeCheck className="size-4 shrink-0 text-[var(--bf-info)]" aria-label="Doğrulanmış organizatör" />}
                        </span>
                        <span className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                          {r.kind === 'venue' && <MapPin className="size-3" aria-hidden />}
                          {r.sub}
                        </span>
                      </span>
                    </Link>
                    <Button
                      variant="outline"
                      size="sm"
                      className="min-h-10 shrink-0"
                      disabled={pending === r.id}
                      onClick={() => void unfollow(r)}
                      aria-label={`${r.name} takibini bırak`}
                    >
                      {pending === r.id ? '…' : 'Takibi bırak'}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
      {organizers.length === 0 && venues.length === 0 && (
        <EmptyState
          size="compact"
          title="Henüz kimseyi takip etmiyorsunuz"
          description="Sevdiğiniz organizatör ve mekânları takip edin; yeni etkinlikleri kaçırmayın."
          action={{ label: 'Organizatörleri keşfet', href: '/organizatorler' }}
        />
      )}
    </div>
  );
}
