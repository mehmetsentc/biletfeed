/**
 * Kaynak URL'den og:image / twitter:image meta etiketini çeker.
 * Başarısız olursa null döner — çağıran taraf fallback uygular.
 */
import { resolveImageUrl } from '@/lib/images/normalize-remote-image';
import { pinnedFetch } from '@/lib/security/pinned-fetch';
import { isPrivateHostname } from '@/lib/security/safe-url';

export async function fetchOgImage(url: string): Promise<string | null> {
  try {
    // GÖREV 07.2: ham fetch yerine IP sabitlemeli, iç ağ/metadata korumalı istemci (SSRF + DNS rebinding).
    const response = await pinnedFetch(url, {
      timeoutMs: 8_000,
      log: { policy: 'og-image' },
      maxBytes: 1_000_000,
      maxRedirects: 3,
      headers: {
        'User-Agent': 'BiletFeed-Bot/1.0 (news aggregator)',
        Accept: 'text/html'
      },
      acceptContentType: (t) => t === 'text/html' || t === 'application/xhtml+xml',
      validateUrl: (u) => {
        if (isPrivateHostname(u.hostname)) throw new Error('İç ağ adresi reddedildi');
      }
    });
    if (response.status < 200 || response.status >= 300) return null;
    // Yalnızca <head> kısmı gerekli
    const full = response.body.toString('utf8');
    const headEnd = full.indexOf('</head>');
    const html = headEnd >= 0 ? full.slice(0, headEnd) : full.slice(0, 50_000);

    // og:image
    const ogMatch =
      /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i.exec(html) ??
      /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i.exec(html);
    if (ogMatch?.[1]) return resolveImageUrl(ogMatch[1], url);

    // twitter:image
    const twMatch =
      /<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i.exec(html) ??
      /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:image["']/i.exec(html);
    if (twMatch?.[1]) return resolveImageUrl(twMatch[1], url);

    return null;
  } catch {
    return null;
  }
}
