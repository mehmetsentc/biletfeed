/**
 * AI kullanım defteri ve bütçe kapısı (GÖREV 07).
 *
 * Neden: Feed AI editörü her gün kuyruktaki öğeleri işler; token ve maliyet
 * hiçbir yerde tutulmuyordu ve bir bütçe sınırı yoktu. Bu modül:
 *  - Her AI çağrısının sağlayıcının bildirdiği token sayılarını günlük ve aylık
 *    sayaçlara yazar (`platform_settings`; yeni tablo/migration gerekmez),
 *  - Bilinen model fiyatlarıyla TAHMİNİ maliyeti hesaplar (gerçek fatura
 *    sağlayıcı panelindedir; API maliyet döndürmez),
 *  - Günlük ve aylık bütçe dolduğunda yeni AI çağrısını durdurur (fail-closed).
 *
 * Sayaç güncellemesi tek SQL ifadesiyle atomiktir (eşzamanlı cron/admin
 * çağrılarında kayıp olmaz). Yazım başarısız olursa (ör. Preview salt okunur)
 * AI çağrısı bozulmaz; bütçe okuması yapılamazsa çağrı reddedilir.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import type { AiUsage } from '@/lib/ai/types';

export type AiUsageScope = 'feed';

/** USD / 1M token — tahmini liste fiyatları; env ile geçersiz kılınabilir. */
export const MODEL_PRICES_USD_PER_M: Record<string, { input: number; output: number }> = {
  'deepseek-chat': { input: 0.27, output: 1.1 },
  'deepseek-reasoner': { input: 0.55, output: 2.19 },
  'gemini-2.0-flash': { input: 0.1, output: 0.4 },
  'gemini-2.5-flash': { input: 0.3, output: 2.5 },
  'gpt-4o-mini': { input: 0.15, output: 0.6 }
};
/** Fiyatı bilinmeyen model için temkinli (yüksek) varsayım. */
export const UNKNOWN_MODEL_PRICE = { input: 1, output: 4 };

export const DEFAULT_DAILY_BUDGET_USD = 1;
export const DEFAULT_MONTHLY_BUDGET_USD = 15;

export const LEDGER_FIELDS = [
  'calls',
  'failures',
  'inputTokens',
  'outputTokens',
  'costMicroUsd',
  'usageUnknown',
  'budgetBlocked',
  'discovered',
  'prefilterRejected',
  'aiRejected',
  'duplicates',
  'drafts',
  'published',
  'reprocessed',
  'pipelineFailed'
] as const;
export type LedgerField = (typeof LEDGER_FIELDS)[number];
export type LedgerCounters = Record<LedgerField, number>;

type Env = Record<string, string | undefined>;

function num(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function modelPrice(model: string, env: Env = process.env): { input: number; output: number } {
  const overrideIn = env.FEED_AI_PRICE_INPUT_PER_M;
  const overrideOut = env.FEED_AI_PRICE_OUTPUT_PER_M;
  if (overrideIn && overrideOut) {
    return { input: num(overrideIn, UNKNOWN_MODEL_PRICE.input), output: num(overrideOut, UNKNOWN_MODEL_PRICE.output) };
  }
  return MODEL_PRICES_USD_PER_M[model] ?? UNKNOWN_MODEL_PRICE;
}

/**
 * Tahmini maliyet (mikro-USD, tamsayı). Sağlayıcı token bildirmediyse
 * isteğin üst sınırı (maxTokens) ve kaba girdi tahmini kullanılır.
 */
export function estimateCostMicroUsd(
  model: string,
  usage: AiUsage,
  fallback: { promptChars: number; maxTokens?: number },
  env: Env = process.env
): { micro: number; estimatedTokens: boolean } {
  const price = modelPrice(model, env);
  const estimatedTokens = usage.inputTokens == null || usage.outputTokens == null;
  const input = usage.inputTokens ?? Math.ceil(fallback.promptChars / 3);
  const output = usage.outputTokens ?? fallback.maxTokens ?? 1000;
  const usd = (input * price.input + output * price.output) / 1_000_000;
  return { micro: Math.ceil(usd * 1_000_000), estimatedTokens };
}

/** İstanbul (UTC+3) takvim günü / ayı anahtarları */
export function ledgerKeys(scope: AiUsageScope, now = new Date()): { day: string; month: string } {
  const tr = new Date(now.getTime() + 3 * 3_600_000).toISOString();
  return { day: `ai_usage:${scope}:day:${tr.slice(0, 10)}`, month: `ai_usage:${scope}:month:${tr.slice(0, 7)}` };
}

export function emptyCounters(): LedgerCounters {
  return Object.fromEntries(LEDGER_FIELDS.map((f) => [f, 0])) as LedgerCounters;
}

export function parseLedger(value: string | null | undefined): LedgerCounters & { lastModel?: string } {
  const base = emptyCounters();
  if (!value) return base;
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    for (const f of LEDGER_FIELDS) {
      const v = Number(parsed[f]);
      if (Number.isFinite(v)) base[f] = v;
    }
    return { ...base, ...(typeof parsed.lastModel === 'string' ? { lastModel: parsed.lastModel } : {}) };
  } catch {
    return base;
  }
}

