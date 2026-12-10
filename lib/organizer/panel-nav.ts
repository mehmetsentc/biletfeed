import { toOrganizatorPanelRoute, toPanelPublicPath } from '@/lib/auth/panel-paths';

/**
 * Organizatör paneli gezinme yardımcıları (saf; client + server).
 *
 * Panel alt alanında (panel.biletfeed.com) temiz yol (/etkinlikler), ana sitede
 * ve yerelde /organizator-panel/etkinlikler kullanılır. Panel host'ta
 * /organizator-panel/* bağlantısı middleware'de 308 ile temiz yola
 * yönlendirildiğinden, bağlantıyı baştan doğru biçimde üretmek her tıklamada
 * bir yönlendirme turunu önler.
 */
export function panelNavHref(route: string, onPanelHost: boolean): string {
  return onPanelHost ? toPanelPublicPath(route) : toOrganizatorPanelRoute(route);
}

/** Etkin menü öğesi — iki yol biçiminde de aynı sonucu verir. */
export function isPanelNavActive(pathname: string | null | undefined, route: string): boolean {
  if (!pathname) return false;
  const current = toPanelPublicPath(pathname).replace(/\/+$/, '') || '/';
  const target = toPanelPublicPath(route).replace(/\/+$/, '') || '/';
  if (current === target) return true;
  // Genel bakış yalnız kendisinde etkin; diğerleri alt sayfalarda da etkin.
  if (target === '/baslangic') return false;
  // /etkinlik/[id] sayfaları "Etkinlikler" menüsüne aittir.
  if (target === '/etkinlikler' && current.startsWith('/etkinlik/')) return true;
  return current.startsWith(`${target}/`);
}
