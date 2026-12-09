/**
 * Sosyal medya metin üretimi — YALNIZCA MİMARİ (GÖREV 07).
 *
 * Gerçek paylaşım YAPILMAZ: hiçbir platform API'si çağrılmaz, token tutulmaz.
 * Bu modül yayındaki bir haberden platform kurallarına uygun metin TASLAĞI üretir
 * (deterministik, AI'sız: olgu eklemez). Gerçek yayın için ileride her platformun
 * resmî API'si, hesap yetkilendirmesi ve ayrı onay akışı gerekir (ROADMAP).
 */
export type SocialPlatform = 'instagram' | 'facebook' | 'threads' | 'x' | 'tiktok' | 'youtube';

export const SOCIAL_LIMITS: Record<SocialPlatform, { maxChars: number; maxHashtags: number; linkInText: boolean }> = {
  instagram: { maxChars: 2200, maxHashtags: 10, linkInText: false },
  facebook: { maxChars: 5000, maxHashtags: 5, linkInText: true },
  threads: { maxChars: 500, maxHashtags: 3, linkInText: true },
  x: { maxChars: 280, maxHashtags: 2, linkInText: true },
  tiktok: { maxChars: 2200, maxHashtags: 6, linkInText: false },
  youtube: { maxChars: 5000, maxHashtags: 15, linkInText: true }
};

/** t.co vb. kısaltıcılar bağlantıyı sabit uzunlukta sayar */
const X_LINK_LENGTH = 23;

export type SocialDraft = {
  platform: SocialPlatform;
  text: string;
  hashtags: string[];
  link: string | null;
  /** Bağlantı metne konamıyorsa (Instagram/TikTok) "biyografideki bağlantı" notu */
  linkNote: string | null;
  charCount: number;
  status: 'draft_only';
};

export function toHashtag(tag: string): string | null {
  const cleaned = tag
    .replace(/^#+/, '')
    .split(/\s+/)
    .map((w) => (w ? w[0].toLocaleUpperCase('tr-TR') + w.slice(1) : ''))
    .join('')
    .replace(/[^\p{L}\p{N}_]/gu, '');
  return cleaned.length >= 2 && cleaned.length <= 40 ? `#${cleaned}` : null;
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, Math.max(0, max - 1));
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

export function buildSocialDraft(
  platform: SocialPlatform,
  post: { title: string; summary: string; url: string; tags: string[] }
): SocialDraft {
  const rules = SOCIAL_LIMITS[platform];
  const hashtags = [...new Set(post.tags.map(toHashtag).filter((h): h is string => Boolean(h)))].slice(0, rules.maxHashtags);
  const tagLine = hashtags.join(' ');
  const link = rules.linkInText ? post.url : null;
  const linkNote = rules.linkInText ? null : 'Haberin tamamı için profildeki bağlantı';
  const linkCost = link ? (platform === 'x' ? X_LINK_LENGTH : link.length) : 0;
  const reserved = linkCost + (tagLine ? tagLine.length + 1 : 0) + (link ? 1 : 0) + (linkNote ? linkNote.length + 2 : 0);
  const bodyBudget = Math.max(rules.maxChars - reserved, 40);
  const body =
    platform === 'x' || platform === 'threads'
      ? truncate(post.title, bodyBudget)
      : truncate(`${post.title}\n\n${post.summary}`, bodyBudget);
  const parts = [body, linkNote ? `\n${linkNote}` : null, link, tagLine || null].filter(Boolean) as string[];
  const text = parts.join('\n');
  const charCount = platform === 'x' && link ? text.length - link.length + X_LINK_LENGTH : text.length;
  return { platform, text, hashtags, link, linkNote, charCount, status: 'draft_only' };
}

export function buildAllSocialDrafts(post: { title: string; summary: string; url: string; tags: string[] }): SocialDraft[] {
  return (Object.keys(SOCIAL_LIMITS) as SocialPlatform[]).map((p) => buildSocialDraft(p, post));
}
