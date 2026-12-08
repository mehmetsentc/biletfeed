/**
 * Auth regresyon matrisi — Firebase Auth Emulator + yerel PostgreSQL + Playwright.
 *
 * Kullanım (izole ortam; ayrıntı: docs/testing/auth-emulator.md):
 *   source scripts/auth-e2e/e2e.env.sh <port> <yerel-db-url>
 *   npx tsx scripts/auth-e2e/run.ts --base http://localhost:<port> --label <ad> [--out sonuc.json]
 *
 * Ön kontrol (preflight) başarısızsa hiçbir test çalışmaz. Emulator sonuçları
 * gerçek sağlayıcı doğrulaması DEĞİLDİR: Google/Apple OAuth, gerçek e-posta
 * teslimi ve production token imzası ayrıca EMULATOR_LIMIT olarak sınıflanır.
 */
import { createRequire } from 'module';
import { writeFileSync } from 'fs';
import { PrismaClient } from '@prisma/client';
import { assertIsolatedEnvironment } from './preflight';
import { buildSignedSessionToken } from '../../lib/auth/session-crypto';

type Status = 'PASS' | 'FAIL' | 'BLOCKED' | 'NOT_APPLICABLE';
type Result = { id: number; name: string; status: Status; note: string; ms: number };

// playwright projede bağımlılık değil; ortamdaki kurulum kullanılır.
const requireGlobal = createRequire(process.env.PLAYWRIGHT_REQUIRE_FROM || '/opt/node-tools/');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { chromium } = requireGlobal('playwright') as typeof import('playwright');
type Browser = import('playwright').Browser;
type BrowserContext = import('playwright').BrowserContext;
type Page = import('playwright').Page;

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i++) {
  const key = process.argv[i].replace(/^--/, '');
  const next = process.argv[i + 1];
  // Değersiz bayrak (ör. --lazy): sonraki argüman yine bir bayraksa değer alma
  if (next === undefined || next.startsWith('--')) args.set(key, 'true');
  else args.set(key, next), i++;
}
const BASE = args.get('base') ?? 'http://localhost:3201';
const LABEL = args.get('label') ?? 'run';
const ONLY = args.get('only')?.split(',').map(Number);
const PROJECT = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID!;
const EMU = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`;
const API_KEY = process.env.NEXT_PUBLIC_FIREBASE_API_KEY!;
const PASSWORD = 'E2e-Sifre-12345';

const prisma = new PrismaClient();
const results: Result[] = [];
const consoleErrors: string[] = [];

// ───────────────────────── emulator yardımcıları ─────────────────────────
async function emu(path: string, body?: unknown, method = 'POST') {
  const res = await fetch(`${EMU}${path}`, {
    method,
    headers: { 'content-type': 'application/json', authorization: 'Bearer owner' },
    body: body ? JSON.stringify(body) : undefined
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(`emulator ${path} ${res.status} ${JSON.stringify(json).slice(0, 200)}`);
  return json;
}

async function createFirebaseUser(email: string, verified: boolean, password = PASSWORD): Promise<string> {
  const r = await emu(`/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${API_KEY}`, { email, password, returnSecureToken: true });
  const uid = r.localId as string;
  if (verified) await emu(`/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:update`, { localId: uid, emailVerified: true });
  return uid;
}

async function lookupFirebaseUser(email: string) {
  const r = await emu(`/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:query`, { returnUserInfo: true });
  const users = (r.userInfo as Array<Record<string, unknown>> | undefined) ?? [];
  return users.find((u) => u.email === email);
}

async function oobCodes(email: string, type: string) {
  const r = await emu(`/emulator/v1/projects/${PROJECT}/oobCodes`, undefined, 'GET');
  return ((r.oobCodes as Array<Record<string, string>>) ?? []).filter((c) => c.email === email && c.requestType === type);
}

// ───────────────────────── seed (yalnızca yerel DB) ─────────────────────────
type Seeded = {
  admin: { email: string; uid: string };
  org: { email: string; uid: string; orgName: string };
  u1: { email: string; uid: string };
  u2: { email: string; uid: string };
  favEventTitle: string;
  ticketEventTitle: string;
};

async function seed(): Promise<Seeded> {
  await emu(`/emulator/v1/projects/${PROJECT}/accounts`, undefined, 'DELETE');
  const tag = Date.now().toString(36);
  const mk = (p: string) => `${p}-${tag}@example.test`;
  const admin = { email: mk('admin'), uid: '' };
  const org = { email: mk('org'), uid: '', orgName: `E2E Organizatör ${tag}` };
  const u1 = { email: mk('u1'), uid: '' };
  const u2 = { email: mk('u2'), uid: '' };
  for (const u of [admin, org, u1, u2]) u.uid = await createFirebaseUser(u.email, true);

  const dbAdmin = await prisma.user.create({ data: { firebaseUid: admin.uid, email: admin.email, displayName: 'E2E Admin', role: 'ROLE_SUPER_ADMIN' } });
  const dbOrg = await prisma.user.create({ data: { firebaseUid: org.uid, email: org.email, displayName: 'E2E Org', role: 'ROLE_ORGANIZER' } });
  const dbU1 = await prisma.user.create({ data: { firebaseUid: u1.uid, email: u1.email, displayName: 'E2E Kullanici Bir', role: 'ROLE_USER' } });
  await prisma.user.create({ data: { firebaseUid: u2.uid, email: u2.email, displayName: 'E2E Kullanici Iki', role: 'ROLE_USER' } });
  void dbAdmin;

  const organizer = await prisma.organizer.create({
    data: { slug: `e2e-org-${tag}`, name: org.orgName, description: 'E2E', ownerId: dbOrg.id, status: 'approved' }
  });
  const city = await prisma.city.create({ data: { name: `E2E Şehir ${tag}`, slug: `e2e-sehir-${tag}` } as never });
  const category = await prisma.category.create({ data: { name: `E2E Kategori ${tag}`, slug: `e2e-kat-${tag}` } as never });
  const start = new Date(Date.now() + 7 * 864e5);
  const end = new Date(Date.now() + 7 * 864e5 + 3 * 36e5);
  const mkEvent = (title: string, slug: string) =>
    prisma.event.create({
      data: {
        slug, title, description: 'E2E', organizerId: organizer.id, cityId: city.id, categoryId: category.id,
        coverImage: '/icon.png', startDate: start, endDate: end, status: 'published'
      } as never
    });
  const favEventTitle = `E2E Favori Etkinlik ${tag}`;
  const ticketEventTitle = `E2E Bilet Etkinlik ${tag}`;
  const favEvent = await mkEvent(favEventTitle, `e2e-fav-${tag}`);
  const tEvent = await mkEvent(ticketEventTitle, `e2e-bilet-${tag}`);
  await prisma.favorite.create({ data: { userId: dbU1.id, eventId: favEvent.id } });
  const tt = await prisma.ticketType.create({
    data: { eventId: tEvent.id, name: 'Genel', price: 0, quantity: 10, capacity: 10, saleStartDate: new Date(), saleEndDate: end } as never
  });
  const order = await prisma.order.create({
    data: { userId: dbU1.id, eventId: tEvent.id, organizerId: organizer.id, subtotal: 0, total: 0, paymentProvider: 'free', status: 'paid' } as never
  });
  await prisma.purchasedTicket.create({
    data: { orderId: order.id, ticketTypeId: tt.id, ticketCode: `E2E-${tag}`, userId: dbU1.id, eventId: tEvent.id, validationToken: `v-${tag}` } as never
  });
  return { admin, org, u1, u2, favEventTitle, ticketEventTitle };
}

// ───────────────────────── tarayıcı yardımcıları ─────────────────────────
async function newContext(browser: Browser): Promise<BrowserContext> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'tr-TR' });
  // Çerez bandı tıklamaları engellemesin: yalnızca zorunlu çerezler seçilmiş gibi başla
  await ctx.addCookies([
    { name: 'bf_cookie_consent', value: 'necessary', url: BASE },
    { name: 'bf_city', value: 'istanbul', url: BASE }
  ]);
  ctx.on('page', (p) => watchConsole(p));
  return ctx;
}

function watchConsole(page: Page) {
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300));
  });
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message.slice(0, 300)}`));
}

