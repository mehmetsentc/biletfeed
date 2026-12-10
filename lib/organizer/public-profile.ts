/**
 * Herkese açık organizatör profili — gösterilebilir sosyal bağlantılar.
 *
 * Organizatör ayarlarında yalnız instagram ve website girilir; burada izinli
 * anahtarlar dışındaki her şey ve https olmayan / geçersiz URL'ler atılır.
 * Özel işletme bilgileri (vergi, IBAN, iletişim) bu modelde hiç yoktur.
 */
export type PublicSocialLink = {
  kind: 'website' | 'instagram' | 'x' | 'facebook' | 'youtube' | 'tiktok';
  label: string;
  href: string;
};

const HANDLE_RE = /^@?([A-Za-z0-9._]{1,30})$/;

const PROFILE_BASE: Partial<Record<PublicSocialLink['kind'], string>> = {
  instagram: 'https://www.instagram.com/',
  x: 'https://x.com/',
  tiktok: 'https://www.tiktok.com/@'
};

const LABELS: Record<PublicSocialLink['kind'], string> = {
  website: 'Web sitesi',
  instagram: 'Instagram',
  x: 'X',
  facebook: 'Facebook',
  youtube: 'YouTube',
  tiktok: 'TikTok'
};

const ORDER: PublicSocialLink['kind'][] = ['website', 'instagram', 'x', 'facebook', 'youtube', 'tiktok'];

function safeHttpsUrl(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (!url.hostname.includes('.')) return null;
    url.protocol = 'https:';
    return url.toString();
  } catch {
    return null;
  }
}

export function toPublicSocialLinks(raw: unknown): PublicSocialLink[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  const rec = raw as Record<string, unknown>;
  const out: PublicSocialLink[] = [];
  for (const kind of ORDER) {
    const key = kind === 'x' ? (typeof rec.x === 'string' ? 'x' : 'twitter') : kind;
    const value = rec[key];
    if (typeof value !== 'string' || !value.trim()) continue;
    let href: string | null = null;
    const base = PROFILE_BASE[kind];
    const handle = HANDLE_RE.exec(value.trim());
    if (base && handle) href = `${base}${handle[1]}`;
    else href = safeHttpsUrl(value);
    if (href) out.push({ kind, label: LABELS[kind], href });
  }
  return out;
}
