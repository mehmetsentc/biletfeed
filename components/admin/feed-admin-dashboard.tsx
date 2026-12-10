'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Download,
  ImageOff,
  Loader2,
  Palette,
  Pencil,
  Plus,
  Sparkles,
  StarOff,
  Trash2,
  X
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FeedCoverImage } from '@/components/feed/feed-cover-image';
import type { EditorialQueueItem } from '@/lib/feed/types';
import {
  FEED_ADMIN_STATS_PERIODS,
  isMissingFeedCoverImage,
  type FeedAdminStatsPeriodDays
} from '@/lib/feed/constants';
import { adminHref, getSiteUrl } from '@/lib/config/domain';
import { cn } from '@/lib/utils';

type FeedAdminTopPost = {
  id: string;
  slug: string;
  title: string;
  viewCount: number;
  ctaClickCount: number;
};

type FeedStats = {
  published: number;
  inReview: number;
  queuePending: number;
  missingImages: number;
  lowQualityCount: number;
  periodDays: FeedAdminStatsPeriodDays;
  periodPublished: number;
  totalViews: number;
  totalCtaClicks: number;
  engagementNote: string;
  topByViews?: FeedAdminTopPost[];
  topByCta?: FeedAdminTopPost[];
};

type AdminPost = {
  id: string;
  slug: string;
  title: string;
  status: string;
  contentType: string;
  coverImage: string;
  sourceUrl: string | null;
  viewCount: number;
  ctaClickCount: number;
  likeCount: number;
  publishedAt: string | null;
  createdAt: string;
  isFeatured: boolean;
  qualityLow?: boolean;
  qualityScore?: number;
  editorial?: {
    aiAssisted: boolean;
    license: string;
    coverRights: string | null;
    factCheckOk: boolean | null;
    factIssues: string[];
    relation: string | null;
    matchedArtistCount: number;
    suggestedEventIds: string[];
    approvedBy: string | null;
    approvedAt: string | null;
    rejectedBy: string | null;
  };
};

const LICENSE_CHIP: Record<string, string> = {
  owned: 'Kendi verimiz',
  licensed: 'Lisanslı',
  press_release: 'Basın bülteni',
  facts_only: 'Yalnızca olgu',
  unverified: 'İzin doğrulanmadı',
  not_permitted: 'İzin yok'
};

type AiDraft = {
  title: string;
  headline: string;
  summary: string;
  content: string;
  contentType: string;
  tags: string[];
  seoTitle: string;
  seoDescription: string;
  seoKeywords: string[];
  readingTimeMinutes?: number;
  isFeatured?: boolean;
  meta?: {
    editorId: string;
    editorLabel: string;
    provider: string;
    model: string;
  };
};

