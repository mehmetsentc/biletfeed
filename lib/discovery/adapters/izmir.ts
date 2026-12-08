import { z } from 'zod';
import type { ScrapedEventRaw, ScraperAdapter, ScraperResult } from '@/lib/scraper/types';
import { discoveryFetch, DiscoveryFetchError, mapWithConcurrency } from '@/lib/discovery/http';
import { cityFieldsFromEvidence, decideEventLocation, type LocationEvidence } from '@/lib/discovery/location';
import { checkExternalTicketUrl, TICKET_LINK_DOMAINS } from '@/lib/discovery/safe-url';
import { mapCategory } from '@/lib/scraper/normalize';

/**
 * İzmir Büyükşehir Belediyesi — Kültür Sanat Etkinlikleri (resmî açık veri).
 *
 * Lisans: CC BY 4.0 (https://acikveri.bizizmir.com/tr/license) — atıfla ticari
 * kullanım serbest. Atıf metni kaynak envanterinde (`sources.ts`).
 *
 * Uç noktalar (2026-12-08 canlı doğrulandı):
 *   GET https://openapi.izmir.bel.tr/api/ibb/kultursanat/etkinlikler       → güncel liste (dizi)
 *   GET https://openapi.izmir.bel.tr/api/ibb/kultursanat/etkinlik/{Id}     → detay + SeansListesi
 * Gözlemler:
 *   - Tarihler saat dilimsiz ("2026-12-13T18:00:00") → Europe/Istanbul (UTC+3, yaz saati yok).
 *   - Bilinmeyen kimlikte detay 200 + tüm alanlar null döner (hata değil).
 *   - Listede EtkinlikMerkezi metin, detayda nesne (Adi, Adres, Koordinat…).
 *   - "İlçe Çok Amaçlı Salonlar" gibi toplu mekan adları tek mekana/ilçeye atanmaz.
 * Görseller (kultursanat.izmir.bel.tr) kopyalanmaz: hakları doğrulanmadı.
 */

export const IZMIR_API_BASE = 'https://openapi.izmir.bel.tr/api/ibb/kultursanat';
export const IZMIR_EVENT_PAGE_BASE = 'https://kultursanat.izmir.bel.tr/Etkinlikler/';

const nullishString = z.string().nullish();
const nullishBool = z.boolean().nullish();

/** Liste öğesi — alanların hepsi eksik/null olabilir; yalnız Id zorunlu */
export const IzmirListItemSchema = z
  .object({
    Id: z.coerce.number().int().positive(),
    Adi: nullishString,
    Tur: nullishString,
    EtkinlikBaslamaTarihi: nullishString,
    EtkinlikBitisTarihi: nullishString,
    EtkinlikMerkezi: z.union([z.string(), z.object({ Adi: nullishString }).passthrough()]).nullish(),
    KisaAciklama: nullishString,
    BiletSatisLinki: nullishString,
    UcretsizMi: nullishBool,
    Resim: nullishString,
    KucukAfis: nullishString,
    EtkinlikUrl: nullishString
  })
  .passthrough();
export type IzmirListItem = z.infer<typeof IzmirListItemSchema>;

export const IzmirSessionSchema = z
  .object({
    SeansBaslangicTarihi: nullishString,
    SeansBitisTarihi: nullishString,
    UcretsizMi: nullishBool,
    BiletSatisLinki: nullishString,
    BiletSatisAciklama: nullishString,
    SatisaSunusTarihi: nullishString
  })
  .passthrough();
export type IzmirSession = z.infer<typeof IzmirSessionSchema>;

export const IzmirDetailSchema = z
  .object({
    Adi: nullishString,
    Tur: nullishString,
    Aciklama: nullishString,
    AciklamaOzeti: nullishString,
    EtkinlikUrl: nullishString,
    EtkinlikMerkezi: z
      .object({ Id: z.coerce.number().nullish(), Adi: nullishString, Adres: nullishString })
      .passthrough()
      .nullish(),
    SeansListesi: z.array(z.unknown()).nullish()
  })
  .passthrough();
export type IzmirDetail = z.infer<typeof IzmirDetailSchema>;

