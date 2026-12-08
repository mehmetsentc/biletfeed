/**
 * Haber ↔ sanatçı eşleşmesi (saf fonksiyon).
 *
 * Kural: yalnızca KESİN ve TEKİL eşleşme bağlanır.
 *  - AI'ın çıkardığı sanatçı adı ile kayıttaki ad normalize edildiğinde birebir aynıysa, ve
 *  - aynı normalize ada sahip TEK bir sanatçı varsa bağlanır.
 *  - Aynı adı taşıyan birden çok sanatçı varsa hiçbirine bağlanmaz (belirsiz) — editöre bırakılır.
 * Başlıkta geçen adlar ancak ad ≥ 5 karakter, tam kelime sınırında ve tekil ise "öneri" olur.
 * İsim benzerliği (bulanık eşleşme) ile asla bağlantı/birleştirme yapılmaz.
 */
import { artistKey, foldTurkish } from '@/lib/feed/dedupe';

export type ArtistLite = { id: string; name: string };

export type ArtistMatchResult = {
  linked: string[];
  suggested: string[];
  ambiguous: string[];
};

function indexByKey(artists: ArtistLite[]): Map<string, ArtistLite[]> {
  const map = new Map<string, ArtistLite[]>();
  for (const a of artists) {
    const k = artistKey(a.name);
    if (!k) continue;
    map.set(k, [...(map.get(k) ?? []), a]);
  }
  return map;
}

function mentions(text: string, key: string): boolean {
  const hay = ` ${foldTurkish(text).replace(/[^a-z0-9]+/g, ' ')} `;
  return hay.includes(` ${key} `);
}

export function matchArtists(
  input: { artistName?: string | null; title: string },
  artists: ArtistLite[]
): ArtistMatchResult {
  const byKey = indexByKey(artists);
  const linked = new Set<string>();
  const suggested = new Set<string>();
  const ambiguous = new Set<string>();

  const names = (input.artistName ?? '')
    .split(/\s*(?:,|&|\bve\b|\bfeat\.?\b|\bx\b)\s*/i)
    .map((n) => n.trim())
    .filter(Boolean);
  for (const name of names) {
    const k = artistKey(name);
    if (!k) continue;
    const hits = byKey.get(k) ?? [];
    if (hits.length === 1) linked.add(hits[0].id);
    else if (hits.length > 1) ambiguous.add(name);
  }

  for (const [k, hits] of byKey) {
    if (k.length < 5 || !mentions(input.title, k)) continue;
    if (hits.length === 1) {
      if (!linked.has(hits[0].id)) suggested.add(hits[0].id);
    } else {
      ambiguous.add(hits[0].name);
    }
  }

  return { linked: [...linked], suggested: [...suggested].slice(0, 5), ambiguous: [...ambiguous] };
}