function truncateLabel(title: string, max = 22): string {
  const t = title.trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max - 1)}…`;
}

export function FeedAdminDashboard() {
  const [stats, setStats] = useState<FeedStats | null>(null);
  const [posts, setPosts] = useState<AdminPost[]>([]);
  const [queue, setQueue] = useState<EditorialQueueItem[]>([]);
  const [altTitles, setAltTitles] = useState<Record<string, string[]>>({});
  const [loading, setLoading] = useState(true);
  const [periodDays, setPeriodDays] = useState<FeedAdminStatsPeriodDays>(30);
  const [actionId, setActionId] = useState<string | null>(null);
  const [showMissingOnly, setShowMissingOnly] = useState(false);
  const [showQualityLowOnly, setShowQualityLowOnly] = useState(false);
  const [autoPublishing, setAutoPublishing] = useState(false);
  const [autoPublishSummary, setAutoPublishSummary] = useState<string | null>(null);
  const [batchProcessing, setBatchProcessing] = useState(false);
  const [batchRemaining, setBatchRemaining] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkUnfeaturing, setBulkUnfeaturing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionInfo, setActionInfo] = useState<string | null>(null);

  const load = useCallback(async (missingImage: boolean, period: FeedAdminStatsPeriodDays) => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('period', String(period));
      if (missingImage) params.set('missingImage', '1');
      const res = await fetch(`/api/admin/feed?${params.toString()}`);
      const data = (await res.json()) as {
        stats: FeedStats;
        posts: AdminPost[];
        queue: EditorialQueueItem[];
      };
      setStats(data.stats);
      setPosts(data.posts);
      setQueue(data.queue);
      setSelectedIds(new Set());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(showMissingOnly, periodDays);
  }, [load, showMissingOnly, periodDays]);

  const qualityLowCount = stats?.lowQualityCount ?? posts.filter((p) => p.qualityLow).length;

  const viewsChartData = useMemo(
    () =>
      (stats?.topByViews ?? []).map((row) => ({
        id: row.id,
        name: truncateLabel(row.title),
        fullTitle: row.title,
        views: row.viewCount
      })),
    [stats?.topByViews]
  );

  const displayPosts = useMemo(() => {
    let rows = posts;
    if (showQualityLowOnly) {
      rows = rows.filter((p) => p.qualityLow);
    }
    if (showQualityLowOnly) {
      return [...rows].sort((a, b) => (a.qualityScore ?? 100) - (b.qualityScore ?? 100));
    }
    return rows;
  }, [posts, showQualityLowOnly]);

  async function publishPost(postId: string) {
    const post = posts.find((p) => p.id === postId);
    if (post && isMissingFeedCoverImage(post.coverImage)) {
      setActionError('Görsel eksik — yayınlamak için önce kapak görseli ekleyin.');
      return;
    }
    setActionId(postId);
    setActionError(null);
    try {
      const res = await fetch('/api/admin/feed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId })
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setActionError(data.error ?? 'Yayınlanamadı');
        return;
      }
      await load(showMissingOnly, periodDays);
    } finally {
      setActionId(null);
    }
  }

  async function editorialAction(body: Record<string, unknown>, key: string): Promise<Record<string, unknown> | null> {
    setActionId(key);
    setActionError(null);
    try {
      const res = await fetch('/api/admin/feed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = (await res.json()) as Record<string, unknown> & { error?: string };
      if (!res.ok) {
        setActionError(data.error ?? 'İşlem başarısız');
        return null;
      }
      return data;
    } finally {
      setActionId(null);
    }
  }

  async function rejectPost(postId: string) {
    const reason = window.prompt('Red gerekçesi (en az 5 karakter):');
    if (!reason || reason.trim().length < 5) return;
    if (await editorialAction({ action: 'reject', postId, reason: reason.trim() }, postId)) {
      await load(showMissingOnly, periodDays);
    }
  }

  async function schedulePost(postId: string) {
    const raw = window.prompt('Yayın zamanı (YYYY-AA-GG SS:DD, Türkiye saati):');
    if (!raw) return;
    const m = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/);
    if (!m) {
      setActionError('Biçim: 2026-12-24 20:00');
      return;
    }
    const publishAt = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00+03:00`;
    if (await editorialAction({ action: 'schedule', postId, publishAt }, postId)) {
      await load(showMissingOnly, periodDays);
    }
  }

  async function suggestTitles(postId: string) {
    const data = await editorialAction({ action: 'alt-titles', postId }, postId);
    const titles = (data?.titles as string[] | undefined) ?? [];
    setAltTitles((prev) => ({ ...prev, [postId]: titles }));
  }

  async function draftFromQueue(queueId: string) {
    if (await editorialAction({ action: 'draft-from-queue', queueId }, queueId)) {
      await load(showMissingOnly, periodDays);
    }
  }

  async function deletePost(postId: string) {
    if (!confirm('Bu haberi silmek istediğinize emin misiniz?')) return;
    setActionId(postId);
    setActionError(null);
    try {
      await fetch(`/api/admin/feed/${postId}`, { method: 'DELETE' });
      await load(showMissingOnly, periodDays);
    } finally {
      setActionId(null);
    }
  }

  async function unfeaturePost(postId: string) {
    setActionId(postId);
    setActionError(null);
    setActionInfo(null);
    try {
      const res = await fetch(`/api/admin/feed/${postId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isFeatured: false })
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setActionError(data.error ?? 'Öne çıkarma kaldırılamadı');
        return;
      }
      setActionInfo('Öne çıkarma kaldırıldı.');
      await load(showMissingOnly, periodDays);
    } finally {
      setActionId(null);
    }
  }

  async function pullCoverFromSource(postId: string) {
    setActionId(postId);
    setActionError(null);
    setActionInfo(null);
    try {
      const res = await fetch('/api/admin/feed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'fetch-cover', postId })
      });
      const data = (await res.json()) as {
        error?: string;
        message?: string;
        fetched?: boolean;
      };
      if (!res.ok || !data.fetched) {
        setActionError(
          data.error ??
            'Kaynakta og:image bulunamadı. Manuel kapak ekleyin; kapaksız yayınlanamaz.'
        );
        return;
      }
      setActionInfo(data.message ?? 'Kapak kaynaktan alındı.');
      await load(showMissingOnly, periodDays);
    } finally {
      setActionId(null);
    }
  }

  async function generateBrandedCover(postId: string) {
    setActionId(postId);
    setActionError(null);
    setActionInfo(null);
    try {
      const res = await fetch('/api/admin/feed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'generate-branded-cover', postId })
      });
      const data = (await res.json()) as {
        error?: string;
        message?: string;
        generated?: boolean;
      };
      if (!res.ok || !data.generated) {
        setActionError(
          data.error ?? 'Marka kapak üretilemedi. Manuel kapak ekleyin; kapaksız yayınlanamaz.'
        );
        return;
      }
      setActionInfo(data.message ?? 'Marka kapak üretildi.');
      await load(showMissingOnly, periodDays);
    } finally {
      setActionId(null);
    }
  }

  async function regenerateWithCategoryEditor(postId: string) {
    if (
      !confirm(
        'Bu haber kategori editörü (DeepSeek) ile yeniden yazılacak ve kaydedilecek. Kapak ve yayın durumu değişmez. Devam?'
      )
    ) {
      return;
    }
    setActionId(postId);
    setActionError(null);
    setActionInfo(null);
    try {
      const regenRes = await fetch(`/api/admin/feed/${postId}/ai-regenerate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const regenData = (await regenRes.json()) as {
        draft?: AiDraft;
        editor?: { id: string; label: string };
        error?: string;
      };
      if (!regenRes.ok || !regenData.draft) {
        setActionError(regenData.error ?? 'AI yeniden yazma başarısız');
        return;
      }

      const draft = regenData.draft;
      const post = posts.find((p) => p.id === postId);
      const coverOk = post ? !isMissingFeedCoverImage(post.coverImage) : false;

      const patchRes = await fetch(`/api/admin/feed/${postId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: draft.title,
          headline: draft.headline,
          summary: draft.summary.slice(0, 500),
          content: draft.content,
          contentType: draft.contentType,
          tags: draft.tags,
          ...(coverOk && draft.isFeatured === true ? { isFeatured: true } : {}),
          seo: {
            title: draft.seoTitle.slice(0, 70),
            description: draft.seoDescription.slice(0, 200),
            keywords: (draft.seoKeywords ?? []).slice(0, 12)
          },
          ...(draft.readingTimeMinutes
            ? { readingTimeMinutes: draft.readingTimeMinutes }
            : {}),
          ...(draft.meta
            ? {
                aiProvider: String(draft.meta.provider),
                aiModel: String(draft.meta.model),
                aiMetadata: {
                  editorId: draft.meta.editorId,
                  editorLabel: draft.meta.editorLabel,
                  ranAt: new Date().toISOString(),
                  source: 'admin-list-regenerate'
                }
              }
            : {})
        })
      });
      const patchData = (await patchRes.json()) as { error?: string };
      if (!patchRes.ok) {
        setActionError(patchData.error ?? 'AI taslağı kaydedilemedi');
        return;
      }
      const editorLabel = regenData.editor?.label ?? draft.meta?.editorLabel ?? 'editör';
      setActionInfo(`AI yeniden yazıldı (${editorLabel}). Gözden geçirip yayınlayın.`);
      await load(showMissingOnly, periodDays);
    } finally {
      setActionId(null);
    }
  }

  function toggleSelect(postId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(postId)) next.delete(postId);
      else next.add(postId);
      return next;
    });
  }

  function toggleSelectAll() {
    setSelectedIds((prev) => {
      const visibleIds = displayPosts.map((p) => p.id);
      const allVisibleSelected =
        visibleIds.length > 0 && visibleIds.every((id) => prev.has(id));
      return allVisibleSelected ? new Set() : new Set(visibleIds);
    });
  }

  async function bulkDeleteSelected() {
    if (selectedIds.size === 0) return;
    if (!confirm(`${selectedIds.size} haberi silmek istediğinize emin misiniz?`)) return;
    setBulkDeleting(true);
    setActionError(null);
    try {
      await fetch('/api/admin/feed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'bulk-delete', ids: Array.from(selectedIds) })
      });
      await load(showMissingOnly, periodDays);
    } finally {
      setBulkDeleting(false);
    }
  }

  async function bulkUnfeatureSelected() {
    if (selectedIds.size === 0) return;
    const featuredCount = posts.filter(
      (p) => selectedIds.has(p.id) && p.isFeatured
    ).length;
    if (featuredCount === 0) {
      setActionError('Seçimde öne çıkan haber yok.');
      return;
    }
    if (
      !confirm(
        `${featuredCount} öne çıkan haberin öne çıkarma bayrağı kaldırılacak. Devam?`
      )
    ) {
      return;
    }
    setBulkUnfeaturing(true);
    setActionError(null);
    setActionInfo(null);
    try {
      const res = await fetch('/api/admin/feed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'bulk-unfeature', ids: Array.from(selectedIds) })
      });
      const data = (await res.json()) as { updated?: number; error?: string };
      if (!res.ok) {
        setActionError(data.error ?? 'Toplu öne çıkarma kaldırılamadı');
        return;
      }
      setActionInfo(`${data.updated ?? 0} haberden öne çıkarma kaldırıldı.`);
      await load(showMissingOnly, periodDays);
    } finally {
      setBulkUnfeaturing(false);
    }
  }

  async function processQueue(queueId: string) {
    setActionId(queueId);
    try {
      await fetch('/api/admin/feed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'process-queue', queueId })
      });
      await load(showMissingOnly, periodDays);
    } finally {
      setActionId(null);
    }
  }

  async function runDailyAutomation() {
    if (
      !window.confirm(
        'Günlük otomasyon şimdi çalıştırılsın mı? Etkin kaynaklardan keşif yapılır, AI editör bütçe içinde taslak üretir ve tekrarları eler. Taslaklar editör onayını bekler; otomatik yayın yalnızca açıkça açıldıysa uygulanır.'
      )
    ) {
      return;
    }
    setAutoPublishing(true);
    setAutoPublishSummary(null);
    try {
      const res = await fetch('/api/admin/feed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'daily-automation' })
      });
      const data = (await res.json()) as {
        error?: string;
        enabled?: boolean;
        skippedReason?: string | null;
        autoPublish?: { enabled: boolean; reason: string };
        budget?: { ok: boolean; reason: string | null } | null;
        staleQueueClosed?: number;
        discovered?: number;
        processed?: number;
        published?: number;
        quota?: number;
        duplicatesRejected?: number;
        aiDuplicatesRejected?: number;
        publishedDuplicatesDetected?: number;
        awaitingReview?: number;
        skippedNoImage?: number;
        errors?: string[];
      };
      if (!res.ok) {
        setAutoPublishSummary(`Hata: ${data.error ?? `HTTP ${res.status}`}`);
        return;
      }
      if (data.skippedReason) {
        setAutoPublishSummary(`Çalıştırılmadı: ${data.skippedReason}`);
        return;
      }
      const dupes = (data.duplicatesRejected ?? 0) + (data.aiDuplicatesRejected ?? 0);
      setAutoPublishSummary(
        `${data.staleQueueClosed ?? 0} eski kuyruk kapatıldı · ` +
          `${data.discovered ?? 0} yeni öğe · ${data.processed ?? 0} AI taslak · ${dupes} tekrar elendi · ` +
          `${data.awaitingReview ?? 0} taslak editör onayı bekliyor · ` +
          (data.autoPublish?.enabled
            ? `${data.published ?? 0}/${data.quota ?? 10} otomatik yayınlandı`
            : `otomatik yayın kapalı`) +
          (data.budget && !data.budget.ok ? ` · AI durduruldu: ${data.budget.reason}` : '') +
          (data.publishedDuplicatesDetected ? ` · yayında ${data.publishedDuplicatesDetected} olası tekrar (değiştirilmedi)` : '') +
          (data.errors?.length ? ` · ${data.errors.length} uyarı` : '')
      );
    } finally {
      setAutoPublishing(false);
      await load(showMissingOnly, periodDays);
    }
  }

  async function autoPublishRecent() {
    if (
      !window.confirm(
        'Son 30 günün bekleyen (izinli kaynaklardan) kuyruğu AI ile taslağa çevrilecek. Taslaklar yalnızca otomatik yayın açıkça açıksa ve tüm kapılardan geçerse yayınlanır; aksi halde editör onayını bekler. Devam edilsin mi?'
      )
    ) {
      return;
    }
    setAutoPublishing(true);
    setAutoPublishSummary(null);
    let processed = 0;
    let published = 0;
    let skippedNoCover = 0;
    let coversRepaired = 0;
    const errors: string[] = [];
    try {
      let remaining = Infinity;
      let guard = 0;
      while (guard < 100) {
        const res = await fetch('/api/admin/feed', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'auto-publish-recent', days: 30 })
        });
        const data = (await res.json()) as {
          error?: string;
          processed?: number;
          published?: number;
          skippedNoCover?: number;
          remainingQueue?: number;
          coversRepaired?: number;
          remainingExternalCovers?: number;
          errors?: string[];
        };
        if (!res.ok) {
          errors.push(data.error ?? `HTTP ${res.status}`);
          break;
        }
        processed += data.processed ?? 0;
        published += data.published ?? 0;
        skippedNoCover = data.skippedNoCover ?? 0;
        coversRepaired += data.coversRepaired ?? 0;
        errors.push(...(data.errors ?? []));
        const next = (data.remainingQueue ?? 0) + (data.remainingExternalCovers ?? 0);
        setBatchRemaining(next);
        const progressed =
          (data.processed ?? 0) + (data.published ?? 0) + (data.coversRepaired ?? 0) > 0;
        // İlerleme yoksa (hepsi hata) sonsuz döngüye girme
        if (next === 0 || next >= remaining || !progressed) break;
        remaining = next;
        guard += 1;
      }
    } finally {
      setAutoPublishing(false);
      setBatchRemaining(null);
      setAutoPublishSummary(
        `${processed} taslak oluşturuldu · ${published} haber yayınlandı · ${coversRepaired} kapak kalıcı hale getirildi · ${skippedNoCover} kapaksız taslak beklemede` +
          (errors.length ? ` · ${errors.length} hata` : '')
      );
      await load(showMissingOnly, periodDays);
    }
  }

  async function processQueueBatch() {
    setBatchProcessing(true);
    try {
      // 531 bekleyen gibi büyük bir birikimi tek istekte işlemek zaman aşımına
      // uğrayabilir — 10'arlı gruplar halinde, kalan sıfır olana kadar işler.
      let remaining = Infinity;
      let guard = 0;
      while (remaining > 0 && guard < 200) {
        const res = await fetch('/api/admin/feed', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'process-batch', batchSize: 10 })
        });
        const data = (await res.json()) as { remaining?: number };
        remaining = data.remaining ?? 0;
        setBatchRemaining(remaining);
        guard += 1;
      }
    } finally {
      setBatchProcessing(false);
      setBatchRemaining(null);
      await load(showMissingOnly, periodDays);
    }
  }

  if (loading && !stats) {
    // Yükleme sırasında yer ayrılır: altındaki bölümler (raf ayarları) kaymaz (CLS).
    return (
      <div className="min-h-[80vh]" aria-busy="true">
        <p className="text-sm text-muted-foreground">Feed yükleniyor…</p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Manuel haber oluşturun veya mevcut içerikleri düzenleyin
        </p>
        <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline">
          <Link href={adminHref('/feed/kaynaklar')}>Kaynaklar ve AI maliyeti</Link>
        </Button>
        <Button asChild>
          <Link href={adminHref('/feed/yeni')}>
            <Plus className="mr-2 size-4" />
            Yeni Haber
          </Link>
        </Button>
        </div>
      </div>

      {actionError && (
        <div className="rounded-lg border border-[var(--bf-warning)]/40 bg-[var(--bf-warning-soft)] px-4 py-3 text-sm text-[var(--warning-text)] ">
          {actionError}
        </div>
      )}
      {actionInfo && (
        <div className="rounded-lg border border-[var(--bf-success)]/30 bg-[var(--bf-success-soft)] px-4 py-3 text-sm text-[var(--success-text)] ">
          {actionInfo}
        </div>
      )}

      <section className="space-y-4 rounded-xl border border-border bg-card/40 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-foreground">Editöryel analitikleri</h2>
            <p className="mt-0.5 text-sm text-muted-foreground">
              Envanter KPI’ları güncel stok · engagement son{' '}
              {(stats?.periodDays ?? periodDays).toLocaleString('tr-TR')} günde yayımlanan yazılar
              {typeof stats?.periodPublished === 'number'
                ? ` (${stats.periodPublished.toLocaleString('tr-TR')} yayın)`
                : ''}
            </p>
          </div>
          <div className="flex flex-wrap gap-1 rounded-lg border border-border bg-background p-1">
            {FEED_ADMIN_STATS_PERIODS.map((days) => (
              <Button
                key={days}
                type="button"
                size="sm"
                variant={periodDays === days ? 'default' : 'ghost'}
                className="h-8 px-3"
                onClick={() => setPeriodDays(days)}
              >
                {days} gün
              </Button>
            ))}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          {[
            { label: 'Yayında', value: stats?.published ?? 0 },
            { label: 'İncelemede', value: stats?.inReview ?? 0 },
            {
              label: 'Kapaksız',
              value: stats?.missingImages ?? 0,
              warn: true,
              clickable: true as const,
              active: showMissingOnly,
              onActivate: () => {
                setShowMissingOnly((v) => !v);
                setShowQualityLowOnly(false);
              }
            },
            {
              label: 'Kalite düşük',
              value: qualityLowCount,
              warn: true,
              clickable: true as const,
              active: showQualityLowOnly,
              onActivate: () => {
                setShowQualityLowOnly((v) => !v);
                setShowMissingOnly(false);
              }
            },
            { label: 'Görüntülenme', value: stats?.totalViews ?? 0 },
            { label: 'CTA tıklama', value: stats?.totalCtaClicks ?? 0 }
          ].map((item) => (
            <Card
              key={item.label}
              role={item.clickable ? 'button' : undefined}
              tabIndex={item.clickable ? 0 : undefined}
              onClick={item.clickable ? item.onActivate : undefined}
              onKeyDown={
                item.clickable
                  ? (e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        item.onActivate?.();
                      }
                    }
                  : undefined
              }
              className={cn(
                item.warn && (item.value ?? 0) > 0 && 'border-[var(--bf-warning)]/40',
                item.clickable && 'cursor-pointer transition hover:border-[var(--bf-warning)]/40',
                item.clickable && item.active && 'ring-2 ring-[var(--bf-warning)]/40'
              )}
            >
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  {item.label}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p
                  className={cn(
                    'text-3xl font-bold tabular-nums',
                    item.warn && (item.value ?? 0) > 0 && 'text-[var(--warning-text)] '
                  )}
                >
                  {item.value.toLocaleString('tr-TR')}
                </p>
              </CardContent>
            </Card>
          ))}
        </div>

        {stats?.engagementNote && (
          <p className="text-xs text-muted-foreground">{stats.engagementNote}</p>
        )}

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Top 10 görüntülenme
            </CardTitle>
          </CardHeader>
          <CardContent className="h-56">
            {viewsChartData.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                Bu dönemde yayın yok veya henüz görüntülenme yok.
              </p>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={viewsChartData} margin={{ top: 4, right: 8, left: 0, bottom: 28 }}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 10 }}
                    interval={0}
                    angle={-28}
                    textAnchor="end"
                    height={48}
                  />
                  <YAxis tick={{ fontSize: 11 }} allowDecimals={false} width={40} />
                  <Tooltip
                    formatter={(value) => [
                      Number(value ?? 0).toLocaleString('tr-TR'),
                      'Görüntülenme'
                    ]}
                    labelFormatter={(_, payload) => {
                      const full = payload?.[0]?.payload?.fullTitle;
                      return typeof full === 'string' ? full : '';
                    }}
                  />
                  <Bar dataKey="views" name="Görüntülenme" fill="#f5a623" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 [&>*]:min-w-0">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                En çok görüntülenen (top 10)
              </CardTitle>
            </CardHeader>
            <CardContent>
              {(stats?.topByViews?.length ?? 0) === 0 ? (
                <p className="text-sm text-muted-foreground">Henüz veri yok.</p>
              ) : (
                <ol className="space-y-2">
                  {(stats?.topByViews ?? []).map((row, index) => (
                    <li key={row.id} className="flex items-baseline justify-between gap-3 text-sm">
                      <Link
                        href={adminHref(`/feed/${row.id}`)}
                        className="min-w-0 truncate font-medium text-foreground hover:text-primary"
                      >
                        <span className="mr-2 text-muted-foreground">{index + 1}.</span>
                        {row.title}
                      </Link>
                      <span className="shrink-0 tabular-nums text-muted-foreground">
                        {row.viewCount.toLocaleString('tr-TR')}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                En çok CTA tıklanan (top 10)
              </CardTitle>
            </CardHeader>
            <CardContent>
              {(stats?.topByCta?.length ?? 0) === 0 ? (
                <p className="text-sm text-muted-foreground">Henüz veri yok.</p>
              ) : (
                <ol className="space-y-2">
                  {(stats?.topByCta ?? []).map((row, index) => (
                    <li key={row.id} className="flex items-baseline justify-between gap-3 text-sm">
                      <Link
                        href={adminHref(`/feed/${row.id}`)}
                        className="min-w-0 truncate font-medium text-foreground hover:text-primary"
                      >
                        <span className="mr-2 text-muted-foreground">{index + 1}.</span>
                        {row.title}
                      </Link>
                      <span className="shrink-0 tabular-nums text-muted-foreground">
                        {row.ctaClickCount.toLocaleString('tr-TR')}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </CardContent>
          </Card>
        </div>
      </section>

      <section>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold">BiletFeed AI Editor — Kuyruk</h2>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {(stats?.queuePending ?? 0).toLocaleString('tr-TR')} öğe bekliyor · en eski bekleyenler önce listelenir
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">
            Otomatik: her gün 07:00 · en yeni 10 haber · tekrar ve görselsiz elenir · 3 günden eski bekleyenler silinir
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={autoPublishing || batchProcessing}
            onClick={() => void runDailyAutomation()}
          >
            Günlük otomasyonu şimdi çalıştır
          </Button>
          <Button
            size="sm"
            variant="default"
            className="h-auto min-h-9 max-w-full whitespace-normal text-left"
            disabled={autoPublishing || batchProcessing}
            onClick={() => void autoPublishRecent()}
          >
            {autoPublishing ? (
              <>
                <Loader2 className="mr-2 size-4 animate-spin" />
                Taslaklar oluşturuluyor
                {batchRemaining !== null ? ` — ${batchRemaining.toLocaleString('tr-TR')} kaldı` : '…'}
              </>
            ) : (
              'Son 30 günü taslağa çevir (editör onayına)'
            )}
          </Button>
          {(stats?.queuePending ?? 0) > 0 && (
            <Button size="sm" variant="outline" disabled={batchProcessing || autoPublishing} onClick={() => void processQueueBatch()}>
              {batchProcessing ? (
                <>
                  <Loader2 className="mr-2 size-4 animate-spin" />
                  İşleniyor{batchRemaining !== null ? ` — ${batchRemaining.toLocaleString('tr-TR')} kaldı` : '…'}
                </>
              ) : (
                'Kuyruğu Toplu İşle'
              )}
            </Button>
          )}
          </div>
        </div>
        {autoPublishSummary && (
          <p className="mb-4 rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm">
            {autoPublishSummary}
          </p>
        )}
        <div className="space-y-3">
          {queue.length === 0 && (
            <p className="text-sm text-muted-foreground">Bekleyen keşif öğesi yok.</p>
          )}
          {queue.map((item) => (
            <div key={item.id} className="rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-foreground">{item.sourceTitle}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{item.sourceName ?? 'Kaynak'} · {item.stage}</p>
                  <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">{item.sourceSnippet}</p>
                </div>
                <div className="flex shrink-0 flex-col gap-2">
                  <span className="rounded-full bg-muted px-2.5 py-1 text-center text-xs font-medium">{item.status}</span>
                  {item.status === 'pending' && (
                    <Button
                      size="sm"
                      disabled={actionId === item.id}
                      onClick={() => void processQueue(item.id)}
                    >
                      AI İşle
                    </Button>
                  )}
                  {item.status === 'pending' && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={actionId === item.id}
                      title="Yalnızca kaynaktaki olgulardan taslak üretir; yayınlamaz (editör onayı gerekir)"
                      onClick={() => void draftFromQueue(item.id)}
                    >
                      Olgu-temelli taslak
                    </Button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold">İçerikler</h2>
          <div className="flex flex-wrap items-center gap-2">
            {showMissingOnly && (
              <button
                type="button"
                onClick={() => setShowMissingOnly(false)}
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--bf-warning-soft)] px-3 py-1 text-xs font-semibold text-[var(--warning-text)] "
              >
                <ImageOff className="size-3.5" />
                Sadece görseli eksik olanlar gösteriliyor
                <X className="size-3.5" />
              </button>
            )}
            {showQualityLowOnly && (
              <button
                type="button"
                onClick={() => setShowQualityLowOnly(false)}
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--bf-muted-surface)] px-3 py-1 text-xs font-semibold text-muted-foreground "
              >
                Kalite düşük filtresi açık
                <X className="size-3.5" />
              </button>
            )}
            {selectedIds.size > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-full border border-border bg-muted/40 py-1 pl-3 pr-1">
                <span className="text-xs font-semibold text-foreground">
                  {selectedIds.size} seçili
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={bulkUnfeaturing || bulkDeleting}
                  onClick={() => void bulkUnfeatureSelected()}
                  title="Seçili öne çıkanlardan bayrağı kaldır"
                >
                  {bulkUnfeaturing ? (
                    <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                  ) : (
                    <StarOff className="mr-1.5 size-3.5" />
                  )}
                  Öne çıkarmayı kaldır
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  disabled={bulkDeleting || bulkUnfeaturing}
                  onClick={() => void bulkDeleteSelected()}
                >
                  {bulkDeleting ? (
                    <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="mr-1.5 size-3.5" />
                  )}
                  Seçilenleri Sil
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setSelectedIds(new Set())}
                >
                  <X className="size-3.5" />
                </Button>
              </div>
            )}
          </div>
        </div>
        {displayPosts.length === 0 && (
          <p className="mb-4 text-sm text-muted-foreground">
            {showMissingOnly
              ? 'Görseli eksik haber yok.'
              : showQualityLowOnly
                ? 'Kalite düşük işaretli haber yok.'
                : 'Henüz haber yok.'}
          </p>
        )}
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-border bg-muted/40">
              <tr>
                <th className="w-10 px-4 py-3">
                  <input
                    type="checkbox"
                    checked={
                      displayPosts.length > 0 &&
                      displayPosts.every((p) => selectedIds.has(p.id))
                    }
                    onChange={toggleSelectAll}
                    aria-label="Tümünü seç"
                    className="size-4 rounded border-border"
                  />
                </th>
                <th className="w-16 px-4 py-3 font-semibold">Görsel</th>
                <th className="px-4 py-3 font-semibold">Başlık</th>
                <th className="px-4 py-3 font-semibold">Durum</th>
                <th className="px-4 py-3 font-semibold">Görüntülenme</th>
                <th className="px-4 py-3 font-semibold">CTA</th>
                <th className="px-4 py-3 font-semibold">İşlem</th>
              </tr>
            </thead>
            <tbody>
              {displayPosts.map((post) => {
                const missingCover = isMissingFeedCoverImage(post.coverImage);
                const canQuickRewrite =
                  post.status === 'review' || Boolean(post.qualityLow);
                const canUnfeature = post.isFeatured && missingCover;
                const canPullCover = missingCover && Boolean(post.sourceUrl?.trim());
                const canBrandedCover = missingCover && Boolean(post.title?.trim());

                return (
                  <tr
                    key={post.id}
                    className={cn(
                      'border-b border-border last:border-0',
                      selectedIds.has(post.id) && 'bg-[var(--bf-danger)]/5'
                    )}
                  >
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(post.id)}
                        onChange={() => toggleSelect(post.id)}
                        aria-label={`${post.title} seç`}
                        className="size-4 rounded border-border"
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div className="relative size-12 shrink-0 overflow-hidden rounded-lg bg-muted">
                        {missingCover ? (
                          <div className="flex size-full items-center justify-center">
                            <ImageOff className="size-4 text-muted-foreground" />
                          </div>
                        ) : (
                          <FeedCoverImage
                            src={post.coverImage}
                            alt={post.title}
                            fill
                            className="object-cover"
                            sizes="48px"
                          />
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium">{post.title}</p>
                      {post.editorial && (
                        <div className="mt-1 flex flex-wrap items-center gap-1.5" data-testid="feed-editorial-chips">
                          {post.editorial.aiAssisted && (
                            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px]">AI destekli</span>
                          )}
                          <span
                            className={cn(
                              'rounded-full px-2 py-0.5 text-[11px] font-semibold',
                              ['owned', 'licensed'].includes(post.editorial.license)
                                ? 'bg-[var(--bf-success-soft)] text-[var(--success-text)]  '
                                : 'bg-[var(--bf-warning-soft)] text-[var(--warning-text)]  '
                            )}
                          >
                            {LICENSE_CHIP[post.editorial.license] ?? post.editorial.license}
                          </span>
                          {post.editorial.factCheckOk === false && (
                            <span
                              className="rounded-full bg-[var(--bf-danger-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--danger-text)] "
                              title={post.editorial.factIssues.join('\n')}
                            >
                              Olgu kontrolü: {post.editorial.factIssues.length} uyarı
                            </span>
                          )}
                          {post.editorial.coverRights && post.editorial.coverRights !== 'branded' && post.editorial.coverRights !== 'owned' && (
                            <span className="rounded-full bg-[var(--bf-warning-soft)] px-2 py-0.5 text-[11px] text-[var(--warning-text)] ">
                              Kapak hakkı: {post.editorial.coverRights}
                            </span>
                          )}
                          {post.editorial.relation && (
                            <span className="rounded-full bg-[var(--bf-info-soft)] px-2 py-0.5 text-[11px] text-[var(--bf-info-text)] ">
                              {post.editorial.relation}
                            </span>
                          )}
                          {post.editorial.matchedArtistCount > 0 && (
                            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px]">
                              {post.editorial.matchedArtistCount} sanatçı bağlı
                            </span>
                          )}
                          {post.editorial.suggestedEventIds.length > 0 && (
                            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px]">
                              {post.editorial.suggestedEventIds.length} etkinlik önerisi
                            </span>
                          )}
                          {post.editorial.approvedBy && (
                            <span className="rounded-full bg-[#D9F61A] px-2 py-0.5 text-[11px] font-semibold text-black">Editör onaylı</span>
                          )}
                        </div>
                      )}
                      {altTitles[post.id] && (
                        <ul className="mt-1 list-disc pl-4 text-xs text-muted-foreground" data-testid="feed-alt-titles">
                          {altTitles[post.id].length === 0 && <li>Kaynağa uygun alternatif başlık üretilemedi.</li>}
                          {altTitles[post.id].map((t) => (
                            <li key={t}>{t}</li>
                          ))}
                        </ul>
                      )}
                      <div className="mt-0.5 flex flex-wrap items-center gap-2">
                        <p className="text-xs text-muted-foreground">{post.contentType}</p>
                        {missingCover && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bf-warning-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--warning-text)] ">
                            <ImageOff className="size-3" />
                            Görsel eksik
                          </span>
                        )}
                        {post.qualityLow && (
                          <span className="inline-flex items-center rounded-full bg-[var(--bf-muted-surface)] px-2 py-0.5 text-[11px] font-semibold text-muted-foreground ">
                            Kalite düşük
                            {typeof post.qualityScore === 'number'
                              ? ` · ${post.qualityScore}`
                              : ''}
                          </span>
                        )}
                        {post.isFeatured && (
                          <span className="inline-flex items-center rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-semibold text-[var(--bf-accent-ink)]">
                            Öne çıkan
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">{post.status}</td>
                    <td className="px-4 py-3">{post.viewCount.toLocaleString('tr-TR')}</td>
                    <td className="px-4 py-3">{(post.ctaClickCount ?? 0).toLocaleString('tr-TR')}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" asChild>
                          <Link href={adminHref(`/feed/${post.id}`)}>
                            <Pencil className="mr-1 size-3.5" />
                            Düzenle
                          </Link>
                        </Button>
                        {canPullCover && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={actionId === post.id}
                            title="sourceUrl üzerinden og:image çek"
                            onClick={() => void pullCoverFromSource(post.id)}
                          >
                            {actionId === post.id ? (
                              <Loader2 className="mr-1 size-3.5 animate-spin" />
                            ) : (
                              <Download className="mr-1 size-3.5" />
                            )}
                            Kaynaktan kapak çek
                          </Button>
                        )}
                        {canBrandedCover && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={actionId === post.id}
                            title="Koyu BiletFeed marka kapağı üret (Sharp)"
                            onClick={() => void generateBrandedCover(post.id)}
                          >
                            {actionId === post.id ? (
                              <Loader2 className="mr-1 size-3.5 animate-spin" />
                            ) : (
                              <Palette className="mr-1 size-3.5" />
                            )}
                            Marka kapak üret
                          </Button>
                        )}
                        {canQuickRewrite && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={actionId === post.id}
                            title="Kategori editörü ile AI yeniden yaz"
                            onClick={() => void regenerateWithCategoryEditor(post.id)}
                          >
                            {actionId === post.id ? (
                              <Loader2 className="mr-1 size-3.5 animate-spin" />
                            ) : (
                              <Sparkles className="mr-1 size-3.5" />
                            )}
                            AI yeniden yaz
                          </Button>
                        )}
                        {canUnfeature && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={actionId === post.id}
                            title="Kapaksız öne çıkarmayı kaldır"
                            onClick={() => void unfeaturePost(post.id)}
                          >
                            <StarOff className="mr-1 size-3.5" />
                            Öne çıkarma kaldır
                          </Button>
                        )}
                        {post.status === 'review' && (
                          <Button
                            size="sm"
                            disabled={actionId === post.id || missingCover}
                            title={
                              missingCover
                                ? 'Kapak görseli olmadan yayınlanamaz'
                                : undefined
                            }
                            onClick={() => void publishPost(post.id)}
                          >
                            Onayla ve yayınla
                          </Button>
                        )}
                        {(post.status === 'review' || post.status === 'scheduled') && (
                          <>
                            <Button size="sm" variant="outline" disabled={actionId === post.id || missingCover} onClick={() => void schedulePost(post.id)}>
                              Zamanla
                            </Button>
                            <Button size="sm" variant="outline" disabled={actionId === post.id} onClick={() => void rejectPost(post.id)}>
                              Reddet
                            </Button>
                          </>
                        )}
                        {post.status !== 'archived' && post.status !== 'rejected' && (
                          <Button size="sm" variant="ghost" disabled={actionId === post.id} onClick={() => void suggestTitles(post.id)}>
                            Alternatif başlık
                          </Button>
                        )}
                        {post.status === 'published' && (
                          <a
                            href={getSiteUrl(`/feed/${post.slug}`)}
                            className="inline-flex h-8 items-center text-sm text-[var(--bf-accent-ink)] underline"
                            target="_blank"
                            rel="noreferrer"
                          >
                            Görüntüle
                          </a>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={actionId === post.id}
                          onClick={() => void deletePost(post.id)}
                          className="border-[var(--bf-danger)]/30 text-[var(--danger-text)] hover:bg-[var(--bf-danger)]/10 hover:text-[var(--danger-text)] "
                        >
                          <Trash2 className="mr-1 size-3.5" />
                          Sil
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
