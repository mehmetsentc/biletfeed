/**
 * RSS feed çekme ve ayrıştırma — müzik/etkinlik haberleri
 */
import type { DiscoveredItem } from '@/lib/feed/ai-editor';
import type { RssSource } from './sources';
import { fetchPublicText, safeExternalLink } from '@/lib/security/safe-url';
import { hostAllowlistFor } from '@/lib/security/pinned-fetch';

interface RssItem {
  title: string;
  link: string;
  description: string;
}

/** Basit RSS XML ayrıştırıcı — cheerio gerektirmez */
function parseRssXml(xml: string): RssItem[] {
  const items: RssItem[] = [];

  // <item> bloklarını çıkar
  const itemRegex = /<item[^>]*>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;

  while ((match = itemRegex.exec(xml)) !== null) {
    const block = match[1];

    const title = extractTag(block, 'title');
    const link = extractTag(block, 'link') || extractTag(block, 'guid');
    const description =
      extractTag(block, 'description') ||
      extractTag(block, 'summary') ||
      extractTag(block, 'content:encoded');

    // Kaynak içeriği güvenilmezdir: yalnızca http(s) bağlantılar (javascript:, data: vb. reddedilir)
    const safeLink = link ? safeExternalLink(decodeBasicEntities(link)) : null;
    if (title && safeLink) {
      items.push({
        title: stripHtml(title).slice(0, 300),
        link: safeLink,
        description: stripHtml(description).slice(0, 600)
      });
    }
  }

  return items;
}

function extractTag(xml: string, tag: string): string {
  // CDATA içeriğini de yakala
  const cdataRe = new RegExp(
    `<${tag}[^>]*>\\s*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>\\s*<\\/${tag}>`,
    'i'
  );
  const plainRe = new RegExp(`<${tag}[^>]*>([^<]*)<\\/${tag}>`, 'i');

  const cdata = cdataRe.exec(xml);
  if (cdata) return cdata[1].trim();

  const plain = plainRe.exec(xml);
  if (plain) return plain[1].trim();

  return '';
}

function decodeBasicEntities(value: string): string {
  return value.replace(/&amp;/g, '&').trim();
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Tek bir RSS kaynağını çek */
async function fetchRssFeed(source: RssSource): Promise<RssItem[]> {
  const xml = await fetchRssXml(source);
  return parseRssXml(xml);
}

/**
 * Ham RSS (GÖREV 07.1): SSRF korumalı indirme (https, iç ağ/DNS, yönlendirme
 * doğrulaması, akışta 2 MB sınırı, 10 sn). DOCTYPE/ENTITY içeren belgeler
 * reddedilir (XXE / "billion laughs"); ayrıştırıcı zaten varlık genişletmez.
 */
async function fetchRssXml(source: RssSource): Promise<string> {
  const xml = await fetchPublicText(source.url, {
    userAgent: 'BiletFeed-Bot/1.0 (news aggregator)',
    timeoutMs: 10_000,
    maxBytes: 2_000_000,
    log: { policy: 'feed-rss', sourceId: source.name },
    // Kaynak bazlı izin listesi: yönlendirme başka bir ana bilgisayara giderse reddedilir.
    allowedHosts: hostAllowlistFor(source.url, source.allowedHosts)
  });
  assertSafeFeedXml(xml);
  return xml;
}

export function assertSafeFeedXml(xml: string): void {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('RSS belgesi DOCTYPE/ENTITY içeriyor — reddedildi');
  if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(xml)) throw new Error('Geçersiz RSS yanıtı');
}

/**
 * GÖREV 07: tek kaynak, anahtar kelime filtresi YOK (kapsam ön filtresi
 * `lib/feed/scope.ts` ile ayrıca uygulanır). Başlıksız/bağlantısız öğeler atlanır.
 */
export async function fetchRssSourceItems(source: RssSource, limit = 15): Promise<DiscoveredItem[]> {
  const items = await fetchRssFeed(source);
  return items.slice(0, limit).map((item) => ({
    sourceUrl: item.link,
    sourceTitle: item.title,
    sourceSnippet: item.description || undefined,
    sourceName: source.name
  }));
}

/** Test için: ham XML ayrıştırıcı */
export function parseRssForTest(xml: string): RssItem[] {
  return parseRssXml(xml);
}

/**
 * Tüm RSS kaynaklarını çek, DiscoveredItem listesi döndür.
 * İlgisiz başlıkları basit anahtar kelime filtresiyle eler.
 */
export async function discoverViaRss(
  sources: RssSource[]
): Promise<{ items: DiscoveredItem[]; errors: string[] }> {
  const items: DiscoveredItem[] = [];
  const errors: string[] = [];

  // Müzik/etkinlik ile ilgili anahtar kelimeler
  const MUSIC_KEYWORDS = [
    'konser', 'concert', 'festival', 'sahne', 'müzik', 'music',
    'sanatçı', 'artist', 'bilet', 'ticket', 'tour', 'turne',
    'dj', 'live', 'band', 'rock', 'pop', 'electronic', 'party',
    'albüm', 'album', 'single', 'gig', 'show', 'performance',
    'etkinlik', 'event', 'club', 'venue', 'mekân'
  ];

  for (const source of sources) {
    try {
      const rssItems = await fetchRssFeed(source);

      for (const item of rssItems.slice(0, 10)) {
        const text = `${item.title} ${item.description}`.toLowerCase();
        const isRelevant = MUSIC_KEYWORDS.some((kw) => text.includes(kw));
        if (!isRelevant) continue;

        items.push({
          sourceUrl: item.link,
          sourceTitle: item.title,
          sourceSnippet: item.description || undefined,
          sourceName: source.name
        });
      }
    } catch (err) {
      errors.push(
        `RSS hatası (${source.name}): ${err instanceof Error ? err.message : String(err)}`
      );
    }

    // Kaynaklar arası 200ms gecikme
    await new Promise((r) => setTimeout(r, 200));
  }

  return { items, errors };
}
