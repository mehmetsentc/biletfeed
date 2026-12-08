/**
 * Güvenli video/ses gömme (GÖREV 07).
 *
 * Yalnızca platformların RESMİ gömme oynatıcıları kullanılır — video indirilmez,
 * yeniden yüklenmez. İzin listesi dışındaki adresler iframe olarak gösterilmez
 * (bağlantıya düşer). YouTube gizlilik modlu (youtube-nocookie) oynatıcıya çevrilir.
 * Doğrudan video dosyası (<video src>) yalnızca kendi depolamamızdan oynatılır.
 */
import { isAlreadyNormalized } from '@/lib/images/normalize-remote-image';

export type EmbedProvider = 'youtube' | 'vimeo' | 'spotify';

export type SafeEmbed = {
  provider: EmbedProvider;
  id: string;
  embedUrl: string;
  watchUrl: string;
  thumbnailUrl: string | null;
};

const YT_ID = /^[A-Za-z0-9_-]{11}$/;

export function toSafeEmbed(raw: string | null | undefined): SafeEmbed | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  const host = url.hostname.toLowerCase().replace(/^(www\.|m\.|music\.)/, '');

  if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'youtu.be') {
    let id: string | null = null;
    if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0];
    else if (url.pathname === '/watch') id = url.searchParams.get('v');
    else {
      const m = url.pathname.match(/^\/(?:embed|shorts|live)\/([^/?#]+)/);
      id = m?.[1] ?? null;
    }
    if (!id || !YT_ID.test(id)) return null;
    return {
      provider: 'youtube',
      id,
      embedUrl: `https://www.youtube-nocookie.com/embed/${id}`,
      watchUrl: `https://www.youtube.com/watch?v=${id}`,
      thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`
    };
  }

  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const m = url.pathname.match(/(?:^|\/)(\d{6,12})(?:\/|$)/);
    if (!m) return null;
    return {
      provider: 'vimeo',
      id: m[1],
      embedUrl: `https://player.vimeo.com/video/${m[1]}?dnt=1`,
      watchUrl: `https://vimeo.com/${m[1]}`,
      thumbnailUrl: null
    };
  }

  if (host === 'open.spotify.com') {
    const m = url.pathname.match(/^\/(?:embed\/)?(track|album|playlist|episode|show|artist)\/([A-Za-z0-9]{22})/);
    if (!m) return null;
    return {
      provider: 'spotify',
      id: `${m[1]}/${m[2]}`,
      embedUrl: `https://open.spotify.com/embed/${m[1]}/${m[2]}`,
      watchUrl: `https://open.spotify.com/${m[1]}/${m[2]}`,
      thumbnailUrl: null
    };
  }

  return null;
}

/** <video> etiketiyle oynatılabilir mi? Yalnızca kendi depolamamız (indirme/yeniden yükleme yok). */
export function isOwnHostedVideo(url: string | null | undefined): boolean {
  if (!url) return false;
  return url.startsWith('/') || isAlreadyNormalized(url);
}

/** Admin medya kaydında embed/video adresi kabul edilebilir mi? */
export function validateFeedMediaUrl(type: string, url: string): string | null {
  if (type === 'embed' || type === 'reel') {
    return toSafeEmbed(url) ? null : 'Yalnızca YouTube, Vimeo veya Spotify bağlantısı gömülebilir';
  }
  if (type === 'video') {
    return isOwnHostedVideo(url) || toSafeEmbed(url)
      ? null
      : 'Video yalnızca kendi depolamamızdan veya izinli platform bağlantısıyla eklenebilir';
  }
  return null;
}

/** iframe güvenlik öznitelikleri (sandbox: üst sayfaya erişim yok, açılır pencere yalnızca kullanıcı eylemiyle). */
export const SAFE_IFRAME_SANDBOX = 'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox';
export const SAFE_IFRAME_ALLOW = 'encrypted-media; picture-in-picture; fullscreen';
