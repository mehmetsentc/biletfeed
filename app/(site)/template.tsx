'use client';

import { useEffect, useState, type ReactNode } from 'react';

/**
 * Sayfa geçiş animasyonu yalnız istemci tarafı gezinmede çalışır.
 *
 * İlk (sunucu) HTML'inde içerik opacity 0'dan başlarsa tarayıcı ilk boyamada
 * hiçbir içeriği LCP adayı saymaz; ana sayfa hero başlığı ~300 ms geç ölçülür
 * ve Lighthouse simülasyonunda bu, tüm JS zincirinin arkasına düşer.
 * Sunucu ve hidrasyon render'ı sınıfsızdır (eşleşir); hidrasyondan sonraki her
 * template mount'u (yani gezinme) animasyonlu açılır.
 */
let hydrated = false;

export default function SiteTemplate({ children }: { children: ReactNode }) {
  const [animate] = useState(() => hydrated);

  useEffect(() => {
    hydrated = true;
  }, []);

  return <div className={animate ? 'animate-in fade-in duration-300' : undefined}>{children}</div>;
}
