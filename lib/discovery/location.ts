import {
  DISTRICT_TO_PROVINCE,
  MULTI_PROVINCE_REGIONS,
  NON_PROVINCE_LOCATIONS,
  TURKEY_PROVINCES,
  getProvinceBySlug,
  resolveLocation,
  toLocationKey
} from '@/lib/discovery/provinces';

/**
 * Kanıta dayalı etkinlik konumu (GÖREV 06.2).
 *
 * Kural: konum doğrulanamıyorsa hiçbir etkinlik İstanbul'a (ya da başka bir
 * ile) atanmaz. Adaptörler ham kanıtı toplar; karar burada verilir.
 *
 * Güvenilirlik sırası (yüksekten düşüğe):
 *   structured     — kaynağın yapılandırılmış şehir alanı (ör. Passo locationId)
 *   address        — etkinliğin açık adresi
 *   schema_org     — Schema.org Event.location (addressLocality / addressRegion)
 *   venue_address  — mekanın doğrulanmış adresi
 *   district       — ilçe alanı
 *   existing_venue — BiletFeed'de aynı adlı mekanın kayıtlı şehri (tek şehirse)
 *   page_text      — başlık / mekan adı / sayfa metnindeki yer adı
 *   listing_city   — kaynağın liste URL'sindeki şehir (Bubilet'te yanlış olabiliyor)
 */
export type LocationEvidenceSource =
  | 'structured'
  | 'address'
  | 'schema_org'
  | 'venue_address'
  | 'district'
  | 'existing_venue'
  | 'page_text'
  | 'listing_city';

export interface LocationEvidence {
  source: LocationEvidenceSource;
  value: string;
}

export type LocationStatus = 'verified' | 'inferred' | 'ambiguous' | 'conflict' | 'unknown';

export interface LocationDecision {
  status: LocationStatus;
  /** Yalnızca verified / inferred durumunda dolu */
  slug: string | null;
  name: string | null;
  district: string | null;
  source: LocationEvidenceSource | null;
  /** Belirsiz / çelişkili durumda aday il slug'ları */
  candidates: string[];
  reason: string;
}

const SOURCE_RANK: Record<LocationEvidenceSource, number> = {
  structured: 1,
  address: 2,
  schema_org: 3,
  venue_address: 4,
  district: 5,
  existing_venue: 6,
  page_text: 7,
  listing_city: 8
};

/** Bu kaynaklardan gelen il tek başına "doğrulanmış" sayılır */
const STRONG_SOURCES = new Set<LocationEvidenceSource>([
  'structured',
  'address',
  'schema_org',
  'venue_address',
  'district',
  'existing_venue'
]);

/**
 * Serbest metinde yer adı olarak geçtiğinde yanıltıcı olabilecek kelimeler
 * (Van Gogh, Batman, "ordu", "tokat", "side" …). Yalnızca serbest metin
 * taramasında yok sayılır; yapılandırılmış alanlarda geçerlidir.
 */
const AMBIGUOUS_TEXT_WORDS = new Set([
  'van', 'batman', 'ordu', 'tokat', 'side', 'kas', 'lara', 'mus', 'kars', 'ege',
  'bolu', 'rize', 'mersin', 'sinop', 'urla', 'enez', 'biga', 'kilis', 'karadeniz',
  'guneydogu', 'aksaray'
]);

const PROVINCE_KEYS = new Map(TURKEY_PROVINCES.map((p) => [toLocationKey(p.name), p.slug]));

interface TextHit {
  kind: 'province' | 'district' | 'region' | 'other';
  slug: string;
  district?: string;
  candidates?: readonly string[];
}

/** Serbest metindeki yer adlarını bulur (tek kelime ve iki kelimelik öbekler). */
export function findPlacesInText(text: string, { strict }: { strict: boolean }): TextHit[] {
  const words = toLocationKey(text).split('-').filter(Boolean);
  const hits: TextHit[] = [];
  const seen = new Set<string>();
  const push = (h: TextHit) => {
    const k = `${h.kind}:${h.slug}:${h.district ?? ''}`;
    if (!seen.has(k)) {
      seen.add(k);
      hits.push(h);
    }
  };
  const grams: string[] = [];
  for (let i = 0; i < words.length; i++) {
    if (i + 1 < words.length) grams.push(`${words[i]}-${words[i + 1]}`);
    grams.push(words[i]!);
  }
  for (const g of grams) {
    if (!strict && AMBIGUOUS_TEXT_WORDS.has(g)) continue;
    const province = PROVINCE_KEYS.get(g) ?? (getProvinceBySlug(g) ? g : undefined);
    if (province) {
      push({ kind: 'province', slug: province });
      continue;
    }
    if (DISTRICT_TO_PROVINCE[g]) {
      push({ kind: 'district', slug: DISTRICT_TO_PROVINCE[g]!, district: g });
      continue;
    }
    if (MULTI_PROVINCE_REGIONS[g]) {
      push({ kind: 'region', slug: g, candidates: MULTI_PROVINCE_REGIONS[g] });
      continue;
    }
    if (strict && NON_PROVINCE_LOCATIONS[g]) push({ kind: 'other', slug: g });
  }
  return hits;
}

