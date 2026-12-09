/**
 * İstemci bileşenlerinin de güvenle içe aktarabileceği embed sabitleri.
 * `lib/feed/embed.ts` sunucu tarafı görsel normalizasyonunu (sharp, firebase-admin)
 * içe aktardığı için istemci paketine girmemelidir.
 */
export type EmbedProvider = 'youtube' | 'vimeo' | 'spotify';

/** iframe güvenlik öznitelikleri (sandbox: üst sayfaya erişim yok, açılır pencere yalnızca kullanıcı eylemiyle). */
export const SAFE_IFRAME_SANDBOX =
  'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox';
export const SAFE_IFRAME_ALLOW = 'encrypted-media; picture-in-picture; fullscreen';