/** Liste yanıtı: dizi olmalı; bozuk öğeler atlanır (tamamı reddedilmez) */
export function parseIzmirList(json: unknown): { items: IzmirListItem[]; invalid: number } {
  if (!Array.isArray(json)) throw new Error('İzmir API: liste yanıtı dizi değil');
  const items: IzmirListItem[] = [];
  let invalid = 0;
  for (const raw of json) {
    const r = IzmirListItemSchema.safeParse(raw);
    if (r.success) items.push(r.data);
    else invalid += 1;
  }
  return { items, invalid };
}

/** Detay: tüm alanlar null ise "bulunamadı" (API 404 yerine böyle döner) */
export function parseIzmirDetail(json: unknown): IzmirDetail | null {
  const r = IzmirDetailSchema.safeParse(json);
  if (!r.success) return null;
  const d = r.data;
  if (!d.Adi && !d.SeansListesi && !d.EtkinlikMerkezi && !d.Aciklama) return null;
  return d;
}

/**
 * Kaynağın tarih biçimi: saat dilimsiz yerel saat. Europe/Istanbul 2016'dan beri
 * sabit UTC+3. Saat dilimi verilmişse olduğu gibi. Biçim tanınmazsa null —
 * tarih/saat UYDURULMAZ.
 */
export function parseIzmirDate(value: string | null | undefined): Date | null {
  const s = value?.trim();
  if (!s) return null;
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/.exec(s);
  if (!m) return null;
  const iso = `${m[1]}T${m[2]}${m[3] ?? ':00'}${m[5] ?? '+03:00'}`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

const ENTITY_MAP: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export function htmlToPlainText(html: string | null | undefined, max = 600): string {
  if (!html) return '';
  let t = html
    .replace(/<\s*(br|\/p|\/div|\/li)\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (all, n) => ENTITY_MAP[n.toLowerCase()] ?? all)
    // Kaynakta Word kaynaklı kesme işareti çift tırnağa dönmüş olabiliyor: İzmir"in → İzmir'in
    .replace(/(\p{L})"(\p{Ll}{1,6})(?=[\s.,;:!?)]|$)/gu, "$1'$2")
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length > max) t = `${t.slice(0, max - 1).replace(/\s+\S*$/, '')}…`;
  return t;
}

/** Birden çok yer/ilçeyi kapsayan toplu mekan adları (tek mekana atanmaz) */
const GENERIC_VENUE = /(salonlar[ıi]?\b|merkezleri\b|mekanlar[ıi]?\b|çeşitli|muhtelif|\bvb\.?|ilçeler|mahalleler|farklı noktalar)/i;
export function isGenericVenueName(name: string): boolean {
  return GENERIC_VENUE.test(name);
}

const RESERVATION_HINT = /(rezervasyon|ön kayıt|on kayit|kayıt yaptır|kayit yaptir|davetiye|ücretsiz bilet al|kontenjan)/i;

const IZMIR_TICKET_HOSTS = [
  'izmir.bel.tr',
  ...Object.entries(TICKET_LINK_DOMAINS)
    .filter(([k]) => k !== 'IZMIR_ACIK_VERI')
    .flatMap(([, v]) => v)
];

function venueNameOf(item: IzmirListItem, detail: IzmirDetail | null): string {
  const fromDetail = detail?.EtkinlikMerkezi?.Adi?.trim();
  if (fromDetail) return fromDetail;
  const m = item.EtkinlikMerkezi;
  if (typeof m === 'string') return m.trim();
  return m?.Adi?.trim() ?? '';
}

function stripTypePrefix(title: string, tur: string | null | undefined): string {
  if (!tur) return title;
  const re = new RegExp(`^\\s*${tur.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:\\s*`, 'i');
  const stripped = title.replace(re, '').trim();
  return stripped.length >= 3 ? stripped : title;
}

function sessionKey(d: Date): string {
  // İstanbul yerel saatiyle YYYYMMDDHHmm
  const local = new Date(d.getTime() + 3 * 3600_000);
  return local.toISOString().slice(0, 16).replace(/[-:T]/g, '');
}

export interface IzmirNormalizeNote {
  externalId: string;
  code: 'start_missing' | 'end_missing' | 'generic_venue' | 'ticket_link_rejected' | 'detail_missing' | 'address_ambiguous';
  detail: string;
}

/**
 * Saf dönüştürme: liste öğesi (+ varsa detay) → seans başına bir kayıt.
 * Görsel kopyalanmaz; açıklama CC BY kapsamında düz metin + kısaltma.
 */
export function normalizeIzmirEvent(
  item: IzmirListItem,
  detail: IzmirDetail | null
): { events: ScrapedEventRaw[]; notes: IzmirNormalizeNote[] } {
  const notes: IzmirNormalizeNote[] = [];
  const baseId = String(item.Id);
  const rawTitle = (detail?.Adi ?? item.Adi ?? '').replace(/\s+/g, ' ').trim();
  const tur = detail?.Tur ?? item.Tur ?? null;
  const title = stripTypePrefix(rawTitle, tur);

  const sessions = (detail?.SeansListesi ?? [])
    .map((s) => IzmirSessionSchema.safeParse(s))
    .filter((r): r is { success: true; data: IzmirSession } => r.success)
    .map((r) => r.data);

  type Slot = { start: Date | null; end: Date | null; free: boolean | null; link: string | null; note: string };
  const slots: Slot[] = sessions.length
    ? sessions.map((s) => ({
        start: parseIzmirDate(s.SeansBaslangicTarihi),
        end: parseIzmirDate(s.SeansBitisTarihi),
        free: s.UcretsizMi ?? item.UcretsizMi ?? null,
        link: s.BiletSatisLinki ?? item.BiletSatisLinki ?? null,
        note: s.BiletSatisAciklama ?? ''
      }))
    : [
        {
          start: parseIzmirDate(item.EtkinlikBaslamaTarihi),
          end: parseIzmirDate(item.EtkinlikBitisTarihi),
          free: item.UcretsizMi ?? null,
          link: item.BiletSatisLinki ?? null,
          note: ''
        }
      ];
  if (!detail) notes.push({ externalId: baseId, code: 'detail_missing', detail: 'Detay alınamadı; liste verisiyle devam' });

  // Konum: veri seti İzmir BB kapsamında → il yapılandırılmış kanıt.
  // Mekan adresi ilçe/il kanıtı olarak eklenir; çok yerli adres kullanılmaz.
  const venueName = venueNameOf(item, detail);
  const genericVenue = venueName ? isGenericVenueName(venueName) : false;
  if (genericVenue) {
    notes.push({ externalId: baseId, code: 'generic_venue', detail: `Toplu mekan adı: "${venueName}" — mekan/ilçe atanmadı` });
  }
  const address = htmlToPlainText(detail?.EtkinlikMerkezi?.Adres ?? '', 200);
  const addressUsable = address && !/\bvb\.?\b/i.test(address) && address.split(',').length <= 4;
  if (address && !addressUsable) {
    notes.push({ externalId: baseId, code: 'address_ambiguous', detail: `Adres birden çok yer içeriyor: "${address}"` });
  }
  const evidence: LocationEvidence[] = [{ source: 'structured', value: 'izmir' }];
  if (addressUsable && !genericVenue) evidence.push({ source: 'venue_address', value: address });
  const loc = cityFieldsFromEvidence(evidence);
  const decision = decideEventLocation(evidence);
  const district = !genericVenue && decision.slug === 'izmir' ? decision.district : null;

  const description = htmlToPlainText(detail?.AciklamaOzeti || detail?.Aciklama || item.KisaAciklama, 600);
  const { categorySlug, eventType } = mapCategory(title, description, [tur ?? '']);

  const slug = (detail?.EtkinlikUrl ?? item.EtkinlikUrl ?? '').trim();
  const sourcePage = /^[A-Za-z0-9-]{3,200}$/.test(slug) ? `${IZMIR_EVENT_PAGE_BASE}${slug}` : '';

  const valid = slots.filter((s) => {
    if (!s.start) {
      notes.push({ externalId: baseId, code: 'start_missing', detail: 'Başlangıç tarihi yok/okunamadı — kayıt oluşturulmadı' });
      return false;
    }
    return true;
  });
  const multi = valid.length > 1;

  const events = valid.map((s): ScrapedEventRaw => {
    const start = s.start!;
    const key = sessionKey(start);
    const externalId = multi ? `${baseId}-${key}` : baseId;
    const tags = ['acik-veri', 'izmir-bb'];
    let end = s.end;
    if (!end || end.getTime() < start.getTime()) {
      notes.push({ externalId, code: 'end_missing', detail: 'Bitiş yok/geçersiz — başlangıç ile aynı alındı (süre uydurulmadı)' });
      end = start;
      tags.push('bitis-bilinmiyor');
    }

    let ticketUrl: string | null = null;
    if (s.link?.trim()) {
      const check = checkExternalTicketUrl(s.link.trim(), 'IZMIR_ACIK_VERI', IZMIR_TICKET_HOSTS);
      if (check.url) ticketUrl = check.url;
      else notes.push({ externalId, code: 'ticket_link_rejected', detail: `Bilet linki reddedildi (${check.problem})` });
    }

    const free = s.free === true;
    if (free) tags.push('ucretsiz');
    if (RESERVATION_HINT.test(s.note)) tags.push('rezervasyon-gerekli');
    if (!free && !ticketUrl) tags.push('bilgi-amacli');
    if (district) tags.push(`ilce-${district}`);

    return {
      platform: 'IZMIR_ACIK_VERI',
      externalId,
      externalUrl: sourcePage,
      ticketUrl,
      title,
      description,
      shortDescription: description.slice(0, 200),
      coverImage: '',
      ...loc,
      venue: genericVenue ? undefined : venueName || undefined,
      address: genericVenue || !addressUsable ? undefined : address,
      categorySlug,
      eventType,
      startDate: start,
      endDate: end,
      price: 0,
      isFree: free,
      priceKnown: s.free === true,
      tags,
      sessionId: multi ? key : undefined
    };
  });

  return { events, notes };
}

async function getJson(url: string): Promise<unknown> {
  const res = await discoveryFetch(url, { headers: { Accept: 'application/json' } });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new DiscoveryFetchError('http_error', `İzmir API: geçersiz yanıt, JSON değil (${url})`);
  }
}

