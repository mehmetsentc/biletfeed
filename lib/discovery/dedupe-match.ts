import { createHash } from 'crypto';
import { normalizeTitle, normalizeVenue } from '@/lib/scraper/dedupe';

/**
 * Seans duyarlı yinelenen etkinlik eşleştirme (GÖREV 06.2).
 *
 * Aynı etkinlik farklı kaynaklarda → tek etkinlik, çok kaynak.
 * Aynı gün farklı saat / farklı gün → farklı seans, ASLA birleşmez.
 * Benzer ama emin olunamayan eşleşme → admin incelemesi (otomatik birleşme yok).
 * İç (BiletFeed'in kendi sattığı) etkinlikler değiştirilmez; yalnızca dış
 * kaydın oluşturulmasını engeller.
 */

export interface MatchableEvent {
  title: string;
  startDate: Date;
  citySlug: string;
  venue?: string | null;
  /** Kaynak platform + dış kimlik (varsa kesin eşleşme) */
  platform?: string | null;
  externalId?: string | null;
  sessionId?: string | null;
}

export type MatchVerdict = 'same' | 'ambiguous' | 'different_session' | 'different';

export interface MatchResult {
  verdict: MatchVerdict;
  score: number;
  reasons: string[];
}

export const MATCH_LIMITS = {
  /** Aynı seans sayılmak için başlangıç farkı */
  sameSessionToleranceMs: 15 * 60_000,
  /** Kesin eşleşme benzerliği */
  sameThreshold: 0.8,
  /** Bunun altında farklı; arası belirsiz → inceleme */
  ambiguousThreshold: 0.5
} as const;

const STOP = new Set([
  've', 'ile', 'the', 'of', 'konser', 'konseri', 'concert', 'live', 'canli', 'etkinlik',
  'bileti', 'bilet', 'gosterisi', 'sahne', 'tour', 'turne', 'ozel', '2025', '2026', '2027'
]);

export function titleTokens(title: string): Set<string> {
  return new Set(
    normalizeTitle(title)
      .split(' ')
      .filter((t) => t.length > 1 && !STOP.has(t))
  );
}

/** Jaccard + kapsama (kısa başlık uzun başlığın içindeyse yüksek) */
export function titleSimilarity(a: string, b: string): number {
  const A = titleTokens(a);
  const B = titleTokens(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  const jaccard = inter / (A.size + B.size - inter);
  const containment = inter / Math.min(A.size, B.size);
  return Math.max(jaccard, containment * 0.9);
}

function sameIstanbulDay(a: Date, b: Date): boolean {
  const f = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' });
  return f(a) === f(b);
}

export function matchEvents(a: MatchableEvent, b: MatchableEvent): MatchResult {
  const reasons: string[] = [];

  // Aynı kaynak + aynı dış kimlik + (varsa) aynı seans → kesin
  if (a.platform && a.platform === b.platform && a.externalId && a.externalId === b.externalId) {
    if (a.sessionId && b.sessionId && a.sessionId !== b.sessionId) {
      return { verdict: 'different_session', score: 1, reasons: ['aynı dış kimlik, farklı seans kimliği'] };
    }
    return { verdict: 'same', score: 1, reasons: ['aynı platform + dış kimlik'] };
  }

  if (a.citySlug !== b.citySlug) return { verdict: 'different', score: 0, reasons: ['farklı il'] };

  const diff = Math.abs(a.startDate.getTime() - b.startDate.getTime());
  const sim = titleSimilarity(a.title, b.title);
  reasons.push(`başlık benzerliği ${sim.toFixed(2)}`);

  if (!sameIstanbulDay(a.startDate, b.startDate)) {
    return { verdict: 'different', score: sim, reasons: [...reasons, 'farklı gün'] };
  }
  if (diff > MATCH_LIMITS.sameSessionToleranceMs) {
    return {
      verdict: sim >= MATCH_LIMITS.ambiguousThreshold ? 'different_session' : 'different',
      score: sim,
      reasons: [...reasons, `başlangıç farkı ${Math.round(diff / 60_000)} dk`]
    };
  }

  // Mekan: ikisi de varsa ve tamamen farklıysa skoru düşür
  let score = sim;
  if (a.venue && b.venue) {
    const vs = titleSimilarity(normalizeVenue(a.venue), normalizeVenue(b.venue));
    reasons.push(`mekan benzerliği ${vs.toFixed(2)}`);
    if (vs === 0) score *= 0.7;
    else if (vs >= 0.5) score = Math.min(1, score + 0.1);
  }

  if (score >= MATCH_LIMITS.sameThreshold) return { verdict: 'same', score, reasons };
  if (score >= MATCH_LIMITS.ambiguousThreshold) return { verdict: 'ambiguous', score, reasons };
  return { verdict: 'different', score, reasons };
}

/** Seans anahtarlı hash: gün + İstanbul saati (15 dk'ya yuvarlanmış) */
export function buildSessionDedupeHash(
  title: string,
  startDate: Date,
  citySlug: string,
  venue?: string | null
): string {
  const rounded = new Date(Math.round(startDate.getTime() / 900_000) * 900_000);
  const key = rounded.toLocaleString('sv-SE', { timeZone: 'Europe/Istanbul' }).slice(0, 16);
  const venueKey = venue?.trim() ? normalizeVenue(venue) : '';
  const payload = `v2|${normalizeTitle(title)}|${key}|${citySlug.toLowerCase()}|${venueKey}`;
  return createHash('sha256').update(payload).digest('hex').slice(0, 32);
}

export interface BatchDedupeResult<T> {
  kept: T[];
  /** Aynı etkinliğin başka kaynaktaki kopyaları (ana kayıt → kopyalar) */
  merged: Array<{ primary: T; duplicate: T; result: MatchResult }>;
  ambiguous: Array<{ a: T; b: T; result: MatchResult }>;
}

/**
 * Bir çalıştırmadaki kayıtları seans duyarlı tekilleştirir. `prefer(a, b)`
 * true dönerse b, a'nın yerine ana kayıt olur (platform önceliği).
 */
export function dedupeBatch<T extends MatchableEvent>(
  items: readonly T[],
  prefer: (current: T, incoming: T) => boolean
): BatchDedupeResult<T> {
  const kept: T[] = [];
  const merged: BatchDedupeResult<T>['merged'] = [];
  const ambiguous: BatchDedupeResult<T>['ambiguous'] = [];

  for (const item of items) {
    let handled = false;
    for (let i = 0; i < kept.length; i++) {
      const k = kept[i]!;
      const r = matchEvents(k, item);
      if (r.verdict === 'same') {
        if (prefer(k, item)) {
          kept[i] = item;
          merged.push({ primary: item, duplicate: k, result: r });
        } else {
          merged.push({ primary: k, duplicate: item, result: r });
        }
        handled = true;
        break;
      }
      if (r.verdict === 'ambiguous') {
        ambiguous.push({ a: k, b: item, result: r });
      }
    }
    if (!handled) kept.push(item);
  }
  return { kept, merged, ambiguous };
}
