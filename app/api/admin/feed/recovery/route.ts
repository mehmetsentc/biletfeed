import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { guardAdminMutation, guardAdminRead } from '@/lib/auth/guard-admin-api';
import {
  applyEditorialRecovery,
  decideRecoveredPost,
  getRecoveryStats,
  planEditorialRecovery,
  RECOVERY_MANIFESTS
} from '@/lib/services/feed-recovery';
import { RECOVERY_CHECKS, RECOVERY_CONFIRM_PHRASE } from '@/lib/feed/recovery/plan';
import { zodErrorMessage } from '@/lib/api/zod-validation';

export const dynamic = 'force-dynamic';
// Toplu işlem zaman bütçesi 200 sn; yarıda kalırsa tekrar çağrılır
export const maxDuration = 300;

const reportId = z.string().refine((v) => v in RECOVERY_MANIFESTS, 'Bilinmeyen rapor');

const group = z.string().max(64).optional();
const dryRunSchema = z.object({ action: z.literal('dry_run'), reportId, group });
const applySchema = z.object({
  action: z.literal('apply'),
  reportId,
  group,
  planHash: z.string().regex(/^[0-9a-f]{64}$/),
  confirm: z.literal(RECOVERY_CONFIRM_PHRASE),
  batchSize: z.number().int().min(1).max(100).optional()
});
const decideSchema = z.object({
  action: z.literal('decide'),
  postId: z.string().uuid(),
  decision: z.enum(['republish', 'archive', 'note']),
  checks: z.object(Object.fromEntries(RECOVERY_CHECKS.map((k) => [k, z.boolean().optional()]))).strict().optional(),
  note: z.string().max(1000)
});

function revalidateFeedSurfaces(slugs: string[]) {
  revalidatePath('/feed');
  revalidatePath('/');
  revalidatePath('/sitemap.xml');
  for (const slug of slugs) revalidatePath(`/feed/${slug}`);
}

export async function GET(request: NextRequest) {
  const guard = await guardAdminRead('feed.view');
  if ('error' in guard) return guard.error;
  const id = request.nextUrl.searchParams.get('reportId') ?? Object.keys(RECOVERY_MANIFESTS)[0];
  if (!(id in RECOVERY_MANIFESTS)) return NextResponse.json({ error: 'Bilinmeyen rapor' }, { status: 400 });
  return NextResponse.json({ stats: await getRecoveryStats(id), confirmPhrase: RECOVERY_CONFIRM_PHRASE });
}

export async function POST(request: NextRequest) {
  const guard = await guardAdminMutation(request, 'feed.manage');
  if ('error' in guard) return guard.error;
  const json = (await request.json().catch(() => ({}))) as { action?: string };
  const uid = guard.ctx.session.uid;
  try {
    if (json.action === 'dry_run') {
      const parsed = dryRunSchema.safeParse(json);
      if (!parsed.success) return NextResponse.json({ error: zodErrorMessage(parsed.error) }, { status: 400 });
      // Salt okunur: hiçbir yazma yapmaz
      return NextResponse.json({ success: true, plan: await planEditorialRecovery(parsed.data.reportId, parsed.data.group) });
    }
    if (json.action === 'apply') {
      const parsed = applySchema.safeParse(json);
      if (!parsed.success) return NextResponse.json({ error: zodErrorMessage(parsed.error) }, { status: 400 });
      const result = await applyEditorialRecovery({
        reportId: parsed.data.reportId,
        group: parsed.data.group,
        planHash: parsed.data.planHash,
        actorUid: uid,
        batchSize: parsed.data.batchSize
      });
      if (result.affectedSlugs.length) revalidateFeedSurfaces(result.affectedSlugs);
      return NextResponse.json({ success: true, result: { ...result, affectedSlugs: result.affectedSlugs.length } });
    }
    if (json.action === 'decide') {
      const parsed = decideSchema.safeParse(json);
      if (!parsed.success) return NextResponse.json({ error: zodErrorMessage(parsed.error) }, { status: 400 });
      const out = await decideRecoveredPost(
        parsed.data.postId,
        { decision: parsed.data.decision, checks: parsed.data.checks, note: parsed.data.note },
        uid
      );
      if (parsed.data.decision !== 'note') revalidateFeedSurfaces([out.slug]);
      return NextResponse.json({ success: true, ...out });
    }
    return NextResponse.json({ error: 'Bilinmeyen işlem' }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'İşlem başarısız' }, { status: 400 });
  }
}
