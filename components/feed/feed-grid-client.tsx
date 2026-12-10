'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { FeedLeadStory } from '@/components/feed/feed-lead-story';
import { FeedFeatureTile } from '@/components/feed/feed-feature-tile';
import { FeedStoryRow } from '@/components/feed/feed-story-row';
import { FeedRecentSidebar } from '@/components/feed/feed-recent-sidebar';
import { FeedSearchInput } from '@/components/feed/feed-search-input';
import { FeedRailSection } from '@/components/feed/feed-rail-section';
import { Button } from '@/components/ui/button';
import { appendUniqueById } from '@/lib/feed/pagination';
import type { FeedHomeSections } from '@/lib/feed/sections';
import type { FeedPostCard } from '@/lib/feed/types';

/**
 * Geri gelişte (tarayıcı geri tuşu) yüklenmiş ek sayfa SAYISI ve kaydırma konumu
 * geri yüklenir. Kart içeriği saklanmaz: sayfalar sunucudan, yayın kapısından
 * geçerek yeniden çekilir — arada yayından kaldırılan haber geri gelmez.
 * Yalnız oturum (sekme) depolaması; kullanıcıya ait veri yok.
 */
const RESTORE_TTL_MS = 30 * 60_000;
const RESTORE_MAX_PAGES = 5;
let lastPopStateAt = 0;
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    lastPopStateAt = Date.now();
  });
}

type SavedState = { pages: number; scrollY: number; at: number; head: string | null };

async function fetchFeedPage(cursor: string, categorySlug?: string) {
  const params = new URLSearchParams({ cursor });
  if (categorySlug) params.set('category', categorySlug);
  const res = await fetch(`/api/feed?${params.toString()}`);
  if (!res.ok) throw new Error(String(res.status));
  return (await res.json()) as { posts: FeedPostCard[]; nextCursor: string | null };
}

function storageKey(categorySlug?: string) {
  return `bf-feed:v2:${categorySlug || 'tumu'}`;
}

function loadMoreHref(cursor: string, categorySlug?: string) {
  const params = new URLSearchParams();
  if (categorySlug) params.set('kategori', categorySlug);
  params.set('devam', cursor);
  return `/feed?${params.toString()}`;
}