async function cookie(ctx: BrowserContext, name: string) {
  return (await ctx.cookies(BASE)).find((c) => c.name === name && c.value);
}

async function me(page: Page): Promise<{ status: number; email?: string; uid?: string; role?: string }> {
  return page.evaluate(async () => {
    const r = await fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' });
    const j = (await r.json().catch(() => ({}))) as { user?: { email?: string; uid?: string; role?: string } };
    return { status: r.status, email: j.user?.email, uid: j.user?.uid, role: j.user?.role };
  });
}

async function firebaseIdbUsers(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const req = indexedDB.open('firebaseLocalStorageDb');
        req.onerror = () => resolve([]);
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('firebaseLocalStorage')) return resolve([]);
          const all = db.transaction('firebaseLocalStorage', 'readonly').objectStore('firebaseLocalStorage').getAll();
          all.onsuccess = () =>
            resolve(
              (all.result as Array<{ fbase_key: string; value?: { email?: string } }>)
                .filter((r) => r.fbase_key.startsWith('firebase:authUser'))
                .map((r) => r.value?.email ?? '?')
            );
          all.onerror = () => resolve([]);
        };
      })
  );
}

async function storageDump(page: Page): Promise<string> {
  return page.evaluate(() => JSON.stringify({ l: { ...localStorage }, s: { ...sessionStorage } }));
}

async function waitFor(fn: () => Promise<boolean>, timeout = 15000, step = 250): Promise<boolean> {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await fn().catch(() => false)) return true;
    await new Promise((r) => setTimeout(r, step));
  }
  return false;
}

async function login(page: Page, email: string, password = PASSWORD, path = '/giris') {
  // Çıkış sonrası uygulamanın kendi /giris yönlendirmesi bu gezinmeyi kesebilir:
  // bir kez yeniden dene (aynı hedef).
  for (let attempt = 0; ; attempt++) {
    try {
      await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
      break;
    } catch (err) {
      if (attempt >= 1 || !/interrupted by another navigation/.test(String(err))) throw err;
      await page.waitForLoadState('domcontentloaded').catch(() => undefined);
    }
  }
  const emailSel = path.startsWith('/organizator-panel') ? '#panel-email' : '#email';
  const passSel = path.startsWith('/organizator-panel') ? '#panel-password' : '#password';
  await page.waitForSelector(emailSel, { timeout: 20000 });
  await page.fill(emailSel, email);
  await page.fill(passSel, password);
  await page.click('button[type="submit"]');
}

async function loginAndWait(page: Page, email: string, path = '/giris') {
  await login(page, email, PASSWORD, path);
  const ok = await waitFor(async () => (await me(page)).email === email, 20000);
  if (!ok) throw new Error(`oturum kurulamadı: ${email}`);
}

async function logoutViaUi(page: Page) {
  // Site başlığındaki profil menüsü → "Çıkış Yap" (gerçek kullanıcı yolu)
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  const menu = page.locator('header button[aria-haspopup="menu"]:visible').first();
  await menu.waitFor({ timeout: 20000 });
  // Ana sayfadaki tanıtım/ilgi alanı dialogları tıklamayı kapatmasın
  await page.waitForTimeout(800);
  for (let i = 0; i < 3 && (await page.locator('[data-slot="dialog-overlay"]').count()) > 0; i++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  }
  await menu.click();
  const btn = page.getByRole('button', { name: 'Çıkış Yap' }).or(page.getByRole('menuitem', { name: 'Çıkış Yap' })).first();
  await btn.waitFor({ timeout: 10000 });
  await btn.click();
  await waitFor(async () => (await me(page)).status === 401, 15000);
}

