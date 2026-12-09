const { chromium } = require('playwright');
const fs = require('fs');
const S = process.argv[2]; const BASE = 'http://localhost:3313';
const seed = JSON.parse(fs.readFileSync(`${S}/qr/seed.json`));
const results = [];
async function open(ticket, gate) {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',`--use-file-for-fake-video-capture=${S}/qr/y4m/${ticket}.y4m`] });
  const ctx = await browser.newContext({ permissions: ['camera'], viewport: { width: 420, height: 860 } });
  const page = await ctx.newPage();
  const responses = [];
  page.on('response', async (r) => { if (r.url().includes('/api/tickets/validate')) { try { responses.push({ status: r.status(), body: await r.json() }); } catch { responses.push({ status: r.status() }); } } });
  const consoleErr = []; page.on('console', (m) => { if (m.type() === 'error') consoleErr.push(m.text().slice(0, 200)); });
  await page.goto(`${BASE}/giris-terminal`);
  await page.locator('input').first().fill(gate);
  await Promise.all([page.waitForURL(/tarayici/, { timeout: 20000 }), page.locator('form button[type=submit]').first().click()]);
  return { browser, ctx, page, responses, consoleErr };
}
async function startCam(page) {
  const btn = page.getByRole('button', { name: /Kamera/ });
  if (await btn.count()) await btn.first().click();
}
async function waitResp(o, n = 1, ms = 20000) { const t = Date.now(); while (o.responses.length < n && Date.now() - t < ms) await o.page.waitForTimeout(200); return o.responses.slice(0, n); }
async function uiText(page) { return (await page.locator('main, body').first().innerText()).replace(/\s+/g, ' ').slice(0, 400); }
async function single(name, ticket, gate) {
  const o = await open(ticket, gate); await startCam(o.page);
  const r = await waitResp(o); await o.page.waitForTimeout(500);
  const shot = `${S}/qr/${name}.png`; await o.page.screenshot({ path: shot });
  results.push({ name, ticket, gate: gate === seed.gateA ? 'A' : 'B', firstResponse: r[0] ?? null, ui: await uiText(o.page), consoleErrors: o.consoleErr.slice(0, 3) });
  await o.browser.close();
}
(async () => {
  await single('unauthorized_gateB_validTicketA', 'valid', seed.gateB);
  await single('valid', 'valid', seed.gateA);
  await single('used', 'used', seed.gateA);
  await single('wrong_event', 'otherEvent', seed.gateA);
  await single('cancelled', 'cancelled', seed.gateA);
  await single('refunded', 'refunded', seed.gateA);
  // eşzamanlı: iki terminal aynı bileti aynı anda tarar
  const [a, b] = await Promise.all([open('concurrent', seed.gateA), open('concurrent', seed.gateA)]);
  await Promise.all([startCam(a.page), startCam(b.page)]);
  const [ra, rb] = await Promise.all([waitResp(a), waitResp(b)]);
  results.push({ name: 'concurrent', a: ra[0], b: rb[0] });
  await a.browser.close(); await b.browser.close();
  // ağ kesintisi
  const o = await open('offline', seed.gateA);
  await o.ctx.setOffline(true); await startCam(o.page); await o.page.waitForTimeout(6000);
  const offUi = await uiText(o.page); await o.page.screenshot({ path: `${S}/qr/offline-down.png` });
  const offResp = o.responses.length;
  await o.ctx.setOffline(false); const r = await waitResp(o, 1, 20000); await o.page.waitForTimeout(500);
  await o.page.screenshot({ path: `${S}/qr/offline-reconnect.png` });
  results.push({ name: 'offline_then_reconnect', responsesWhileOffline: offResp, uiWhileOffline: offUi, afterReconnect: r[0] ?? null, uiAfter: await uiText(o.page) });
  await o.browser.close();
  fs.writeFileSync(`${S}/qr/results.json`, JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 1));
})().catch((e) => { console.error(e); fs.writeFileSync(`${S}/qr/results.json`, JSON.stringify(results, null, 2)); process.exit(1); });
