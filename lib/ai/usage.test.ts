import { describe, expect, it } from 'vitest';
import {
  emptyCounters,
  estimateCostMicroUsd,
  evaluateBudget,
  ledgerKeys,
  modelPrice,
  parseLedger,
  resolveBudgets,
  UNKNOWN_MODEL_PRICE
} from '@/lib/ai/usage';

describe('AI kullanım defteri', () => {
  it('bilinen model fiyatıyla maliyeti mikro-USD olarak hesaplar', () => {
    const r = estimateCostMicroUsd('gpt-4o-mini', { inputTokens: 1_000_000, outputTokens: 1_000_000 }, { promptChars: 0 }, {});
    expect(r.micro).toBe(750_000);
    expect(r.estimatedTokens).toBe(false);
  });

  it('token bildirilmezse temkinli tahmin yapar ve bunu işaretler', () => {
    const r = estimateCostMicroUsd('bilinmeyen-model', { inputTokens: null, outputTokens: null }, { promptChars: 3000, maxTokens: 500 }, {});
    expect(r.estimatedTokens).toBe(true);
    // 1000 girdi * $1 + 500 çıktı * $4 (1M başına) = $0.003
    expect(r.micro).toBe(3000);
    expect(modelPrice('bilinmeyen-model', {})).toEqual(UNKNOWN_MODEL_PRICE);
  });

  it('env fiyat geçersiz kılması uygulanır', () => {
    expect(modelPrice('deepseek-chat', { FEED_AI_PRICE_INPUT_PER_M: '2', FEED_AI_PRICE_OUTPUT_PER_M: '3' })).toEqual({ input: 2, output: 3 });
  });

  it('günlük bütçe dolunca durdurur, aylık bütçe ayrıca kontrol edilir', () => {
    const day = { ...emptyCounters(), costMicroUsd: 1_000_000 };
    const month = { ...emptyCounters(), costMicroUsd: 1_000_000 };
    expect(evaluateBudget(day, month, { daily: 1, monthly: 15 }).ok).toBe(false);
    expect(evaluateBudget({ ...day, costMicroUsd: 10 }, { ...month, costMicroUsd: 15_000_000 }, { daily: 1, monthly: 15 }).reason).toMatch(/Aylık/);
    expect(evaluateBudget({ ...day, costMicroUsd: 10 }, { ...month, costMicroUsd: 10 }, { daily: 1, monthly: 15 }).ok).toBe(true);
    expect(evaluateBudget(emptyCounters(), emptyCounters(), { daily: 0, monthly: 15 }).ok).toBe(false);
  });

  it('bütçe env değerleri okunur, geçersizse varsayılan', () => {
    expect(resolveBudgets({ FEED_AI_DAILY_BUDGET_USD: '2.5', FEED_AI_MONTHLY_BUDGET_USD: 'x' })).toEqual({ daily: 2.5, monthly: 15 });
  });

  it('defter anahtarları İstanbul takvimine göre', () => {
    // 2026-12-08 22:30 UTC = 2026-12-09 01:30 İstanbul
    expect(ledgerKeys('feed', new Date('2026-12-08T22:30:00Z'))).toEqual({
      day: 'ai_usage:feed:day:2026-12-09',
      month: 'ai_usage:feed:month:2026-12'
    });
  });

  it('bozuk defter değeri sıfır sayaç döner', () => {
    expect(parseLedger('{bozuk').calls).toBe(0);
    expect(parseLedger(JSON.stringify({ calls: 3, lastModel: 'x' }))).toMatchObject({ calls: 3, lastModel: 'x' });
  });
});
