import { fetchPublicText } from '@/lib/security/safe-url';

/**
 * Harici HTML sayfası (scraper). GÖREV 07.3: SSRF korumalı, IP sabitlemeli yol
 * (`fetchPublicText` → `pinnedFetch`): yalnızca https/443, iç ağ/ayrılmış IP reddi,
 * her yönlendirmede yeniden doğrulama, boyut ve süre sınırı. Tarayıcı taklidi yapılmaz.
 */
export async function fetchHtml(
  url: string,
  timeoutMs = 20000
): Promise<string> {
  return fetchPublicText(url, {
    timeoutMs,
    maxBytes: 5_000_000,
    log: { policy: 'scraper-html' },
    userAgent: 'Mozilla/5.0 (compatible; BiletFeedBot/1.0; +https://biletfeed.com)',
    accept: /^(text\/html|application\/xhtml\+xml)/i,
    acceptHeader: 'text/html,application/xhtml+xml;q=0.9'
  });
}
