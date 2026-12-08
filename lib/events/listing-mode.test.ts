import { describe, expect, it } from 'vitest';
import { checkOrganizerLink, listingModeFromTags, listingModeTag } from './listing-mode';
import { resolveEventCta } from './cta';
import { filterPublicEventTags } from './public-tags';

describe('checkOrganizerLink', () => {
  it('geçerli https bağlantı kabul edilir, fragment atılır', () => {
    expect(checkOrganizerLink('https://www.biletix.com/etkinlik/ABC#x')).toEqual({ ok: true, url: 'https://www.biletix.com/etkinlik/ABC' });
    expect(checkOrganizerLink('https://kultur.belediye.gov.tr/rezervasyon?id=12')).toMatchObject({ ok: true });
  });
  it.each([
    ['', 'empty'],
    ['javascript:alert(1)', 'not_https'],
    ['http://ornek.com', 'not_https'],
    ['data:text/html,x', 'not_https'],
    ['https://user:pw@ornek.com', 'credentials'],
    ['https://ornek.com:8443/x', 'port'],
    ['https://192.168.1.10/x', 'ip_host'],
    ['https://[::1]/x', 'ip_host'],
    ['https://localhost/x', 'private_host'],
    ['https://intranet/x', 'private_host'],
    ['https://xn--bletfeed-9db.com/odeme', 'idn'],
    ['https://bit.ly/abc', 'shortener'],
    ['https://www.biletfeed.com/odeme', 'own_domain'],
    ['https://odeme.biletfeed.com/x', 'own_domain'],
    ['https://ornek.com/go?url=https://kotu.example', 'redirect_param'],
    ['https://ornek.com/go?next=//kotu.example', 'redirect_param'],
    ['https://ornek.com/go?u=https%3A%2F%2Fkotu.example', 'redirect_param']
  ])('%s → %s', (url, problem) => {
    expect(checkOrganizerLink(url)).toEqual({ ok: false, problem });
  });
});

describe('listeleme modu', () => {
  it('etiket gidiş-dönüş', () => {
    expect(listingModeTag('sell')).toBeNull();
    expect(listingModeFromTags([listingModeTag('external_ticket')!])).toBe('external_ticket');
    expect(listingModeFromTags(['konser'])).toBe('sell');
  });
  it('sistem etiketleri kamuya gösterilmez', () => {
    expect(filterPublicEventTags(['konser', 'erisim-free-entry', 'tm-mekan-1', 'saglayici-biletix', 'ilce-konak', 'acik-veri'])).toEqual(['konser']);
  });
});

describe('organizatör satışsız CTA', () => {
  const base = { slug: 'x', listingType: 'internal' as const, hasSellableTickets: false };
  it('yetkili platform linki → Bilet Al (dış), BiletFeed ödeme almaz', () => {
    const c = resolveEventCta({ ...base, isFree: false, tags: ['erisim-external-ticket'], externalUrl: 'https://www.biletix.com/e/1' });
    expect(c).toMatchObject({ kind: 'buy', external: true, href: 'https://www.biletix.com/e/1' });
    expect(c.notice).toMatch(/ödeme almaz/);
  });
  it('rezervasyon → Rezervasyon Yap', () => {
    expect(resolveEventCta({ ...base, isFree: true, tags: ['erisim-reservation'], externalUrl: 'https://ornek.com/r' }).label).toBe('Rezervasyon Yap');
  });
  it('ücretsiz giriş linksiz → Ücretsiz Etkinlik, tıklanamaz', () => {
    expect(resolveEventCta({ ...base, isFree: true, tags: ['erisim-free-entry'] })).toMatchObject({ kind: 'free', href: null });
  });
  it('sonradan bozulmuş/kötü link kullanılmaz', () => {
    expect(resolveEventCta({ ...base, isFree: false, tags: ['erisim-external-ticket'], externalUrl: 'https://bit.ly/x' })).toMatchObject({ kind: 'info', href: null });
  });
});
