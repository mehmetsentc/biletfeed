import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { guardAdminMutation, guardAdminRead } from '@/lib/auth/guard-admin-api';
import { zodErrorMessage } from '@/lib/api/zod-validation';
import { NEWS_LICENSES, NEWS_LICENSE_LABELS, NEWS_RIGHTS, NEWS_RIGHT_LABELS } from '@/lib/feed/news-sources';
import {
  addCustomNewsSource,
  getNewsSourceStats,
  listNewsSourceErrors,
  loadNewsSources,
  updateNewsSource
} from '@/lib/services/feed-sources';
import { discoverFromNewsSources } from '@/lib/services/feed-editorial';
import { getBudgetStatus, listDailyLedger, resolveBudgets } from '@/lib/ai/usage';
import { resolveAutoPublishPolicy } from '@/lib/feed/publish-policy';
import { isDatabaseWriteBlocked } from '@/lib/runtime/deployment-env';

export const maxDuration = 120;

/** Kaynak merkezi: kaynaklar + 30 günlük hat istatistikleri + AI bütçe/defter. */
export async function GET() {
  const guard = await guardAdminRead('feed.view');
  if ('error' in guard) return guard.error;

  const sources = await loadNewsSources();
  const [stats, budget, ledger] = await Promise.all([
    getNewsSourceStats(sources).catch(() => ({})),
    getBudgetStatus('feed').catch(() => null),
    listDailyLedger('feed', 14).catch(() => [])
  ]);

  return NextResponse.json({
    sources: sources.map((s) => ({ ...s, history: (s.history ?? []).slice(0, 10) })),
    stats,
    licenses: NEWS_LICENSES.map((l) => ({ id: l, label: NEWS_LICENSE_LABELS[l] })),
    rights: NEWS_RIGHTS.map((r) => ({ id: r, label: NEWS_RIGHT_LABELS[r] })),
    budget,
    budgets: resolveBudgets(),
    ledger,
    autoPublish: resolveAutoPublishPolicy(),
    writesBlocked: isDatabaseWriteBlocked()
  });
}

const updateSchema = z.object({
  action: z.literal('update'),
  id: z.string().min(1).max(160),
  active: z.boolean().optional(),
  license: z.enum(NEWS_LICENSES).optional(),
  note: z.string().max(1000).optional(),
  rights: z
    .object({
      ...Object.fromEntries(NEWS_RIGHTS.map((k) => [k, z.boolean().optional()])),
      retentionDays: z.number().int().min(1).max(3650).nullable().optional()
    })
    .strict()
    .optional()
});

const addSchema = z.object({
  action: z.literal('add'),
  name: z.string().trim().min(2).max(120),
  url: z.string().url().max(500),
  lang: z.enum(['tr', 'en']),
  categories: z.array(z.string().trim().min(1).max(40)).max(8).default([])
});

const runSchema = z.object({
  action: z.enum(['test', 'dry_run', 'enqueue']),
  id: z.string().min(1).max(160),
  limit: z.number().int().min(1).max(30).optional()
});

const errorsSchema = z.object({ action: z.literal('errors'), id: z.string().min(1).max(160) });

export async function POST(request: NextRequest) {
  const guard = await guardAdminMutation(request, 'feed.manage');
  if ('error' in guard) return guard.error;
  const json = (await request.json().catch(() => ({}))) as { action?: string };
  const uid = guard.ctx.session.uid;

  try {
    if (json.action === 'update') {
      const parsed = updateSchema.safeParse(json);
      if (!parsed.success) return NextResponse.json({ error: zodErrorMessage(parsed.error) }, { status: 400 });
      const { action: _a, id, ...patch } = parsed.data;
      const source = await updateNewsSource(id, patch, uid);
      return NextResponse.json({ success: true, source });
    }

    if (json.action === 'add') {
      const parsed = addSchema.safeParse(json);
      if (!parsed.success) return NextResponse.json({ error: zodErrorMessage(parsed.error) }, { status: 400 });
      const { action: _a, ...input } = parsed.data;
      const id = await addCustomNewsSource(input, uid);
      return NextResponse.json({ success: true, id });
    }

    if (json.action === 'test' || json.action === 'dry_run' || json.action === 'enqueue') {
      const parsed = runSchema.safeParse(json);
      if (!parsed.success) return NextResponse.json({ error: zodErrorMessage(parsed.error) }, { status: 400 });
      // test = fetch_only: HİÇBİR veritabanı yazması yok. dry_run: mevcut kayıtlar okunur, yazma yok.
      // enqueue: yalnızca etkin ve izinli kaynakta kuyruğa yazar (AI çağrısı yapılmaz).
      const mode = parsed.data.action === 'test' ? 'fetch_only' : parsed.data.action;
      if (mode === 'enqueue' && isDatabaseWriteBlocked()) {
        return NextResponse.json({ error: 'Preview salt okunur: kuyruğa yazılamaz' }, { status: 409 });
      }
      const result = await discoverFromNewsSources({
        mode,
        sourceIds: [parsed.data.id],
        perSourceLimit: parsed.data.limit ?? 10
      });
      if (result.reports.length === 0) {
        return NextResponse.json(
          { error: mode === 'enqueue' ? 'Kaynak etkin değil veya izni yok' : 'Kaynak çalıştırılamaz (izin yok)' },
          { status: 400 }
        );
      }
      return NextResponse.json({ success: true, mode, report: result.reports[0] });
    }

    if (json.action === 'errors') {
      const parsed = errorsSchema.safeParse(json);
      if (!parsed.success) return NextResponse.json({ error: 'id gerekli' }, { status: 400 });
      const source = (await loadNewsSources()).find((s) => s.id === parsed.data.id);
      if (!source) return NextResponse.json({ error: 'Kaynak bulunamadı' }, { status: 404 });
      const errors = await listNewsSourceErrors(source);
      return NextResponse.json({ success: true, lastError: source.lastError, errors });
    }

    return NextResponse.json({ error: 'Bilinmeyen işlem' }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'İşlem başarısız' }, { status: 400 });
  }
}
