/**
 * GÖREV 08.2 §8 — initial / deferred / total JS + auth zamanlaması + LCP/TBT/etkileşim.
 * Yerel production build'ler (emulator env), mobil profil: 4x CPU yavaşlatma + "Fast 3G"-benzeri ağ.
 * Kullanım: npx tsx scripts/auth-e2e/perf-js.ts <base> <label> <dbUrl> <out.json> [runs]
 */
import { createRequire } from 'module';
import { writeFileSync } from 'fs';
import { PrismaClient } from '@prisma/client';
const req = createRequire('/opt/node-tools/');
const { chromium } = req('playwright') as typeof import('playwright');

const [BASE, LABEL, DB, OUT, RUNS_S] = process.argv.slice(2);
const RUNS = Number(RUNS_S ?? 3);
const PASSWORD = 'E2e-Sifre-12345';
const MARKER = 'identitytoolkit.googleapis.com';

type Metrics = {
  initialJsKB: number; deferredJsKB: number; totalJsKB: number; jsRequests: number;
  sdkLoaded: boolean; sdkLoadMs: number | null; authReadyMs: number | null;
  lcpMs: number | null; tbtMs: number; longTaskMs: number; interactionMs: number | null; fcpMs: number | null;
};

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };

async function main() {
  const prisma = new PrismaClient({ datasources: { db: { url: DB } } });
  const latest = async (prefix: string) =>
    (await prisma.user.findFirst({ where: { email: { startsWith: `${prefix}-`, endsWith: '@example.test' } }, orderBy: { createdAt: 'desc' } }))!.email;
  const users = { u1: await latest('u1'), admin: await latest('admin'), org: await latest('org') };
  const ev = await prisma.event.findFirst({ where: { slug: { startsWith: 'e2e-bilet-' } }, orderBy: { createdAt: 'desc' } });
  await prisma.$disconnect();
  const pages = { home: '/', feed: '/feed', news: '/feed/perf-olcum-haberi', event: `/etkinlik/${ev!.slug}`, login: '/giris' };

  const browser = await chromium.launch();
  // Firebase chunk'larını içerikten tanımak için gövdeleri bir kez sınıflandır
  const firebaseUrls = new Set<string>();
  const scenarios: Array<{ state: string; user: keyof typeof users | null; name: string; path: string }> = [];
  for (const [name, path] of Object.entries(pages)) scenarios.push({ state: 'anon', user: null, name, path });
  for (const [name, path] of Object.entries(pages)) if (name !== 'login') scenarios.push({ state: 'user', user: 'u1', name, path });
  scenarios.push({ state: 'admin', user: 'admin', name: 'admin', path: '/admin' });
  scenarios.push({ state: 'organizer', user: 'org', name: 'organizer', path: '/organizator-panel' });

  const results: Record<string, Record<string, number | string | boolean | null>> = {};
  for (const sc of scenarios) {
    const runs: Metrics[] = [];
    for (let r = 0; r < RUNS; r++) {
      const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, locale: 'tr-TR', isMobile: true, hasTouch: true });
      await ctx.addCookies([
        { name: 'bf_cookie_consent', value: 'necessary', url: BASE },
        { name: 'bf_city', value: 'istanbul', url: BASE }
      ]);
      const page = await ctx.newPage();
      if (sc.user) {
        const p = sc.user === 'org' ? '/organizator-panel' : '/giris';
        await page.goto(`${BASE}${p}`, { waitUntil: 'domcontentloaded' });
        const e = p === '/organizator-panel' ? '#panel-email' : '#email';
        const pw = p === '/organizator-panel' ? '#panel-password' : '#password';
        await page.waitForSelector(e, { timeout: 30000 });
        await page.fill(e, users[sc.user]);
        await page.fill(pw, PASSWORD);
        await page.click('button[type="submit"]');
        for (let i = 0; i < 80; i++) {
          const ok = await page.evaluate(async () => (await fetch('/api/auth/me')).status === 200).catch(() => false);
          if (ok) break;
          await page.waitForTimeout(250);
        }
        await page.waitForTimeout(1000);
      }
      const cdp = await ctx.newCDPSession(page);
      await cdp.send('Network.enable');
      await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      // JS yanıtlarını kaydet (boyut = sıkıştırılmış aktarım)
      const js: Array<{ url: string; bytes: number; end: number }> = [];
      const reqStart = new Map<string, number>();
      const t0 = Date.now();
      cdp.on('Network.responseReceived', (e: any) => { if (e.type === 'Script') reqStart.set(e.requestId, Date.now()); });
      cdp.on('Network.loadingFinished', async (e: any) => {
        if (!reqStart.has(e.requestId)) return;
        js.push({ url: e.requestId, bytes: e.encodedDataLength, end: Date.now() - t0 });
      });
      const sdkReqIds = new Set<string>();
      page.on('response', async (resp) => {
        const u = resp.url();
        if (!/\/_next\/static\/chunks\/.*\.js$/.test(u)) return;
        if (firebaseUrls.has(u)) { sdkReqIds.add(u); return; }
        try { if ((await resp.text()).includes(MARKER)) { firebaseUrls.add(u); sdkReqIds.add(u); } } catch { /* ignore */ }
      });
      await page.addInitScript(() => {
        (window as any).__perf = { lcp: null, lt: [] as Array<[number, number]>, inp: null as number | null };
        new PerformanceObserver((l) => { for (const e of l.getEntries()) (window as any).__perf.lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
        new PerformanceObserver((l) => { for (const e of l.getEntries()) (window as any).__perf.lt.push([e.startTime, e.duration]); }).observe({ type: 'longtask', buffered: true });
        new PerformanceObserver((l) => { for (const e of l.getEntries() as any) { const p = (window as any).__perf; p.inp = Math.max(p.inp ?? 0, e.duration); } }).observe({ type: 'event', buffered: true, durationThreshold: 16 } as any);
      });
      const nav0 = Date.now();
      await page.goto(`${BASE}${sc.path}`, { waitUntil: 'load', timeout: 120000 });
      const loadAt = Date.now() - t0;
      await page.waitForLoadState('networkidle', { timeout: 60000 }).catch(() => undefined);
      await page.waitForTimeout(3000);
      // etkileşim: başlıktaki ilk görünür buton (menü / arama)
      const btn = page.locator('header button:visible').first();
      if (await btn.count()) { await btn.click({ timeout: 5000 }).catch(() => undefined); await page.waitForTimeout(800); }
      const perf = await page.evaluate(() => {
        const p = (window as any).__perf;
        const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null;
        const me = performance.getEntriesByType('resource').filter((e) => e.name.includes('/api/auth/me') || e.name.includes('/api/auth/panel-me')).map((e) => (e as PerformanceResourceTiming).responseEnd);
        const lts = p.lt as Array<[number, number]>;
        const tbt = lts.filter(([s]) => fcp == null || s >= fcp).reduce((a, [, d]) => a + Math.max(0, d - 50), 0);
        return { lcp: p.lcp, fcp, tbt, longTask: lts.reduce((a, [, d]) => a + d, 0), inp: p.inp, meEnd: me.length ? Math.min(...me) : null };
      });
      const sdkEntries = await page.evaluate((urls) => performance.getEntriesByType('resource').filter((e) => urls.includes(e.name)).map((e) => (e as PerformanceResourceTiming).responseEnd), [...sdkReqIds]);
      const navOffset = nav0 - t0;
      const initial = js.filter((j) => j.end <= loadAt).reduce((a, j) => a + j.bytes, 0);
      const total = js.reduce((a, j) => a + j.bytes, 0);
      runs.push({
        initialJsKB: initial / 1024, deferredJsKB: (total - initial) / 1024, totalJsKB: total / 1024, jsRequests: js.length,
        sdkLoaded: sdkEntries.length > 0, sdkLoadMs: sdkEntries.length ? Math.max(...sdkEntries) : null,
        authReadyMs: perf.meEnd, lcpMs: perf.lcp, tbtMs: perf.tbt, longTaskMs: perf.longTask, interactionMs: perf.inp, fcpMs: perf.fcp
      });
      void navOffset;
      await ctx.close();
    }
    const key = `${sc.state}:${sc.name}`;
    const agg: Record<string, number | string | boolean | null> = { path: sc.path };
    for (const k of Object.keys(runs[0]) as Array<keyof Metrics>) {
      const vals = runs.map((r) => r[k]);
      if (typeof vals[0] === 'boolean') agg[k] = vals.every(Boolean) ? true : vals.some(Boolean) ? 'kısmi' : false;
      else { const nums = vals.filter((v): v is number => typeof v === 'number'); agg[k] = nums.length ? Math.round(median(nums) * 10) / 10 : null; }
    }
    results[key] = agg;
    console.log(LABEL, key, JSON.stringify(agg));
  }
  await browser.close();
  writeFileSync(OUT, JSON.stringify({ label: LABEL, base: BASE, runs: RUNS, profile: 'mobil 412x915, 4x CPU, 150ms/1.6Mbps, önbellek kapalı', results }, null, 2));
}
main().catch((e) => { console.error(e); process.exit(1); });
