/**
 * AI taslağı için olgu ve telif güvenlik kontrolü (saf fonksiyon, AI/DB yok).
 *
 * AI'ın kaynakta olmayan bilgi üretmesini tam olarak tespit etmek mümkün
 * değildir; bu kontrol en riskli ve ölçülebilir işaretleri yakalar ve
 * editöre gösterir. Uyarısı olan taslak otomatik yayına ASLA gidemez.
 *
 *  - unsupported_number: taslakta olup kaynakta geçmeyen rakam (tarih, yıl, fiyat, saat)
 *  - unsupported_quote:  kaynakta olmayan tırnaklı söz (uydurma alıntı riski)
 *  - verbatim_copy:      kaynaktan 12+ kelimelik birebir dizi (telif riski)
 *  - rumor_language:     söylenti dili ("iddia", "kulis", "rumor") — doğrulanmamış olgu riski
 */
import { foldTurkish } from '@/lib/feed/dedupe';

export type FactCheckIssue = {
  code: 'unsupported_number' | 'unsupported_quote' | 'verbatim_copy' | 'rumor_language';
  detail: string;
};

export type FactCheckResult = { ok: boolean; issues: FactCheckIssue[] };

const VERBATIM_WINDOW = 12;

function words(text: string): string[] {
  return foldTurkish(text)
    .replace(/['’`]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function numbersIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(/\d+(?:[.,:]\d+)*/g)) {
    const n = m[0].replace(/[.,:]/g, '');
    // 1 haneli sayılar (sıra, "3 konser") düşük risk — yine de kontrol edilir
    out.add(n.replace(/^0+(?=\d)/, ''));
  }
  return out;
}

function quotesIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/["“”«»]([^"“”«»]{12,300})["“”«»]/g)) out.push(m[1].trim());
  return out;
}

const RUMOR_TERMS = ['iddia', 'kulis', 'soylenti', 'dedikodu', 'rumor', 'reportedly', 'kulaktan', 'sizan bilgi'];

export function checkDraftAgainstSource(
  draft: { title: string; summary?: string | null; content: string },
  sourceText: string
): FactCheckResult {
  const issues: FactCheckIssue[] = [];
  const draftText = `${draft.title}\n${draft.summary ?? ''}\n${draft.content}`;

  const sourceNumbers = numbersIn(sourceText);
  const missing = [...numbersIn(draftText)].filter((n) => !sourceNumbers.has(n));
  if (missing.length > 0) {
    issues.push({ code: 'unsupported_number', detail: `Kaynakta geçmeyen rakamlar: ${missing.slice(0, 8).join(', ')}` });
  }

  const foldedSource = foldTurkish(sourceText);
  for (const q of quotesIn(draftText)) {
    if (!foldedSource.includes(foldTurkish(q).slice(0, 40))) {
      issues.push({ code: 'unsupported_quote', detail: `Kaynakta olmayan alıntı: “${q.slice(0, 80)}”` });
    }
  }

  const sw = words(sourceText);
  if (sw.length >= VERBATIM_WINDOW) {
    const grams = new Set<string>();
    for (let i = 0; i + VERBATIM_WINDOW <= sw.length; i += 1) grams.add(sw.slice(i, i + VERBATIM_WINDOW).join(' '));
    const dw = words(draft.content);
    for (let i = 0; i + VERBATIM_WINDOW <= dw.length; i += 1) {
      const g = dw.slice(i, i + VERBATIM_WINDOW).join(' ');
      if (grams.has(g)) {
        issues.push({ code: 'verbatim_copy', detail: `Kaynaktan birebir dizi: “${g.slice(0, 90)}…”` });
        break;
      }
    }
  }

  const foldedDraft = ` ${foldTurkish(draftText)} `;
  const rumor = RUMOR_TERMS.filter((t) => foldedDraft.includes(t));
  if (rumor.length > 0) {
    issues.push({ code: 'rumor_language', detail: `Doğrulanmamış bilgi dili: ${rumor.join(', ')}` });
  }

  return { ok: issues.length === 0, issues };
}
