import { revalidatePath } from 'next/cache';

/**
 * GÖREV 07.3 — Haber görünürlüğü değiştiğinde herkese açık önbellekleri tazeler.
 * Site sayfaları çerez okuduğu için dinamiktir; kalıcı önbellek sitemap (1 sa) ve
 * istemci yönlendirici önbelleğidir. Admin feed değişikliğinden sonra çağrılır.
 * İstek bağlamı dışında (test/betik) sessizce atlanır.
 */
export function revalidatePublicFeedSurfaces(slugs: readonly string[] = []): void {
  try {
    revalidatePath('/sitemap.xml');
    revalidatePath('/feed');
    revalidatePath('/');
    revalidatePath('/feed/[slug]', 'page');
    // Haber listeleyen diğer herkese açık sayfalar (sanatçı sayfası 60 sn ISR)
    revalidatePath('/sanatci/[slug]', 'page');
    for (const slug of slugs) revalidatePath(`/feed/${slug}`);
  } catch {
    /* istek bağlamı yok */
  }
}