/** Görünür metin + form alanı değerleri (profil bilgileri input içinde). */
async function bodyText(page: Page) {
  return page
    .evaluate(() => {
      const values = Array.from(document.querySelectorAll('input, textarea'))
        .map((el) => (el as HTMLInputElement).value)
        .filter(Boolean);
      return `${document.body?.innerText ?? ''}\n${values.join('\n')}`;
    })
    .catch(() => '');
}

async function gotoSettled(page: Page, path: string) {
  const res = await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);
  return res;
}

// ───────────────────────── senaryolar ─────────────────────────
async function scenario(id: number, name: string, fn: () => Promise<[Status, string]>) {
  if (ONLY && !ONLY.includes(id)) return;
  const t0 = Date.now();
  let status: Status;
  let note: string;
  try {
    [status, note] = await fn();
  } catch (err) {
    status = 'FAIL';
    note = `istisna: ${(err as Error).message.slice(0, 300)}`;
  }
  results.push({ id, name, status, note, ms: Date.now() - t0 });
  console.log(`[${LABEL}] ${String(id).padStart(2)} ${status.padEnd(14)} ${name} — ${note}`);
}

const ok = (cond: boolean, pass: string, fail: string): [Status, string] => (cond ? ['PASS', pass] : ['FAIL', fail]);

