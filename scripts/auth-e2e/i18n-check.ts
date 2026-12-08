/**
 * GÖREV 08.2 §9 — font / i18n / tema kontrolü (TR/EN/DE/RU), yerel production build.
 * Kullanım: npx tsx scripts/auth-e2e/i18n-check.ts <base> <label> <out.json>
 *
 * Her dil için: html lang, doğru sözlük, yanlış sözlük chunk'ı indirilmedi mi, Türkçe ve
 * Kiril karakterleri gerçekte hangi fontla çizildi (CDP CSS.getPlatformFontsForNode),
 * CLS, ilk boyamada tema sınıfı (DOMContentLoaded anında), hydration hataları, dil
 * kalıcılığı (çerez → istemci tarafı gezinme sonrası), dil değişimi (çerez değişip yenileme).
 */
import { createRequire } from 'module';
import { writeFileSync } from 'fs';
const req = createRequire(process.env.PLAYWRIGHT_REQUIRE_FROM || '/opt/node-tools/');
const { chromium } = req('playwright') as typeof import('playwright');

const [BASE, LABEL, OUT] = process.argv.slice(2);
const LOCALES = ['tr', 'en', 'de', 'ru'] as const;
type Loc = (typeof LOCALES)[number];
const ACCEPT: Record<Loc, string> = { tr: 'tr-TR,tr;q=0.9', en: 'en-US,en;q=0.9', de: 'de-DE,de;q=0.9', ru: 'ru-RU,ru;q=0.9' };
// sözlük parmak izi: common.error + common.retry birlikte
const DICT: Record<Loc, [string, string]> = {
  tr: ['Bir hata oluştu', 'Tekrar Dene'],
  en: ['Something went wrong', 'Try Again'],
  de: ['Etwas ist schiefgelaufen', 'Erneut versuchen'],
  ru: ['Произошла ошибка', 'Повторить']
};
const esc = (s: string) => s.replace(/[^\x00-\x7f]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
const hasDict = (body: string, l: Loc) => DICT[l].every((m) => body.includes(m) || body.includes(esc(m)));
const SAMPLE = 'ğüşıöçĞÜŞİÖÇ Привет Ärger ß';

async function main() {
  const browser = await chromium.launch();
  const out: Record<string, unknown> = {};
  for (const loc of LOCALES) {
    for (const theme of ['light', 'dark'] as const) {
      const ctx = await browser.newContext({ locale: loc, extraHTTPHeaders: { 'Accept-Language': ACCEPT[loc] }, viewport: { width: 412, height: 915 } });
      await ctx.addCookies([
        { name: 'bf_cookie_consent', value: 'necessary', url: BASE },
        { name: 'bf_city', value: 'istanbul', url: BASE },
        { name: 'bf_theme', value: theme, url: BASE }
      ]);
      const page = await ctx.newPage();
      const errors: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      page.on('pageerror', (e) => errors.push(e.message));
      const dictChunks: Record<Loc, number> = { tr: 0, en: 0, de: 0, ru: 0 };
      page.on('response', async (r) => {
        if (!/\.js(\?|$)/.test(r.url())) return;
        try { const b = await r.text(); for (const l of LOCALES) if (hasDict(b, l)) dictChunks[l] += 1; } catch { /* ignore */ }
      });
      await page.addInitScript(() => {
        (window as any).__cls = 0;
        new PerformanceObserver((l) => { for (const e of l.getEntries() as any) if (!e.hadRecentInput) (window as any).__cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
        document.addEventListener('DOMContentLoaded', () => { (window as any).__themeAtDcl = document.documentElement.classList.contains('dark') ? 'dark' : 'light'; });
      });
      await page.goto(`${BASE}/feed/perf-olcum-haberi`, { waitUntil: 'load', timeout: 90000 });
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);
      await page.waitForTimeout(1500);
      const htmlLang = await page.evaluate(() => document.documentElement.lang);
      const text = await page.evaluate(() => document.body.innerText);
      // Örnek metni sayfadaki gerçek metin stiliyle çiz ve kullanılan fontu sor
      await page.evaluate((sample) => {
        const p = document.createElement('p');
        p.id = '__font_probe';
        p.textContent = sample;
        const h = document.querySelector('main p, article p, p');
        if (h) p.className = h.className;
        document.body.appendChild(p);
      }, SAMPLE);
      const cdp = await ctx.newCDPSession(page);
      await cdp.send('DOM.enable');
      await cdp.send('CSS.enable');
      const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#__font_probe' });
      const fonts = ((await cdp.send('CSS.getPlatformFontsForNode', { nodeId })) as any).fonts.map((f: any) => `${f.familyName}${f.isCustomFont ? '' : '(sistem)'}:${f.glyphCount}`);
      const cls = await page.evaluate(() => (window as any).__cls as number);
      const themeAtDcl = await page.evaluate(() => (window as any).__themeAtDcl);
      // Kalıcılık: istemci tarafı gezinme (ilk iç bağlantı) sonrası dil aynı mı
      await page.evaluate(() => { const a = [...document.querySelectorAll('a[href^="/"]')].find((x) => (x as HTMLAnchorElement).getAttribute('href') !== location.pathname) as HTMLAnchorElement | undefined; a?.click(); });
      await page.waitForTimeout(2500);
      const langAfterNav = await page.evaluate(() => document.documentElement.lang);
      const afterNavText = await page.evaluate(() => document.body.innerText);
      const hydration = errors.filter((e) => /hydrat|did not match|Minified React error #(418|423|425)/i.test(e));
      out[`${loc}:${theme}`] = {
        htmlLang, langAfterNav,
        dictInPage: LOCALES.filter((l) => DICT[l].some((m) => text.includes(m))),
        dictChunksDownloaded: dictChunks,
        fonts, cls: Math.round(cls * 1000) / 1000, themeAtDcl, themeExpected: theme,
        hydrationErrors: hydration.length, sampleErrors: hydration.slice(0, 2),
        afterNavHasTurkishOnlyText: loc !== 'tr' && /Giriş Yap|Etkinlikler/.test(afterNavText)
      };
      console.log(LABEL, loc, theme, JSON.stringify(out[`${loc}:${theme}`]));
      await ctx.close();
    }
  }
  // Dil değişimi: dil cihaz dilinden (Accept-Language) gelir, uygulamada seçici yok
  // (lib/i18n/server.ts). Aynı bağlamda cihaz dili tr → ru değişir, yenileme ve gezinme.
  const ctx = await browser.newContext({ locale: 'tr', extraHTTPHeaders: { 'Accept-Language': ACCEPT.tr } });
  await ctx.addCookies([{ name: 'bf_cookie_consent', value: 'necessary', url: BASE }, { name: 'bf_city', value: 'istanbul', url: BASE }]);
  const page = await ctx.newPage();
  const errs: string[] = [];
  page.on('pageerror', (e) => errs.push(e.message));
  const settle = async () => { await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined); };
  await page.goto(`${BASE}/`, { waitUntil: 'load', timeout: 90000 });
  await settle();
  const before = await page.evaluate(() => document.documentElement.lang);
  // Chromium bağlamın locale'ini Accept-Language'e uygular; cihaz dili değişimi =
  // aynı çerezlerle (storageState) ru dilli yeni bağlam.
  const state = await ctx.storageState();
  const ctxRu = await browser.newContext({ locale: 'ru', extraHTTPHeaders: { 'Accept-Language': ACCEPT.ru }, storageState: state });
  const pageRu = await ctxRu.newPage();
  pageRu.on('pageerror', (e) => errs.push(e.message));
  await pageRu.goto(`${BASE}/`, { waitUntil: 'load', timeout: 90000 });
  await pageRu.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);
  const after = await pageRu.evaluate(() => document.documentElement.lang);
  const afterText = await pageRu.evaluate(() => document.body.innerText);
  await pageRu.goto(`${BASE}/feed`, { waitUntil: 'load', timeout: 90000 });
  const persisted = await pageRu.evaluate(() => document.documentElement.lang);
  const cookieAfter = (await ctxRu.cookies()).find((c) => c.name === 'bf-locale')?.value;
  await ctxRu.close();
  out.switch = { method: 'cihaz dili tr→ru (aynı çerezler)', before, after, persisted, cookieAfter, cyrillicVisible: /[а-яА-Я]/.test(afterText), pageErrors: errs.length };
  console.log(LABEL, 'switch', JSON.stringify(out.switch));
  await browser.close();
  writeFileSync(OUT, JSON.stringify({ label: LABEL, base: BASE, out }, null, 2));
}
main().catch((e) => { console.error(e); process.exit(1); });
