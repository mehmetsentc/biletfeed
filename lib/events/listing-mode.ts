/**
 * Organizatör / editoryal etkinliklerde listeleme modu (GÖREV 06.3).
 *
 * BiletFeed'de satış (sell) mevcut checkout akışıdır. Diğer modlarda BiletFeed
 * bilet satmaz ve ödeme ALMAZ; etkinlik bilgi amaçlı listelenir:
 *   free_entry       Ücretsiz, bilet gerekmiyor (isteğe bağlı bilgi linki)
 *   external_ticket  Satış organizatörün yetkili bilet platformunda (link zorunlu)
 *   reservation      Ücretsiz/ücretli rezervasyon (link zorunlu)
 *   info             Yalnız bilgi (isteğe bağlı organizatör sayfası)
 * Mod Event.tags içinde `erisim-<mod>` olarak saklanır (migration gerektirmez);
 * link Event.externalUrl alanındadır (listingType 'internal' kalır).
 */

export const LISTING_MODES = ['sell', 'free_entry', 'external_ticket', 'reservation', 'info'] as const;
export type ListingMode = (typeof LISTING_MODES)[number];

export const LISTING_MODE_TAG_PREFIX = 'erisim-';

export function listingModeTag(mode: ListingMode): string | null {
  return mode === 'sell' ? null : `${LISTING_MODE_TAG_PREFIX}${mode.replace('_', '-')}`;
}

export function listingModeFromTags(tags: readonly string[] | null | undefined): ListingMode {
  for (const t of tags ?? []) {
    if (!t.startsWith(LISTING_MODE_TAG_PREFIX)) continue;
    const m = t.slice(LISTING_MODE_TAG_PREFIX.length).replace('-', '_');
    if ((LISTING_MODES as readonly string[]).includes(m)) return m as ListingMode;
  }
  return 'sell';
}

export function listingModeRequiresLink(mode: ListingMode): boolean {
  return mode === 'external_ticket' || mode === 'reservation';
}

/** Hedefi gizleyen kısaltıcılar — kullanıcı nereye gittiğini görebilmeli */
const SHORTENERS = new Set([
  'bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'is.gd', 'buff.ly', 'cutt.ly', 'rebrand.ly',
  'shorturl.at', 'rb.gy', 'tiny.cc', 'lnkd.in', 's.id', 'v.gd', 'bl.ink', 'short.io', 'linktr.ee'
]);

/** BiletFeed alan adlarına dış link: ödeme/oturum sayfası taklidini önler */
const OWN_DOMAINS = ['biletfeed.com', 'biletfeed.com.tr', 'biletfeed.app'];

export type OrganizerLinkProblem =
  | 'empty'
  | 'invalid'
  | 'not_https'
  | 'credentials'
  | 'port'
  | 'ip_host'
  | 'private_host'
  | 'idn'
  | 'shortener'
  | 'own_domain'
  | 'redirect_param'
  | 'too_long';

export const ORGANIZER_LINK_MESSAGES: Record<OrganizerLinkProblem, string> = {
  empty: 'Bağlantı gerekli',
  invalid: 'Geçerli bir bağlantı girin',
  not_https: 'Bağlantı https:// ile başlamalı',
  credentials: 'Bağlantı kullanıcı adı/şifre içeremez',
  port: 'Standart dışı port kullanılamaz',
  ip_host: 'IP adresi yerine alan adı kullanın',
  private_host: 'Yerel/özel ağ adresi kullanılamaz',
  idn: 'Uluslararası (punycode) alan adları kabul edilmiyor; resmî alan adını kullanın',
  shortener: 'Kısaltılmış bağlantı kabul edilmiyor; hedef sayfanın tam adresini girin',
  own_domain: 'BiletFeed alan adına dış bağlantı verilemez',
  redirect_param: 'Yönlendirme parametresi içeren bağlantı kabul edilmiyor',
  too_long: 'Bağlantı çok uzun'
};

/**
 * Organizatörün verdiği bilet/rezervasyon/bilgi bağlantısı için genel güvenlik
 * kontrolü (platform listesinden bağımsız). Editoryal onay yine gereklidir.
 */
export function checkOrganizerLink(raw: string | null | undefined):
  | { ok: true; url: string }
  | { ok: false; problem: OrganizerLinkProblem } {
  const v = (raw ?? '').trim();
  if (!v) return { ok: false, problem: 'empty' };
  if (v.length > 2048) return { ok: false, problem: 'too_long' };
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return { ok: false, problem: 'invalid' };
  }
  if (u.protocol !== 'https:') return { ok: false, problem: 'not_https' };
  if (u.username || u.password) return { ok: false, problem: 'credentials' };
  if (u.port && u.port !== '443') return { ok: false, problem: 'port' };
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[')) return { ok: false, problem: 'ip_host' };
  if (!host.includes('.') || /(^|\.)(localhost|local|internal|lan|home|corp|intranet)$/.test(host)) {
    return { ok: false, problem: 'private_host' };
  }
  if (host.split('.').some((l) => l.startsWith('xn--'))) return { ok: false, problem: 'idn' };
  if (SHORTENERS.has(host) || SHORTENERS.has(host.replace(/^www\./, ''))) return { ok: false, problem: 'shortener' };
  if (OWN_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) return { ok: false, problem: 'own_domain' };
  for (const [, value] of u.searchParams) {
    if (/^(https?:)?\/\//i.test(value.trim()) || /^https?%3A/i.test(value.trim())) return { ok: false, problem: 'redirect_param' };
  }
  u.hash = '';
  return { ok: true, url: u.toString() };
}