async function incrementKey(key: string, deltas: Partial<LedgerCounters>, lastModel?: string): Promise<void> {
  const initial: Record<string, unknown> = { ...emptyCounters(), ...deltas };
  if (lastModel) initial.lastModel = lastModel;
  const pairs = LEDGER_FIELDS.map(
    (f) =>
      Prisma.sql`${f}::text, (COALESCE((platform_settings.value::jsonb->>${f})::bigint, 0) + ${Math.round(deltas[f] ?? 0)}::bigint)`
  );
  const modelExpr = lastModel
    ? Prisma.sql`jsonb_build_object('lastModel', ${lastModel}::text)`
    : Prisma.sql`COALESCE(jsonb_build_object('lastModel', platform_settings.value::jsonb->'lastModel'), '{}'::jsonb)`;
  await prisma.$executeRaw`
    INSERT INTO platform_settings (key, value, updated_at)
    VALUES (${key}, ${JSON.stringify(initial)}, now())
    ON CONFLICT (key) DO UPDATE SET
      value = (jsonb_build_object(${Prisma.join(pairs, ', ')}) || jsonb_strip_nulls(${modelExpr}))::text,
      updated_at = now()`;
}

/** Günlük + aylık sayaçları atomik artırır. Hata fırlatmaz (kayıt yan etkidir). */
export async function bumpLedger(
  scope: AiUsageScope,
  deltas: Partial<LedgerCounters>,
  lastModel?: string
): Promise<boolean> {
  const keys = ledgerKeys(scope);
  try {
    await incrementKey(keys.day, deltas, lastModel);
    await incrementKey(keys.month, deltas, lastModel);
    return true;
  } catch {
    return false;
  }
}

export async function recordAiCall(params: {
  scope: AiUsageScope;
  model: string;
  usage: AiUsage | null;
  promptChars: number;
  maxTokens?: number;
  failed?: boolean;
}): Promise<void> {
  if (params.failed) {
    await bumpLedger(params.scope, { calls: 1, failures: 1 }, params.model);
    return;
  }
  const usage = params.usage ?? { inputTokens: null, outputTokens: null };
  const cost = estimateCostMicroUsd(params.model, usage, {
    promptChars: params.promptChars,
    maxTokens: params.maxTokens
  });
  await bumpLedger(
    params.scope,
    {
      calls: 1,
      inputTokens: usage.inputTokens ?? 0,
      outputTokens: usage.outputTokens ?? 0,
      costMicroUsd: cost.micro,
      usageUnknown: cost.estimatedTokens ? 1 : 0
    },
    params.model
  );
}

export type BudgetStatus = {
  ok: boolean;
  reason: string | null;
  dailyBudgetUsd: number;
  monthlyBudgetUsd: number;
  daySpentUsd: number;
  monthSpentUsd: number;
  day: LedgerCounters & { lastModel?: string };
  month: LedgerCounters & { lastModel?: string };
};

export function resolveBudgets(env: Env = process.env): { daily: number; monthly: number } {
  return {
    daily: num(env.FEED_AI_DAILY_BUDGET_USD, DEFAULT_DAILY_BUDGET_USD),
    monthly: num(env.FEED_AI_MONTHLY_BUDGET_USD, DEFAULT_MONTHLY_BUDGET_USD)
  };
}

export function evaluateBudget(
  day: LedgerCounters,
  month: LedgerCounters,
  budgets: { daily: number; monthly: number }
): { ok: boolean; reason: string | null } {
  const daySpent = day.costMicroUsd / 1_000_000;
  const monthSpent = month.costMicroUsd / 1_000_000;
  if (budgets.daily <= 0 || budgets.monthly <= 0) return { ok: false, reason: 'AI bütçesi 0 olarak ayarlı' };
  if (daySpent >= budgets.daily) return { ok: false, reason: `Günlük AI bütçesi doldu ($${daySpent.toFixed(2)} / $${budgets.daily})` };
  if (monthSpent >= budgets.monthly) return { ok: false, reason: `Aylık AI bütçesi doldu ($${monthSpent.toFixed(2)} / $${budgets.monthly})` };
  return { ok: true, reason: null };
}

export async function getBudgetStatus(scope: AiUsageScope, env: Env = process.env): Promise<BudgetStatus> {
  const keys = ledgerKeys(scope);
  const rows = await prisma.platformSetting.findMany({ where: { key: { in: [keys.day, keys.month] } } });
  const day = parseLedger(rows.find((r) => r.key === keys.day)?.value);
  const month = parseLedger(rows.find((r) => r.key === keys.month)?.value);
  const budgets = resolveBudgets(env);
  const verdict = evaluateBudget(day, month, budgets);
  return {
    ...verdict,
    dailyBudgetUsd: budgets.daily,
    monthlyBudgetUsd: budgets.monthly,
    daySpentUsd: day.costMicroUsd / 1_000_000,
    monthSpentUsd: month.costMicroUsd / 1_000_000,
    day,
    month
  };
}

export class AiBudgetExceededError extends Error {
  readonly code = 'BF_AI_BUDGET_EXCEEDED';
  constructor(reason: string) {
    super(reason);
    this.name = 'AiBudgetExceededError';
  }
}

/** Bütçe yoksa/okunamazsa çağrıyı reddeder (fail-closed). */
export async function assertAiBudget(scope: AiUsageScope): Promise<void> {
  let status: BudgetStatus;
  try {
    status = await getBudgetStatus(scope);
  } catch {
    throw new AiBudgetExceededError('AI bütçe durumu okunamadı; çağrı durduruldu');
  }
  if (!status.ok) {
    await bumpLedger(scope, { budgetBlocked: 1 });
    throw new AiBudgetExceededError(status.reason ?? 'AI bütçesi doldu');
  }
}

/** Son N günün günlük sayaçları (admin maliyet paneli). */
export async function listDailyLedger(scope: AiUsageScope, days = 14) {
  const keys: string[] = [];
  for (let i = 0; i < days; i += 1) keys.push(ledgerKeys(scope, new Date(Date.now() - i * 86_400_000)).day);
  const rows = await prisma.platformSetting.findMany({ where: { key: { in: keys } } });
  return keys.map((key) => ({ date: key.slice(-10), ...parseLedger(rows.find((r) => r.key === key)?.value) }));
}