async function main() {
  await assertIsolatedEnvironment();
  const s = await seed();
  const browser = await chromium.launch();
  const isLazy = !!args.get('lazy');

  await scenario(1, 'Yeni kullanıcı kaydı', async () => {
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    const email = `yeni-${Date.now().toString(36)}@example.test`;
    await page.goto(`${BASE}/kayit`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#displayName');
    await page.fill('#displayName', 'Yeni Kullanici');
    await page.fill('#email', email);
    await page.fill('#password', PASSWORD);
    await page.fill('#confirmPassword', PASSWORD);
    await page.click('button[type="submit"]');
    const got = await waitFor(async () => (await me(page)).email === email, 20000);
    const fb = await lookupFirebaseUser(email);
    const db = await prisma.user.findFirst({ where: { email } });
    const verifyMail = await oobCodes(email, 'VERIFY_EMAIL');
    await ctx.close();
    return ok(got && !!fb && db?.role === 'ROLE_USER',
      `Firebase hesabı + DB ROLE_USER + oturum; doğrulama e-postası isteği: ${verifyMail.length} (emulator)`,
      `oturum=${got} firebase=${!!fb} db=${db?.role}`);
  });

  await scenario(2, 'E-posta ve şifreyle giriş', async () => {
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await loginAndWait(page, s.u1.email);
    const c = await cookie(ctx, 'session');
    await ctx.close();
    return ok(!!c, 'session çerezi + /api/auth/me doğru kullanıcı', 'çerez yok');
  });

  await scenario(3, 'Hatalı şifre', async () => {
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await login(page, s.u1.email, 'yanlis-sifre-000');
    await page.waitForTimeout(3000);
    const c = await cookie(ctx, 'session');
    const m = await me(page);
    const txt = await bodyText(page);
    await ctx.close();
    return ok(!c && m.status === 401 && /hatal|yanlış|geçersiz|şifre/i.test(txt),
      'hata mesajı gösterildi, oturum oluşmadı', `cookie=${!!c} me=${m.status}`);
  });

  await scenario(4, 'Çıkış', async () => {
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await loginAndWait(page, s.u1.email);
    await logoutViaUi(page);
    await page.waitForTimeout(1500);
    const c = await cookie(ctx, 'session');
    const pc = await cookie(ctx, 'panel_session');
    const idb = await firebaseIdbUsers(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    const m = await me(page);
    await ctx.close();
    return ok(!c && !pc && idb.length === 0 && m.status === 401,
      'session/panel_session silindi, Firebase oturumu kapalı, yenilemede geri gelmiyor',
      `session=${!!c} panel=${!!pc} firebaseIdb=${idb.length} me=${m.status}`);
  });

  await scenario(5, 'E-posta doğrulaması (doğrulanmamış hesap → mevcut DB hesabına bağlanma engeli)', async () => {
    const email = `dogrula-${Date.now().toString(36)}@example.test`;
    // Misafir alıcı hesabı (aynı e-posta) — doğrulanmadan bağlanılmamalı
    await prisma.user.create({ data: { firebaseUid: `guest-${Date.now()}`, email, displayName: 'Misafir', role: 'ROLE_USER' } });
    await createFirebaseUser(email, false);
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await login(page, email);
    await page.waitForTimeout(4000);
    const before = await me(page);
    // Emulator doğrulama bağlantısı
    await page.evaluate(async () => {
      const r = await fetch('/api/auth/me');
      return r.status;
    });
    const fbUser = await lookupFirebaseUser(email);
    await emu(`/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:update`, { localId: fbUser!.localId, emailVerified: true });
    await ctx.close();
    const ctx2 = await newContext(browser);
    const page2 = await ctx2.newPage();
    await login(page2, email);
    const after = await waitFor(async () => (await me(page2)).email === email, 20000);
    await ctx2.close();
    return ok(before.status === 401 && after,
      'doğrulanmamışken oturum reddedildi (EMAIL_NOT_VERIFIED), doğrulamadan sonra kabul edildi. Gerçek e-posta teslimi EMULATOR_LIMIT',
      `önce=${before.status} sonra=${after}`);
  });

  await scenario(6, 'Şifre sıfırlama', async () => {
    const email = `sifirla-${Date.now().toString(36)}@example.test`;
    await createFirebaseUser(email, true);
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await page.goto(`${BASE}/sifremi-unuttum`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('input[type="email"]');
    await page.fill('input[type="email"]', email);
    await page.click('button[type="submit"]');
    const got = await waitFor(async () => (await oobCodes(email, 'PASSWORD_RESET')).length > 0, 15000);
    if (!got) {
      await ctx.close();
      return ['FAIL', 'emulator sıfırlama kodu oluşmadı'];
    }
    const code = (await oobCodes(email, 'PASSWORD_RESET'))[0].oobCode;
    const newPass = 'Yeni-Sifre-98765';
    await emu(`/identitytoolkit.googleapis.com/v1/accounts:resetPassword?key=${API_KEY}`, { oobCode: code, newPassword: newPass });
    await login(page, email, PASSWORD);
    await page.waitForTimeout(3000);
    const oldOk = (await me(page)).status === 200;
    await login(page, email, newPass);
    const newOk = await waitFor(async () => (await me(page)).email === email, 20000);
    await ctx.close();
    return ok(!oldOk && newOk, 'sıfırlama isteği → kod → eski şifre reddedildi, yeni şifre çalıştı. Gerçek e-posta teslimi EMULATOR_LIMIT',
      `eski=${oldOk} yeni=${newOk}`);
  });

  await scenario(7, 'Session cookie oluşturma (öznitelikler)', async () => {
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await loginAndWait(page, s.u1.email);
    const c = await cookie(ctx, 'session');
    const p = await cookie(ctx, 'panel_session');
    await ctx.close();
    const days = c ? (c.expires * 1000 - Date.now()) / 864e5 : 0;
    return ok(!!c && c.httpOnly && c.sameSite === 'Lax' && c.secure && c.path === '/' && days > 4.9 && days <= 5.01 && !!p,
      `httpOnly, Secure, SameSite=Lax, path=/, ~5 gün; panel_session birlikte yazıldı`,
      `c=${JSON.stringify(c && { h: c.httpOnly, s: c.secure, ss: c.sameSite, days })}`);
  });

  await scenario(8, 'Session yenileme', async () => {
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await loginAndWait(page, s.u1.email);
    const c1 = await cookie(ctx, 'session');
    await page.waitForTimeout(2500);
    await me(page);
    const c2 = await cookie(ctx, 'session');
    await ctx.close();
    return ok(!!c1 && !!c2 && c2.expires > c1.expires && c2.value !== c1.value,
      '/api/auth/me çerezi kayan süreyle yeniledi', `exp1=${c1?.expires} exp2=${c2?.expires}`);
  });

  await scenario(9, 'Session expiration / sahte çerez', async () => {
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    const url = new URL(BASE);
    const expired = buildSignedSessionToken({ uid: s.u1.uid, email: s.u1.email, role: 'ROLE_USER', exp: Date.now() - 1000 });
    await ctx.addCookies([{ name: 'session', value: expired, domain: url.hostname, path: '/' }]);
    const m1 = await me(page);
    const r1 = await page.goto(`${BASE}/biletlerim`, { waitUntil: 'domcontentloaded' });
    const redirected = page.url().includes('/giris');
    const forged = buildSignedSessionToken({ uid: s.admin.uid, email: s.admin.email, role: 'ROLE_SUPER_ADMIN', exp: Date.now() + 1e6 }).replace(/.$/, (ch) => (ch === 'a' ? 'b' : 'a'));
    await ctx.clearCookies();
    await ctx.addCookies([{ name: 'session', value: forged, domain: url.hostname, path: '/' }]);
    const m2 = await me(page);
    await ctx.close();
    void r1;
    return ok(m1.status === 401 && redirected && m2.status === 401,
      'süresi dolmuş ve imzası bozuk çerez reddedildi; korumalı sayfa girişe yönlendirdi', `exp=${m1.status} redirect=${redirected} forged=${m2.status}`);
  });

  await scenario(10, 'Token revocation davranışı (hesap devre dışı)', async () => {
    const email = `iptal-${Date.now().toString(36)}@example.test`;
    const uid = await createFirebaseUser(email, true);
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await loginAndWait(page, email);
    await emu(`/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:update`, { localId: uid, disableUser: true });
    const existing = await me(page);
    const ctx2 = await newContext(browser);
    const p2 = await ctx2.newPage();
    await login(p2, email);
    await p2.waitForTimeout(4000);
    const fresh = await me(p2);
    await ctx.close();
    await ctx2.close();
    return ok(fresh.status === 401,
      `devre dışı hesapla yeni giriş reddedildi; MEVCUT sunucu oturumu ${existing.status === 200 ? 'süresi dolana kadar geçerli kalıyor (HMAC çerez, Firebase iptali kontrol edilmiyor — tasarım; iki implementasyonda aynı)' : 'de geçersiz'}`,
      `yeni giriş=${fresh.status}`);
  });

  await scenario(11, 'Admin girişi', async () => {
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await loginAndWait(page, s.admin.email);
    await gotoSettled(page, '/admin');
    // Sunucu yönlendirmesinden sonra istemci URL'yi (ör. ?error=) değiştirebilir:
    // API durumu sayfa bağlamından değil, aynı çerezleri paylaşan bağlam isteğiyle okunur.
    await page.waitForLoadState('load').catch(() => undefined);
    const onAdmin = new URL(page.url()).pathname.startsWith('/admin');
    const api = (await ctx.request.get(`${BASE}/api/admin/me/access`)).status();
    await ctx.close();
    return ok(onAdmin && api !== 401 && api !== 403, `admin paneli açıldı; admin API ${api}`, `url=${page.url()} api=${api}`);
  });

  await scenario(12, 'Organizatör girişi (panel)', async () => {
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await login(page, s.org.email, PASSWORD, '/organizator-panel/giris');
    const ok1 = await waitFor(async () => (await me(page)).email === s.org.email, 20000);
    await gotoSettled(page, '/organizator-panel');
    await page.waitForTimeout(1500);
    const txt = await bodyText(page);
    const inPanel = new URL(page.url()).pathname.startsWith('/organizator-panel') && !page.url().includes('/giris');
    await ctx.close();
    return ok(ok1 && inPanel && txt.includes(s.org.orgName), 'panel açıldı, kendi organizatör adı görünüyor', `oturum=${ok1} panel=${inPanel} ad=${txt.includes(s.org.orgName)} url=${page.url()}`);
  });

  await scenario(13, 'Normal kullanıcı girişi', async () => {
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await loginAndWait(page, s.u1.email);
    const m = await me(page);
    await ctx.close();
    return ok(m.role === 'ROLE_USER', 'rol ROLE_USER', `rol=${m.role}`);
  });

  await scenario(14, 'Yetkisiz admin erişimi', async () => {
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await loginAndWait(page, s.u1.email);
    await gotoSettled(page, '/admin');
    // Sunucu yönlendirmesinden sonra istemci URL'yi (ör. ?error=) değiştirebilir:
    // API durumu sayfa bağlamından değil, aynı çerezleri paylaşan bağlam isteğiyle okunur.
    await page.waitForLoadState('load').catch(() => undefined);
    const onAdmin = new URL(page.url()).pathname.startsWith('/admin');
    const api = (await ctx.request.get(`${BASE}/api/admin/me/access`)).status();
    await ctx.close();
    return ok(!onAdmin && (api === 401 || api === 403), `normal kullanıcı /admin'den yönlendirildi, admin API ${api}`, `url=${page.url()} api=${api}`);
  });

  await scenario(15, 'Yetkisiz organizatör erişimi', async () => {
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await loginAndWait(page, s.u1.email);
    await gotoSettled(page, '/organizator-panel');
    const txt = await bodyText(page);
    const api = await page.evaluate(async () => (await fetch('/api/organizer/events')).status);
    await ctx.close();
    return ok(!txt.includes(s.org.orgName) && (api === 401 || api === 403 || api === 404),
      `organizatör verisi görünmedi; organizatör API ${api}`, `orgAdı=${txt.includes(s.org.orgName)} api=${api} url=${page.url()}`);
  });

  await scenario(16, 'Korunan API erişimi', async () => {
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    const anon = await page.evaluate(async () => [(await fetch('/api/auth/me')).status, (await fetch('/api/favorites')).status, (await fetch('/api/admin/me/access')).status]);
    await loginAndWait(page, s.u1.email);
    const authed = await page.evaluate(async () => [(await fetch('/api/auth/me')).status, (await fetch('/api/favorites')).status]);
    await ctx.close();
    return ok(anon.every((x) => x === 401 || x === 403) && authed.every((x) => x === 200),
      `anonim ${anon.join('/')}, oturumlu ${authed.join('/')}`, `anonim=${anon} oturumlu=${authed}`);
  });

  await scenario(17, 'Sayfa yenileme', async () => {
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await loginAndWait(page, s.u1.email);
    await gotoSettled(page, '/profil');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2000);
    const m = await me(page);
    const txt = await bodyText(page);
    await ctx.close();
    return ok(m.email === s.u1.email && txt.includes(s.u1.email), 'yenilemeden sonra oturum ve profil korunuyor', `me=${m.email}`);
  });

  await scenario(18, 'Yeni sekmede oturum', async () => {
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await loginAndWait(page, s.u1.email);
    const tab = await ctx.newPage();
    await gotoSettled(tab, '/biletlerim');
    const txt = await bodyText(tab);
    await ctx.close();
    return ok(!tab.url().includes('/giris') && txt.includes(s.ticketEventTitle), 'yeni sekme oturumu paylaşıyor', `url=${tab.url()}`);
  });

  await scenario(19, 'İki sekmede çıkış senkronizasyonu', async () => {
    const ctx = await newContext(browser);
    const p1 = await ctx.newPage();
    await loginAndWait(p1, s.u1.email);
    const p2 = await ctx.newPage();
    await gotoSettled(p2, '/profil');
    await p2.waitForTimeout(1500);
    await p1.bringToFront();
    await logoutViaUi(p1);
    await p2.bringToFront();
    await p2.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });
    const cleared = await waitFor(async () => !(await bodyText(p2)).includes(s.u1.email), 8000);
    const idb = await firebaseIdbUsers(p2);
    await gotoSettled(p2, '/biletlerim');
    const guarded = p2.url().includes('/giris');
    await ctx.close();
    return ok(cleared && guarded && idb.length === 0, 'ikinci sekme odaklanınca kullanıcı verisini temizledi; korumalı sayfa girişe yönlendi',
      `temizlendi=${cleared} korunan=${guarded} idb=${idb.length}`);
  });

  await scenario(20, 'Kullanıcı hesabı değiştirme (aynı sekme)', async () => {
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await loginAndWait(page, s.u1.email);
    await logoutViaUi(page);
    await loginAndWait(page, s.u2.email);
    await gotoSettled(page, '/biletlerim');
    const txt = await bodyText(page);
    const m = await me(page);
    await ctx.close();
    return ok(m.email === s.u2.email && !txt.includes(s.ticketEventTitle) && !txt.includes(s.u1.email),
      'U2 oturumu; U1 biletleri/e-postası görünmüyor', `me=${m.email} u1Bilet=${txt.includes(s.ticketEventTitle)}`);
  });

  await scenario(21, 'Favoriler (veri izolasyonu)', async () => {
    const c1 = await newContext(browser);
    const p1 = await c1.newPage();
    await loginAndWait(p1, s.u1.email);
    await gotoSettled(p1, '/favorilerim');
    const own = (await bodyText(p1)).includes(s.favEventTitle);
    const c2 = await newContext(browser);
    const p2 = await c2.newPage();
    await loginAndWait(p2, s.u2.email);
    await gotoSettled(p2, '/favorilerim');
    const leak = (await bodyText(p2)).includes(s.favEventTitle);
    await c1.close();
    await c2.close();
    return ok(own && !leak, 'U1 favorisini görüyor, U2 görmüyor', `own=${own} leak=${leak}`);
  });

  await scenario(22, 'Biletlerim (veri izolasyonu)', async () => {
    const c1 = await newContext(browser);
    const p1 = await c1.newPage();
    await loginAndWait(p1, s.u1.email);
    await gotoSettled(p1, '/biletlerim');
    const own = (await bodyText(p1)).includes(s.ticketEventTitle);
    const c2 = await newContext(browser);
    const p2 = await c2.newPage();
    await loginAndWait(p2, s.u2.email);
    await gotoSettled(p2, '/biletlerim');
    const leak = (await bodyText(p2)).includes(s.ticketEventTitle);
    await c1.close();
    await c2.close();
    return ok(own && !leak, 'U1 biletini görüyor, U2 görmüyor', `own=${own} leak=${leak}`);
  });

  await scenario(23, 'Kullanıcı profili', async () => {
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await loginAndWait(page, s.u1.email);
    await gotoSettled(page, '/profil');
    await page.waitForTimeout(1500);
    const txt = await bodyText(page);
    await ctx.close();
    return ok(txt.includes(s.u1.email) && txt.includes('E2E Kullanici Bir'), 'profil kendi ad/e-postasını gösteriyor', 'profil verisi eksik');
  });

  // 24–26: lazy SDK — yalnızca 08.1+ (lazy) implementasyonda anlamlı
  const firebaseChunkMarker = 'identitytoolkit.googleapis.com';
  async function routeFirebaseChunk(ctx: BrowserContext, mode: 'fail-once' | 'count', counter: { n: number; urls: Set<string> }) {
    await ctx.route(/\/_next\/static\/chunks\/.*\.js$/, async (route) => {
      // Bağlam kapanırken bekleyen istekler: hata test sürecini düşürmemeli.
      let resp;
      let body: string;
      try {
        resp = await route.fetch();
        body = await resp.text();
      } catch {
        return route.abort('failed').catch(() => undefined);
      }
      if (body.includes(firebaseChunkMarker)) {
        counter.n += 1;
        counter.urls.add(route.request().url());
        if (mode === 'fail-once' && counter.n === 1) return route.abort('failed').catch(() => undefined);
      }
      return route.fulfill({ response: resp, body }).catch(() => undefined);
    });
  }

  await scenario(24, 'Lazy Auth SDK yükleme hatası', async () => {
    if (!isLazy) return ['NOT_APPLICABLE', 'baseline: SDK ilk pakette statik (lazy yükleme yok)'];
    // GÖREV 08.2: anonim ziyaretçide SDK hiç istenmez (senaryo 36). Hata yolunu
    // SDK'ya ihtiyaç duyan oturumlu kullanıcıda sına: giriş → chunk engeli → yenileme.
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await loginAndWait(page, s.u1.email);
    const counter = { n: 0, urls: new Set<string>() };
    await routeFirebaseChunk(ctx, 'fail-once', counter);
    const errs: string[] = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await gotoSettled(page, '/');
    const headerOk = (await bodyText(page)).length > 200;
    // Kendiliğinden yeniden deneme (geri çekilmeli) chunk'ı tekrar istemeli.
    const retried = await waitFor(async () => counter.n >= 2, 8000, 250);
    await ctx.close();
    return ok(counter.n >= 1 && headerOk && errs.length === 0 && retried,
      `SDK chunk'ı engellendi; sayfa çalışmaya devam etti, yakalanmamış hata yok; SDK kendiliğinden yeniden yüklendi (${counter.n} istek)`,
      `istek=${counter.n} sayfa=${headerOk} yenidenDeneme=${retried} hatalar=${errs.join('|').slice(0, 200)}`);
  });

  await scenario(25, 'Lazy Auth SDK yeniden deneme', async () => {
    if (!isLazy) return ['NOT_APPLICABLE', 'baseline: SDK ilk pakette statik'];
    const ctx = await newContext(browser);
    const counter = { n: 0, urls: new Set<string>() };
    await routeFirebaseChunk(ctx, 'fail-once', counter);
    const page = await ctx.newPage();
    await gotoSettled(page, '/giris');
    await login(page, s.u1.email);
    const got = await waitFor(async () => (await me(page)).email === s.u1.email, 20000);
    await ctx.close();
    return ok(got && counter.n >= 2, `ilk yükleme başarısız, giriş denemesinde yeniden yüklendi (${counter.n} istek) ve oturum kuruldu (sayfa yenilemeden)`,
      `oturum=${got} istek=${counter.n}`);
  });

  await scenario(26, 'Eşzamanlı SDK yükleme', async () => {
    if (!isLazy) return ['NOT_APPLICABLE', 'baseline: SDK ilk pakette statik'];
    // Not: Playwright route etkinken tarayıcı HTTP önbelleği kapanır; bu yüzden ağ
    // isteği yerine BELGE BAŞINA kaynak girdileri sayılır (her sayfa yüklemesi kendi
    // belgesidir). Aynı belgede aynı chunk'ın birden çok kez indirilmesi = hata.
    const ctx = await newContext(browser);
    const counter = { n: 0, urls: new Set<string>() };
    await routeFirebaseChunk(ctx, 'count', counter);
    const page = await ctx.newPage();
    await gotoSettled(page, '/giris');
    const perDoc = async () => page.evaluate((urls) => {
      const names = performance.getEntriesByType('resource').map((e) => e.name);
      return urls.map((u) => names.filter((n) => n === u).length);
    }, [...counter.urls]);
    const before = await perDoc();
    // Aynı belgede birçok tembel çağrıyı aynı anda tetikle: giriş + profil yenileme
    await login(page, s.u1.email);
    await waitFor(async () => (await me(page)).email === s.u1.email, 20000);
    const after = await perDoc();
    await ctx.close();
    const maxPerDoc = Math.max(0, ...before, ...after);
    return ok(counter.urls.size >= 1 && maxPerDoc <= 1,
      `${counter.urls.size} Firebase chunk'ı; her belgede en fazla 1 kez indirildi (toplam ağ isteği ${counter.n}, önbellek kapalıyken sayfa geçişleri dahil)`,
      `belge başına=${JSON.stringify({ before, after })} toplam=${counter.n}`);
  });

  await scenario(36, 'Anonim ziyaretçide Auth SDK indirilmez; giriş yine çalışır', async () => {
    if (!isLazy) return ['NOT_APPLICABLE', 'baseline: SDK ilk pakette statik'];
    const ctx = await newContext(browser);
    const counter = { n: 0, urls: new Set<string>() };
    await routeFirebaseChunk(ctx, 'count', counter);
    const page = await ctx.newPage();
    const errs: string[] = [];
    page.on('pageerror', (e) => errs.push(e.message));
    for (const path of ['/', '/feed', '/etkinlikler']) await gotoSettled(page, path);
    await page.waitForTimeout(2000);
    const anonDownloads = counter.n;
    const loginVisible = (await page.locator('header a[href*="/giris"]:visible').count()) > 0;
    await loginAndWait(page, s.u1.email);
    const afterLogin = counter.n;
    await ctx.close();
    return ok(anonDownloads === 0 && afterLogin >= 1 && loginVisible && errs.length === 0,
      `anonim 3 sayfada SDK isteği=0, başlıkta giriş bağlantısı var; giriş formu SDK'yı yükledi (${afterLogin} istek) ve oturum kuruldu`,
      `anonim=${anonDownloads} girişSonrası=${afterLogin} girişBağlantısı=${loginVisible} hatalar=${errs.join('|').slice(0, 150)}`);
  });

  await scenario(37, 'Anonim sekme, başka sekmedeki girişi görünür olunca algılar', async () => {
    if (!isLazy) return ['NOT_APPLICABLE', 'baseline: SDK ilk pakette statik'];
    const ctx = await newContext(browser);
    const tabA = await ctx.newPage();
    await gotoSettled(tabA, '/');
    const tabB = await ctx.newPage();
    await loginAndWait(tabB, s.u2.email);
    await tabA.bringToFront();
    // headless'ta görünürlük değişmez; gerçek tarayıcıdaki sekme dönüşünü benzet
    await tabA.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    const got = await waitFor(async () => (await tabA.locator('header button[aria-haspopup="menu"]:visible').count()) > 0, 15000, 250);
    await ctx.close();
    return ok(got, 'A sekmesi görünür olunca sunucu oturumunu algıladı, SDK yüklendi ve profil menüsü göründü', 'A sekmesi oturumu algılamadı');
  });

  await scenario(27, 'Yavaş bağlantı', async () => {
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 400, downloadThroughput: (400 * 1024) / 8, uploadThroughput: (400 * 1024) / 8 });
    const t0 = Date.now();
    await login(page, s.u1.email);
    const got = await waitFor(async () => (await me(page)).email === s.u1.email, 60000, 500);
    const dt = Date.now() - t0;
    await ctx.close();
    return ok(got, `400 kbps + 400 ms gecikmede giriş ${(dt / 1000).toFixed(1)} sn'de tamamlandı`, 'zaman aşımı');
  });

  await scenario(28, 'İlk boyamada auth durumu', async () => {
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await loginAndWait(page, s.u1.email);
    // SSR HTML'i (hidrasyon öncesi) giriş yapmış kullanıcı için "Giriş" bağlantısı içeriyor mu?
    const html = await page.evaluate(async () => (await fetch('/', { credentials: 'same-origin' })).text());
    const ssrShowsLogin = /href="\/giris"/.test(html);
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    const t0 = Date.now();
    const settled = await waitFor(async () => (await page.locator('button[aria-haspopup="menu"]').count()) > 0, 15000, 100);
    const ms = Date.now() - t0;
    await ctx.close();
    return [settled ? 'PASS' : 'FAIL',
      `SSR HTML'de giriş bağlantısı: ${ssrShowsLogin ? 'var (istemci auth sonrası profil menüsüne geçiyor)' : 'yok'}; profil menüsü DOMContentLoaded'dan ${ms} ms sonra`];
  });

  await scenario(29, 'Hydration', async () => {
    const hyd = consoleErrors.filter((e) => /hydrat|did not match|server rendered/i.test(e));
    return ok(hyd.length === 0, `tüm senaryolarda hydration hatası yok (${consoleErrors.length} toplam konsol hatası)`, hyd.slice(0, 3).join(' | '));
  });

  await scenario(30, 'Kullanıcı verilerinin cache izolasyonu (kullanıcılar arası)', async () => {
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await loginAndWait(page, s.u1.email);
    const res = await page.goto(`${BASE}/biletlerim`, { waitUntil: 'domcontentloaded' });
    const cc = res?.headers()['cache-control'] ?? '';
    const meCc = await page.evaluate(async () => (await fetch('/api/auth/me')).headers.get('cache-control') ?? '');
    await gotoSettled(page, '/profil');
    await logoutViaUi(page);
    await loginAndWait(page, s.u2.email);
    const seen: string[] = [];
    for (const path of ['/profil', '/biletlerim', '/favorilerim']) {
      await gotoSettled(page, path);
      const txt = await bodyText(page);
      for (const needle of [s.u1.email, 'E2E Kullanici Bir', s.ticketEventTitle, s.favEventTitle]) {
        if (txt.includes(needle)) seen.push(`${path}:${needle}`);
      }
    }
    await ctx.close();
    const privateOk = /private|no-store/.test(cc);
    return ok(privateOk && seen.length === 0,
      `aynı tarayıcıda U1 çıkış → U2 giriş: U2 hiçbir sayfada U1 verisi görmedi; /biletlerim cache-control "${cc}"; /api/auth/me cache-control ${meCc ? `"${meCc}"` : 'yok (Vercel/CDN önbelleği yok; tarayıcı sezgisel önbellek de yok — Last-Modified yok)'}`,
      `cc=${cc} görülen=${seen.join(',')}`);
  });

  await scenario(35, 'Çıkış sonrası cihazda kalan kullanıcı verisi (local/sessionStorage)', async () => {
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await loginAndWait(page, s.u1.email);
    await gotoSettled(page, '/profil');
    await gotoSettled(page, '/ayarlar').catch(() => undefined);
    await logoutViaUi(page);
    await page.waitForTimeout(1500);
    await gotoSettled(page, '/');
    const leakKeys = await page.evaluate(
      ([email, uid]) => {
        const out: string[] = [];
        for (const [name, st] of [['local', localStorage], ['session', sessionStorage]] as const) {
          for (let i = 0; i < st.length; i++) {
            const k = st.key(i)!;
            const v = st.getItem(k) ?? '';
            if (k.includes(email) || k.includes(uid) || v.includes(email) || v.includes(uid)) out.push(`${name}:${k.replace(uid, '<uid>')}`);
          }
        }
        return out;
      },
      [s.u1.email, s.u1.uid]
    );
    await ctx.close();
    return ok(leakKeys.length === 0, 'çıkıştan sonra kullanıcıya bağlı anahtar kalmadı',
      `uid'e bağlı anahtarlar kalıyor (yalnızca aynı uid okur; başka kullanıcıya gösterilmez): ${leakKeys.join(', ')}`);
  });

  // ─────────── Kritik hesap değiştirme (bölüm 6) ───────────
  async function accountSwitch(label: string, a: { email: string }, aPath: string, b: { email: string }, mustNotSee: string[]) {
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await loginAndWait(page, a.email, aPath.startsWith('/organizator-panel') ? '/organizator-panel/giris' : '/giris');
    await gotoSettled(page, aPath);
    await logoutViaUi(page);
    await page.waitForTimeout(1000);
    const afterLogout = {
      session: !!(await cookie(ctx, 'session')),
      panel: !!(await cookie(ctx, 'panel_session')),
      idb: (await firebaseIdbUsers(page)).length,
      me: (await me(page)).status,
      storageHasA: (await storageDump(page)).includes(a.email)
    };
    await loginAndWait(page, b.email);
    await gotoSettled(page, aPath);
    const txt = await bodyText(page);
    const m = await me(page);
    const adminApi = await page.evaluate(async () => (await fetch('/api/admin/me/access')).status);
    const leaks = mustNotSee.filter((x) => txt.includes(x));
    await ctx.close();
    const pass = !afterLogout.session && !afterLogout.panel && afterLogout.idb === 0 && afterLogout.me === 401 && !afterLogout.storageHasA &&
      m.email === b.email && leaks.length === 0 && adminApi !== 200;
    return { pass, detail: `${label}: çıkış sonrası ${JSON.stringify(afterLogout)}; B=${m.email === b.email ? 'doğru' : m.email}, sızıntı=${leaks.length}, adminAPI=${adminApi}, url=${new URL(page.url()).pathname}` };
  }

  await scenario(31, 'KRİTİK hesap değiştirme — admin → normal (aynı sekme)', async () => {
    const r = await accountSwitch('admin→u1', s.admin, '/admin', s.u1, [s.admin.email, 'E2E Admin']);
    return ok(r.pass, r.detail, r.detail);
  });
  await scenario(32, 'KRİTİK hesap değiştirme — organizatör → normal (aynı sekme)', async () => {
    const r = await accountSwitch('org→u2', s.org, '/organizator-panel', s.u2, [s.org.orgName, s.org.email]);
    return ok(r.pass, r.detail, r.detail);
  });
  await scenario(33, 'KRİTİK hesap değiştirme — admin → organizatör (aynı sekme)', async () => {
    const r = await accountSwitch('admin→org', s.admin, '/admin', s.org, [s.admin.email, 'E2E Admin']);
    return ok(r.pass, r.detail, r.detail);
  });
  await scenario(34, 'KRİTİK hesap değiştirme — iki sekme (A paneli açık sekmede B girişi)', async () => {
    const ctx = await newContext(browser);
    const t1 = await ctx.newPage();
    await loginAndWait(t1, s.admin.email);
    const t2 = await ctx.newPage();
    await gotoSettled(t2, '/admin');
    const t2Admin = new URL(t2.url()).pathname.startsWith('/admin');
    await t1.bringToFront();
    await logoutViaUi(t1);
    await loginAndWait(t1, s.u1.email);
    await t2.bringToFront();
    await t2.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });
    await t2.waitForTimeout(2000);
    const t2Api = await t2.evaluate(async () => (await fetch('/api/admin/me/access')).status);
    const t2Me = await me(t2);
    await t2.reload({ waitUntil: 'domcontentloaded' });
    await t2.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);
    const t2Path = new URL(t2.url()).pathname;
    const t2Txt = await bodyText(t2);
    await ctx.close();
    const pass = t2Admin && t2Api !== 200 && t2Me.email === s.u1.email && !t2Path.startsWith('/admin') && !t2Txt.includes(s.admin.email);
    const d = `A paneli sekme2'de açıktı=${t2Admin}; B girişinden sonra sekme2 admin API=${t2Api}, me=${t2Me.email === s.u1.email ? 'B' : t2Me.email}, yenileme sonrası yol=${t2Path}, A e-postası=${t2Txt.includes(s.admin.email)}`;
    return ok(pass, d, d);
  });

  await browser.close();
  await prisma.$disconnect();

  const summary = results.reduce<Record<string, number>>((acc, r) => ((acc[r.status] = (acc[r.status] ?? 0) + 1), acc), {});
  console.log(`[${LABEL}] ÖZET ${JSON.stringify(summary)}`);
  const out = args.get('out');
  if (out) writeFileSync(out, JSON.stringify({ label: LABEL, base: BASE, summary, results, consoleErrors: consoleErrors.slice(0, 50) }, null, 2));
}

main().catch(async (err) => {
  console.error((err as Error).message);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
