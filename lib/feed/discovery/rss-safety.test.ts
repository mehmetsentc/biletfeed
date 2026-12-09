import { describe, expect, it } from 'vitest';
import { assertSafeFeedXml, parseRssForTest } from '@/lib/feed/discovery/rss';
import { safeExternalLink } from '@/lib/security/safe-url';
import { resolveCronAiPolicy } from '@/lib/services/feed-daily-automation';

describe('RSS güvenliği (GÖREV 07.1)', () => {
  it('DOCTYPE / ENTITY içeren belgeyi reddeder (XXE, billion laughs)', () => {
    const evil = '<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol">]><rss><channel></channel></rss>';
    expect(() => assertSafeFeedXml(evil)).toThrow(/DOCTYPE/);
    expect(() => assertSafeFeedXml('<html><body>x</body></html>')).toThrow(/Geçersiz/);
    expect(() => assertSafeFeedXml('<rss version="2.0"><channel></channel></rss>')).not.toThrow();
  });

  it('yalnızca http(s) öğe bağlantıları kabul edilir', () => {
    const xml = `<rss><channel>
      <item><title>İyi</title><link>https://example.com/a?x=1&amp;y=2</link></item>
      <item><title>Kötü</title><link>javascript:alert(1)</link></item>
      <item><title>Veri</title><link>data:text/html,hi</link></item>
      <item><title>İç ağ</title><link>http://169.254.169.254/latest</link></item>
    </channel></rss>`;
    const items = parseRssForTest(xml);
    expect(items.map((i) => i.title)).toEqual(['İyi']);
    expect(items[0].link).toBe('https://example.com/a?x=1&y=2');
  });

  it('başlıktaki HTML/script metne dönüşür', () => {
    const xml = `<rss><channel><item><title><![CDATA[<script>alert(1)</script>Konser]]></title><link>https://e.com/x</link></item></channel></rss>`;
    const [item] = parseRssForTest(xml);
    expect(item.title).not.toContain('<script');
  });

  it('safeExternalLink kimlik bilgili, iç ağ ve tehlikeli protokolleri reddeder', () => {
    expect(safeExternalLink('https://user:pass@example.com/')).toBeNull();
    expect(safeExternalLink('http://localhost/x')).toBeNull();
    expect(safeExternalLink('ftp://example.com/x')).toBeNull();
    expect(safeExternalLink('https://example.com/x')).toBe('https://example.com/x');
  });
});

describe('cron AI politikası (GÖREV 07.1)', () => {
  it('zamanlanmış çalıştırmada AI varsayılan kapalı; yalnızca tam "on" açar', () => {
    expect(resolveCronAiPolicy(false, {}).enabled).toBe(false);
    for (const v of ['off', '', 'true', '1', 'yes', 'onn']) {
      expect(resolveCronAiPolicy(false, { FEED_DAILY_AI_DRAFTS: v }).enabled, v).toBe(false);
    }
    expect(resolveCronAiPolicy(false, { FEED_DAILY_AI_DRAFTS: ' ON ' }).enabled).toBe(true);
    expect(resolveCronAiPolicy(true, {}).enabled).toBe(true);
  });
});