interface Candidate {
  slug: string;
  source: LocationEvidenceSource;
  district?: string;
  /** Serbest metindeki eşleşme yalnızca bir ilçe adıydı (il adı değil) */
  viaDistrictName?: boolean;
}

function candidatesFromEvidence(ev: LocationEvidence): { found: Candidate[]; regions: string[][] } {
  const value = ev.value?.trim();
  if (!value) return { found: [], regions: [] };
  const structuredField = ev.source !== 'page_text' && ev.source !== 'address' && ev.source !== 'venue_address';

  // Tek değerli alanlar (şehir alanı, ilçe, liste şehri): doğrudan çöz
  if (structuredField) {
    const direct = resolveLocation(value);
    if (direct) {
      return {
        found: [
          {
            slug: direct.slug,
            source: ev.source,
            district: direct.kind === 'district' ? toLocationKey(value) : undefined
          }
        ],
        regions: []
      };
    }
    const region = MULTI_PROVINCE_REGIONS[toLocationKey(value)];
    return { found: [], regions: region ? [[...region]] : [] };
  }

  // Serbest metin (adres, mekan adresi, başlık): içindeki yer adlarını tara
  const hits = findPlacesInText(value, { strict: ev.source !== 'page_text' });
  const found: Candidate[] = [];
  const regions: string[][] = [];
  for (const h of hits) {
    if (h.kind === 'region') regions.push([...(h.candidates ?? [])]);
    else found.push({ slug: h.slug, source: ev.source, district: h.district, viaDistrictName: h.kind === 'district' });
  }
  return { found, regions };
}

function decision(
  status: LocationStatus,
  reason: string,
  extra: Partial<LocationDecision> = {}
): LocationDecision {
  return { status, slug: null, name: null, district: null, source: null, candidates: [], reason, ...extra };
}

function nameOf(slug: string): string {
  return getProvinceBySlug(slug)?.name ?? NON_PROVINCE_LOCATIONS[slug] ?? slug;
}