export function FeedGridClient({
  sections,
  initialCursor,
  categorySlug
}: {
  sections: FeedHomeSections;
  initialCursor: string | null;
  categorySlug?: string;
}) {
  const reserved = useMemo(() => new Set(sections.reservedIds), [sections.reservedIds]);
  const [extra, setExtra] = useState<FeedPostCard[]>([]);
  const [pagesLoaded, setPagesLoaded] = useState(0);
  const [cursor, setCursor] = useState(initialCursor);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [announce, setAnnounce] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<FeedPostCard[] | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const searchSeq = useRef(0);
  const isSearchMode = searchResults !== null || searchQuery.trim().length > 0;
  const latest = useMemo(() => appendUniqueById(sections.latest, extra), [sections.latest, extra]);
  const headId = sections.lead?.id ?? null;

  // Kategori veya ilk sayfa değişince sıfırla; geri gelişte sayfaları sunucudan yeniden çek.
  useEffect(() => {
    let cancelled = false;
    setExtra([]);
    setPagesLoaded(0);
    setCursor(initialCursor);
    setLoadError(false);
    setSearchQuery('');
    setSearchResults(null);
    if (Date.now() - lastPopStateAt > 3000) return;
    let saved: SavedState | null = null;
    try {
      const raw = sessionStorage.getItem(storageKey(categorySlug));
      saved = raw ? (JSON.parse(raw) as SavedState) : null;
    } catch {
      saved = null;
    }
    if (!saved || Date.now() - saved.at > RESTORE_TTL_MS || saved.head !== headId) return;
    const target = Math.min(Math.max(0, Math.floor(saved.pages) || 0), RESTORE_MAX_PAGES);
    const scrollY = saved.scrollY;
    void (async () => {
      let next = initialCursor;
      let acc: FeedPostCard[] = [];
      let loaded = 0;
      try {
        while (next && loaded < target) {
          const data = await fetchFeedPage(next, categorySlug);
          acc = appendUniqueById(acc, (data.posts ?? []).filter((p) => !reserved.has(p.id)));
          next = data.nextCursor;
          loaded += 1;
        }
      } catch {
        /* yeniden çekilemeyen sayfalar gösterilmez */
      }
      if (cancelled) return;
      setExtra(acc);
      setPagesLoaded(loaded);
      setCursor(next);
      requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, scrollY)));
    })();
    return () => {
      cancelled = true;
    };
  }, [categorySlug, initialCursor, headId, reserved]);

  const saveForReturn = useCallback(() => {
    try {
      const state: SavedState = { pages: pagesLoaded, scrollY: window.scrollY, at: Date.now(), head: headId };
      sessionStorage.setItem(storageKey(categorySlug), JSON.stringify(state));
      sessionStorage.removeItem(`bf-feed:v1:${categorySlug || 'tumu'}`);
      sessionStorage.setItem('bf-feed:from', String(Date.now()));
    } catch {
      /* depolama kapalı: geri gelişte yalnız ilk sayfa */
    }
  }, [pagesLoaded, headId, categorySlug]);

  const loadMore = useCallback(async () => {
    if (!cursor || loading || isSearchMode) return;
    setLoading(true);
    setLoadError(false);
    try {
      const data = await fetchFeedPage(cursor, categorySlug);
      const incoming = (data.posts ?? []).filter((p) => !reserved.has(p.id));
      setExtra((prev) => appendUniqueById(prev, incoming));
      setPagesLoaded((n) => n + 1);
      setCursor(data.nextCursor);
      setAnnounce(
        incoming.length > 0 ? `${incoming.length} haber daha yüklendi` : 'Yeni haber yok'
      );
    } catch {
      setLoadError(true);
      setAnnounce('Daha fazla haber yüklenemedi');
    } finally {
      setLoading(false);
    }
  }, [cursor, loading, isSearchMode, categorySlug, reserved]);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults(null);
      setSearchLoading(false);
      setSearchError(false);
      return;
    }
    const seq = ++searchSeq.current;
    setSearchLoading(true);
    setSearchError(false);
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const params = new URLSearchParams({ q });
          if (categorySlug) params.set('category', categorySlug);
          const res = await fetch(`/api/feed?${params.toString()}`);
          if (!res.ok) throw new Error(String(res.status));
          const data = (await res.json()) as { posts: FeedPostCard[] };
          if (seq !== searchSeq.current) return;
          setSearchResults(data.posts ?? []);
        } catch {
          if (seq === searchSeq.current) {
            setSearchResults([]);
            setSearchError(true);
          }
        } finally {
          if (seq === searchSeq.current) setSearchLoading(false);
        }
      })();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery, categorySlug]);

  // Otomatik yükleme yalnız bir hata yokken; klavye/ekran okuyucu için düğme her zaman var.
  useEffect(() => {
    if (!cursor || isSearchMode || loadError) return;
    const node = sentinelRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore();
      },
      { rootMargin: '480px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [cursor, loadMore, isSearchMode, loadError]);

  const emptyHome = !sections.lead;

  return (
    <div className="space-y-8 md:space-y-10" onClickCapture={(e) => {
      if ((e.target as HTMLElement).closest('a[href^="/feed/"]')) saveForReturn();
    }}>
      <FeedSearchInput value={searchQuery} onChange={setSearchQuery} loading={searchLoading} />

      <p className="sr-only" aria-live="polite">
        {announce}
      </p>

      {isSearchMode ? (
        <section aria-label="Arama sonuçları">
          <div className="mb-1 flex items-end justify-between gap-3 border-b border-border pb-3">
            <h2 className="text-lg font-extrabold tracking-tight text-foreground md:text-xl">Arama sonuçları</h2>
            {searchResults ? (
              <span className="text-xs tabular-nums text-muted-foreground">{searchResults.length} sonuç</span>
            ) : null}
          </div>
          {searchError ? (
            <div role="alert" className="mt-4 flex items-center gap-2 text-sm text-[var(--danger-text)]">
              <AlertTriangle className="size-4" aria-hidden /> Arama şu an yapılamadı. Biraz sonra tekrar deneyin.
            </div>
          ) : searchResults && searchResults.length === 0 ? (
            <div className="mt-6 rounded-2xl border border-dashed border-border bg-card px-6 py-12 text-center">
              <p className="font-semibold text-foreground">Aramanızla eşleşen haber yok</p>
              <p className="mt-2 text-sm text-muted-foreground">Farklı bir kelime deneyin veya kategori filtresini kaldırın.</p>
              <Button className="mt-5" variant="outline" onClick={() => setSearchQuery('')}>
                Aramayı temizle
              </Button>
            </div>
          ) : (
            <div>
              {(searchResults ?? []).map((post) => (
                <FeedStoryRow key={post.id} post={post} />
              ))}
            </div>
          )}
        </section>
      ) : emptyHome ? (
        <div className="rounded-2xl border border-dashed border-border bg-card px-6 py-16 text-center">
          <p className="text-lg font-semibold text-foreground">
            {categorySlug ? 'Bu kategoride henüz haber yok' : 'Henüz yayınlanmış haber yok'}
          </p>
          <p className="mt-2 text-sm text-muted-foreground">
            {categorySlug
              ? 'Bu kategoride yayınlanan haberler burada görünecek.'
              : 'Editöryel ekip yeni hikâyeler yayınladığında burada görünecek.'}
          </p>
          {categorySlug ? (
            <Button asChild className="mt-6">
              <Link href="/feed">Tüm gündeme dön</Link>
            </Button>
          ) : null}
        </div>
      ) : (
        <>
          <section aria-label="Manşet">
            <FeedLeadStory post={sections.lead!} />
          </section>

          {sections.featured.length > 0 ? (
            <section aria-labelledby="feed-one-cikanlar">
              <h2 id="feed-one-cikanlar" className="mb-4 text-sm font-bold uppercase tracking-[0.14em] text-muted-foreground">
                Öne çıkanlar
              </h2>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {sections.featured.map((post) => (
                  <FeedFeatureTile key={post.id} post={post} />
                ))}
              </div>
            </section>
          ) : null}

          {sections.rails.map((rail) => (
            <FeedRailSection
              key={rail.slug}
              id={`feed-raf-${rail.slug}`}
              title={rail.label}
              href={`/feed?kategori=${encodeURIComponent(rail.slug)}`}
              posts={rail.posts}
            />
          ))}

          {sections.video.length > 0 ? (
            <FeedRailSection id="feed-raf-video" title="Video" posts={sections.video} variant="video" />
          ) : null}

          {/* Telefon/tablet: trend sonsuz akıştan ÖNCE (sonra olsa erişilemez). */}
          {sections.trend.length > 0 ? (
            <div className="xl:hidden">
              <FeedRailSection id="feed-raf-trend" title="Trend" posts={sections.trend} variant="compact" />
            </div>
          ) : null}

          <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_260px] xl:gap-10">
            <section aria-labelledby="feed-son-haberler">
              {latest.length > 0 ? (
                <>
                  <div className="mb-1 flex items-end justify-between gap-3 border-b border-border pb-3">
                    <h2 id="feed-son-haberler" className="text-lg font-extrabold tracking-tight text-foreground md:text-xl">
                      Son haberler
                    </h2>
                  </div>
                  <div>
                    {latest.map((post) => (
                      <FeedStoryRow key={post.id} post={post} />
                    ))}
                  </div>
                </>
              ) : (
                <h2 id="feed-son-haberler" className="sr-only">
                  Son haberler
                </h2>
              )}

              <div ref={sentinelRef} className="flex flex-col items-center gap-3 py-6">
                {loadError ? (
                  <div role="alert" className="flex flex-col items-center gap-3 text-center">
                    <p className="flex items-center gap-2 text-sm text-[var(--danger-text)]">
                      <AlertTriangle className="size-4" aria-hidden /> Daha fazla haber yüklenemedi.
                    </p>
                    <Button variant="outline" onClick={() => void loadMore()}>
                      Tekrar dene
                    </Button>
                  </div>
                ) : cursor ? (
                  <Button asChild variant="outline" aria-busy={loading}>
                    {/* JS yoksa sunucu sayfası (?devam=) açılır; JS varsa yerinde yüklenir. */}
                    <a
                      href={loadMoreHref(cursor, categorySlug)}
                      onClick={(e) => {
                        e.preventDefault();
                        void loadMore();
                      }}
                    >
                      {loading ? (
                        <>
                          <Loader2 className="size-4 animate-spin" aria-hidden /> Yükleniyor…
                        </>
                      ) : (
                        'Daha fazla haber'
                      )}
                    </a>
                  </Button>
                ) : (
                  <span className="text-sm text-muted-foreground">Gündemin sonuna geldiniz</span>
                )}
              </div>
            </section>

            {sections.trend.length > 0 ? (
              <div className="hidden xl:block">
                <div className="sticky top-24">
                  <FeedRecentSidebar posts={sections.trend} />
                </div>
              </div>
            ) : null}
          </div>

        </>
      )}
    </div>
  );
}