export async function scrapeIzmirOpenData(): Promise<ScraperResult> {
  const errors: string[] = [];
  let listing: IzmirListItem[] = [];
  try {
    const parsed = parseIzmirList(await getJson(`${IZMIR_API_BASE}/etkinlikler`));
    listing = parsed.items;
    if (parsed.invalid) errors.push(`izmir: ${parsed.invalid} liste öğesi şemaya uymadı (atlandı)`);
  } catch (e) {
    return {
      platform: 'IZMIR_ACIK_VERI',
      events: [],
      errors: [`izmir: liste alınamadı — ${e instanceof Error ? e.message : String(e)}`],
      completeness: {
        listingPlanned: 1, listingOk: 0, listingFailed: 1, detailPlanned: 0, detailOk: 0,
        detailFallback: 0, truncated: false, complete: false, seenExternalIds: []
      }
    };
  }

  let detailOk = 0;
  let detailFallback = 0;
  const mapped = await mapWithConcurrency(listing, 2, async (item) => {
    let detail: IzmirDetail | null = null;
    try {
      detail = parseIzmirDetail(await getJson(`${IZMIR_API_BASE}/etkinlik/${item.Id}`));
    } catch (e) {
      errors.push(`izmir: detay ${item.Id} — ${e instanceof Error ? e.message : String(e)}`);
    }
    if (detail) detailOk += 1;
    else detailFallback += 1;
    return normalizeIzmirEvent(item, detail);
  });
  const results = mapped.results.filter((r): r is NonNullable<typeof r> => Boolean(r));
  if (mapped.skipped) errors.push(`izmir: ${mapped.skipped} detay bütçe nedeniyle atlandı`);

  const events = results.flatMap((r) => r.events);
  for (const n of results.flatMap((r) => r.notes)) errors.push(`izmir: ${n.externalId} ${n.code} — ${n.detail}`);

  return {
    platform: 'IZMIR_ACIK_VERI',
    events,
    errors,
    completeness: {
      listingPlanned: 1,
      listingOk: 1,
      listingFailed: 0,
      detailPlanned: listing.length,
      detailOk,
      detailFallback,
      truncated: mapped.skipped > 0,
      // Liste tek çağrıda tam gelir; bütçe nedeniyle atlanan kayıt varsa eksik
      complete: mapped.skipped === 0,
      seenExternalIds: events.map((e) => e.externalId)
    }
  };
}

export const izmirOpenDataAdapter: ScraperAdapter = {
  platform: 'IZMIR_ACIK_VERI',
  label: 'İzmir BB Açık Veri',
  scrapeNewEvents: scrapeIzmirOpenData
};