export function decideEventLocation(evidence: LocationEvidence[]): LocationDecision {
  const ordered = [...evidence]
    .filter((e) => e.value?.trim())
    .sort((a, b) => SOURCE_RANK[a.source] - SOURCE_RANK[b.source]);

  const all: Candidate[] = [];
  const regions: string[][] = [];
  for (const ev of ordered) {
    const { found, regions: r } = candidatesFromEvidence(ev);
    all.push(...found);
    regions.push(...r);
  }

  if (all.length === 0) {
    if (regions.length) {
      const candidates = [...new Set(regions.flat())];
      return decision('ambiguous', 'Çok illi bölge adı (ör. Kapadokya); mekan/adres kanıtı yok', { candidates });
    }
    return decision('unknown', 'Konum kanıtı yok');
  }

  const strong = all.filter((c) => STRONG_SOURCES.has(c.source));
  const strongSlugs = [...new Set(strong.map((c) => c.slug))];

  if (strongSlugs.length > 1) {
    // Yapılandırılmış il alanı tek bir il diyor, diğer adaylar yalnızca adres
    // metnindeki İLÇE ADI eşleşmesinden geliyorsa (ör. İzmir Konak'taki Çankaya
    // mahallesi ↔ Ankara Çankaya ilçesi) yapılandırılmış alan geçerlidir; ilçe
    // atanmaz. Adreste açıkça başka bir İL adı geçiyorsa çakışma korunur.
    const structuredSlugs = [...new Set(strong.filter((c) => c.source === 'structured').map((c) => c.slug))];
    if (structuredSlugs.length === 1) {
      const sSlug = structuredSlugs[0]!;
      const others = strong.filter((c) => c.slug !== sSlug);
      if (others.every((c) => c.viaDistrictName)) {
        return {
          status: 'verified',
          slug: sSlug,
          name: nameOf(sSlug),
          district: null,
          source: 'structured',
          candidates: [...new Set(others.map((c) => c.slug))],
          reason: `structured kaynağından; adresteki ilçe adı başka ilde de var (${[...new Set(others.map((c) => c.district ?? c.slug))].join(', ')}) — ilçe atanmadı`
        };
      }
    }
    return decision('conflict', `Güçlü kaynaklar farklı iller gösteriyor: ${strongSlugs.join(', ')}`, {
      candidates: strongSlugs
    });
  }

  if (strongSlugs.length === 1) {
    const slug = strongSlugs[0]!;
    // Zayıf kanıt (başlık / liste şehri) farklı bir il söylüyorsa çelişki → inceleme
    const weakOther = [...new Set(all.filter((c) => !STRONG_SOURCES.has(c.source) && c.slug !== slug).map((c) => c.slug))];
    const titleOther = all.filter((c) => c.source === 'page_text' && c.slug !== slug);
    if (titleOther.length > 0) {
      return decision('conflict', `Başlık/metin farklı il gösteriyor: ${slug} ↔ ${weakOther.join(', ')}`, {
        candidates: [slug, ...weakOther]
      });
    }
    const best = strong.find((c) => c.slug === slug)!;
    return {
      status: 'verified',
      slug,
      name: nameOf(slug),
      district: all.find((c) => c.slug === slug && c.district)?.district ?? null,
      source: best.source,
      candidates: [],
      reason: `${best.source} kaynağından`
    };
  }

  // Yalnız zayıf kanıt: başlık/metin tek il gösteriyorsa çıkarım kabul edilir;
  // liste şehri başlıkla çelişirse ya da tek kanıt liste şehriyse inceleme.
  const textSlugs = [...new Set(all.filter((c) => c.source === 'page_text').map((c) => c.slug))];
  const listingSlugs = [...new Set(all.filter((c) => c.source === 'listing_city').map((c) => c.slug))];

  if (textSlugs.length > 1) {
    return decision('conflict', `Metinde birden fazla il: ${textSlugs.join(', ')}`, { candidates: textSlugs });
  }
  if (textSlugs.length === 1) {
    const slug = textSlugs[0]!;
    return {
      status: 'inferred',
      slug,
      name: nameOf(slug),
      district: all.find((c) => c.slug === slug && c.district)?.district ?? null,
      source: 'page_text',
      candidates: listingSlugs.filter((s) => s !== slug),
      reason:
        listingSlugs.length && !listingSlugs.includes(slug)
          ? `Başlık/mekan adı (${slug}) liste şehrinden (${listingSlugs.join(', ')}) üstün tutuldu`
          : 'Başlık/mekan adından çıkarım'
    };
  }
  // Yalnızca liste URL şehri var: kaynak sitenin kendi şehir sayfası — çıkarım
  if (listingSlugs.length === 1) {
    const slug = listingSlugs[0]!;
    return {
      status: 'inferred',
      slug,
      name: nameOf(slug),
      district: null,
      source: 'listing_city',
      candidates: [],
      reason: 'Yalnızca kaynağın şehir listesi sayfası'
    };
  }
  return decision('conflict', `Liste şehirleri çelişiyor: ${listingSlugs.join(', ')}`, { candidates: listingSlugs });
}

/** Otomatik yayın için yeterli mi? */
export function isPublishableLocation(d: LocationDecision): boolean {
  return (d.status === 'verified' || d.status === 'inferred') && !!d.slug;
}

/**
 * Adaptörler için: kanıttan citySlug/cityName alanlarını doldurur.
 * Konum doğrulanamazsa citySlug '' döner — doğrulama bunu reddeder ve
 * kayıt admin inceleme kuyruğuna düşer. Varsayılan şehir YOKTUR.
 */
export function cityFieldsFromEvidence(evidence: LocationEvidence[]): {
  citySlug: string;
  cityName: string;
  locationEvidence: LocationEvidence[];
  locationStatus: LocationStatus;
  locationReason: string;
  locationCandidates: string[];
} {
  const d = decideEventLocation(evidence);
  const ok = isPublishableLocation(d);
  return {
    citySlug: ok ? d.slug! : '',
    cityName: ok ? d.name! : '',
    locationEvidence: evidence.filter((e) => e.value?.trim()),
    locationStatus: d.status,
    locationReason: d.reason,
    locationCandidates: d.candidates
  };
}
