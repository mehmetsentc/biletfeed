'use client';

import { useState } from 'react';
import { Play } from 'lucide-react';
import { SAFE_IFRAME_ALLOW, SAFE_IFRAME_SANDBOX, type EmbedProvider } from '@/lib/feed/embed-constants';

const PROVIDER_LABEL: Record<EmbedProvider, string> = {
  youtube: 'YouTube',
  vimeo: 'Vimeo',
  spotify: 'Spotify'
};

/**
 * GÖREV 08 — Tıkla-yükle oynatıcı: sayfa açılışında üçüncü taraf oynatıcı (JS, çerez,
 * ağ istekleri) yüklenmez; kullanıcı oynat'a bastığında aynı güvenli iframe (sandbox +
 * izin listesi) oluşturulur ve otomatik başlar. Önizleme görseli de üçüncü taraftan
 * çekilmez (gizlilik + LCP).
 */
export function ClickToLoadEmbed({
  provider,
  embedUrl,
  watchUrl,
  title
}: {
  provider: EmbedProvider;
  embedUrl: string;
  watchUrl: string;
  title: string;
}) {
  const [active, setActive] = useState(false);
  const label = PROVIDER_LABEL[provider];

  if (active) {
    const src = embedUrl + (embedUrl.includes('?') ? '&' : '?') + 'autoplay=1';
    return (
      <iframe
        src={src}
        title={title}
        className="size-full border-0"
        referrerPolicy="strict-origin-when-cross-origin"
        sandbox={SAFE_IFRAME_SANDBOX}
        // Kullanıcı oynat'a bastı: yalnızca bu durumda autoplay izni eklenir
        allow={`${SAFE_IFRAME_ALLOW}; autoplay`}
        allowFullScreen
      />
    );
  }

  return (
    <div className="flex size-full flex-col items-center justify-center gap-3 bg-neutral-950 p-4 text-center text-white">
      <button
        type="button"
        onClick={() => setActive(true)}
        className="flex size-16 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-neutral-950"
        aria-label={`${title} — ${label} oynatıcısını yükle ve oynat`}
      >
        <Play className="size-7 translate-x-0.5" aria-hidden />
      </button>
      <p className="max-w-sm text-sm font-medium">{title}</p>
      <p className="text-xs text-white/70">
        Oynat’a bastığınızda {label} içeriği yüklenir.{' '}
        <a href={watchUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
          {label}’da aç
        </a>
      </p>
    </div>
  );
}
