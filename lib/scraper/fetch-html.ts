import { discoveryFetch } from '@/lib/discovery/http';

/**
 * Kaynak HTML'i — yalnızca sunucu (node:async_hooks kullanan keşif HTTP
 * katmanına bağlıdır). İstemcide de kullanılan saf yardımcılar
 * (resolveCitySlug vb.) `normalize.ts`'de kalır; bu dosya oraya taşınmamalı.
 */
export async function fetchHtml(
  url: string,
  timeoutMs = 20000
): Promise<string> {
  // GÖREV 06.2: güvenli katman — kaynak bağlamında izinli alan adı, bütçe,
  // yeniden deneme ve hata sınıflandırması uygulanır.
  const res = await discoveryFetch(url, {
    timeoutMs,
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      Accept:
        'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
      'Accept-Language': 'tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7',
      'Cache-Control': 'no-cache',
      Referer: new URL(url).origin + '/'
    }
  });
  return await res.text();
}
