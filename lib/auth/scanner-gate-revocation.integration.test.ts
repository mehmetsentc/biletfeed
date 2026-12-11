/**
 * Kapı kodu iptali (gerçek PostgreSQL).
 *
 * Varsayılan `npm test`'te ATLANIR. Yalnızca yerel/izole veritabanıyla:
 *   DB_INTEGRATION_URL=... DATABASE_URL=$DB_INTEGRATION_URL npm run test:integration
 *
 * Gerçek route handler'ları (kapı girişi, QR doğrulama, kapı kodu yönetimi)
 * gerçek DB ile çağrılır; yalnızca `next/headers` (çerez/başlık) ve Firebase
 * Admin iptal sorgusu (yapılandırılmamış = null) sahtedir.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { NextRequest } from 'next/server';

const jar = new Map<string, string>();
const headerJar = new Map<string, string>();

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined)
  }),
  headers: async () => new Headers(Object.fromEntries(headerJar))
}));

const url = process.env.DB_INTEGRATION_URL;
const enabled = Boolean(url) && process.env.DATABASE_URL === url;
const suite = enabled ? describe : describe.skip;

const ORIGIN = 'http://localhost:3000';

function req(path: string, init: { method?: string; body?: unknown } = {}) {
  return new NextRequest(`${ORIGIN}${path}`, {
    method: init.method ?? 'GET',
    headers: { host: 'localhost:3000', origin: ORIGIN, 'content-type': 'application/json' },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {})
  });
}

suite('kapı kodu iptali — scanner oturumu (gerçek PostgreSQL)', () => {
  let db: PrismaClient;
  const tag = `gate${Date.now()}`;
  let ids: {
    uidA: string;
    emailA: string;
    orgA: string;
    eventA: string;
    uidB: string;
    emailB: string;
    orgB: string;
  };

  // Modüller env ayarlandıktan sonra yüklenir
  let session: typeof import('@/lib/auth/session');
  let gate: typeof import('@/lib/auth/scanner-gate');
  let gateRoute: typeof import('@/app/api/organizer/scanner-gate/route');
  let gateSessionRoute: typeof import('@/app/api/auth/scanner-gate-session/route');
  let validateRoute: typeof import('@/app/api/tickets/validate/route');

  beforeAll(async () => {
    if (/neon\.tech|biletfeed\.com/i.test(url!)) throw new Error('Yalnızca yerel veritabanı');
    if (!process.env.NEXTAUTH_SECRET) vi.stubEnv('NEXTAUTH_SECRET', 'integration-test-secret-gate');
    db = new PrismaClient({ datasourceUrl: url });

    const revocation = await import('@/lib/auth/session-revocation');
    revocation.__setFirebaseLookupForTests(async () => null);
    session = await import('@/lib/auth/session');
    gate = await import('@/lib/auth/scanner-gate');
    gateRoute = await import('@/app/api/organizer/scanner-gate/route');
    gateSessionRoute = await import('@/app/api/auth/scanner-gate-session/route');
    validateRoute = await import('@/app/api/tickets/validate/route');

    const mk = async (suffix: string) => {
      const uid = `${tag}-${suffix}`;
      const email = `${uid}@example.test`;
      const user = await db.user.create({
        data: { firebaseUid: uid, email, displayName: suffix, role: 'ROLE_ORGANIZER' }
      });
      const org = await db.organizer.create({
        data: { slug: `${uid}-org`, name: `Org ${suffix}`, description: 'x', ownerId: user.id }
      });
      return { uid, email, orgId: org.id };
    };
    const a = await mk('a');
    const b = await mk('b');
    const city = await db.city.create({ data: { slug: `${tag}-city`, name: 'Kapı City' } });
    const category = await db.category.create({ data: { slug: `${tag}-cat`, name: 'Kapı Cat' } });
    const start = new Date(Date.now() + 864e5);
    const event = await db.event.create({
      data: {
        slug: `${tag}-ev`,
        title: 'Kapı Etkinliği',
        description: 'x',
        organizerId: a.orgId,
        cityId: city.id,
        categoryId: category.id,
        coverImage: 'https://example.test/c.jpg',
        startDate: start,
        endDate: new Date(start.getTime() + 3 * 36e5),
        status: 'published'
      }
    });
    ids = {
      uidA: a.uid,
      emailA: a.email,
      orgA: a.orgId,
      eventA: event.id,
      uidB: b.uid,
      emailB: b.email,
      orgB: b.orgId
    };
  });

  beforeEach(() => {
    jar.clear();
    headerJar.clear();
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    if (db && ids) {
      await db.scannerGateCode.deleteMany({ where: { organizerId: { in: [ids.orgA, ids.orgB] } } });
    }
    await db?.$disconnect();
  });

  async function newCode() {
    return gate.createScannerGateCode({
      organizerId: ids.orgA,
      eventId: ids.eventA,
      uid: ids.uidA,
      email: ids.emailA,
      role: 'ROLE_ORGANIZER'
    });
  }

  /** Gerçek kapı girişi ucu ile scanner oturumu al */
  async function redeem(code: string): Promise<string> {
    const res = await gateSessionRoute.POST(
      req('/api/auth/scanner-gate-session', { method: 'POST', body: { code } })
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as { sessionToken: string };
    return data.sessionToken;
  }

  function asPanel(token: string) {
    jar.set(session.PANEL_SESSION_COOKIE_NAME, token);
  }

  function ownerPanelToken(uid: string, email: string) {
    return session.buildSessionCookie(uid, email, 'ROLE_ORGANIZER');
  }

  async function scanStatus(token: string): Promise<number> {
    jar.clear();
    asPanel(token);
    const res = await validateRoute.GET(req('/api/tickets/validate?code=BF-YOKBOYLEBILET'));
    return res.status;
  }

  it('kapı oturumu yeni gid taşır ve tarama ucunda çalışır', async () => {
    const code = await newCode();
    const token = await redeem(code.pin);
    const parsed = await session.resolveSessionFromToken(token, { allowScanner: true });
    expect(parsed).toMatchObject({
      scope: 'scanner',
      scannerOrganizerId: ids.orgA,
      scannerEventId: ids.eventA,
      scannerGateCodeId: code.id
    });
    expect(await scanStatus(token)).toBe(200);
  });

  it('iptal → bu koddan açılmış oturum tarama ucunda reddedilir; diğer kodun oturumu çalışır', async () => {
    const revokedCode = await newCode();
    const keptCode = await newCode();
    const revokedToken = await redeem(revokedCode.pin);
    const revokedToken2 = await redeem(revokedCode.pin); // ikinci cihaz
    const keptToken = await redeem(keptCode.pin);
    expect(await scanStatus(revokedToken)).toBe(200);

    asPanel(ownerPanelToken(ids.uidA, ids.emailA));
    const res = await gateRoute.DELETE(
      req(`/api/organizer/scanner-gate?id=${revokedCode.id}`, { method: 'DELETE' })
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { revoked: boolean; codes: Array<{ id: string }> };
    expect(body.revoked).toBe(true);
    expect(body.codes.map((c) => c.id)).not.toContain(revokedCode.id);

    expect(await scanStatus(revokedToken)).toBe(401);
    expect(await scanStatus(revokedToken2)).toBe(401);
    expect(await scanStatus(keptToken)).toBe(200);
    // İptal edilen kod ile yeniden giriş de yapılamaz
    const again = await gateSessionRoute.POST(
      req('/api/auth/scanner-gate-session', { method: 'POST', body: { code: revokedCode.pin } })
    );
    expect(again.status).toBe(401);
  });

  it('silme → oturum reddedilir', async () => {
    const code = await newCode();
    const token = await redeem(code.pin);
    expect(await scanStatus(token)).toBe(200);
    await db.scannerGateCode.delete({ where: { id: code.id } });
    expect(await scanStatus(token)).toBe(401);
  });

  it('süresi dolmuş kod → oturum reddedilir', async () => {
    const code = await newCode();
    const token = await redeem(code.pin);
    await db.scannerGateCode.update({
      where: { id: code.id },
      data: { expiresAt: new Date(Date.now() - 1000) }
    });
    expect(await scanStatus(token)).toBe(401);
  });

  it('scanner oturumu tarama dışı organizatör API’lerini çağıramaz (kod listeleme / iptal)', async () => {
    const code = await newCode();
    const token = await redeem(code.pin);
    asPanel(token);
    const list = await gateRoute.GET();
    expect(list.status).toBe(401);
    const del = await gateRoute.DELETE(
      req(`/api/organizer/scanner-gate?id=${code.id}`, { method: 'DELETE' })
    );
    expect(del.status).toBe(401);
    // Bearer ile de aynı
    jar.clear();
    headerJar.set('authorization', `Bearer ${token}`);
    expect((await gateRoute.GET()).status).toBe(401);
    // Kod hâlâ aktif; oturum tarama ucunda çalışmaya devam eder
    headerJar.clear();
    expect(await db.scannerGateCode.count({ where: { id: code.id } })).toBe(1);
    expect(await scanStatus(token)).toBe(200);
  });

  it('iptal yalnızca sahibi organizatörle: başka organizatör 404 alır, kod ve oturum etkilenmez', async () => {
    const code = await newCode();
    const token = await redeem(code.pin);
    asPanel(ownerPanelToken(ids.uidB, ids.emailB));
    const res = await gateRoute.DELETE(
      req(`/api/organizer/scanner-gate?id=${code.id}`, { method: 'DELETE' })
    );
    expect(res.status).toBe(404);
    expect(await db.scannerGateCode.count({ where: { id: code.id } })).toBe(1);
    expect(await scanStatus(token)).toBe(200);

    // Oturumsuz → 401
    jar.clear();
    const anon = await gateRoute.DELETE(
      req(`/api/organizer/scanner-gate?id=${code.id}`, { method: 'DELETE' })
    );
    expect(anon.status).toBe(401);
    // Geçersiz kimlik → 400
    asPanel(ownerPanelToken(ids.uidA, ids.emailA));
    const bad = await gateRoute.DELETE(
      req('/api/organizer/scanner-gate?id=not-a-uuid', { method: 'DELETE' })
    );
    expect(bad.status).toBe(400);
  });

  it('eski (gid taşımayan) oturum: etkinlikte aktif kod varken çalışır, tüm kodlar iptal edilince reddedilir', async () => {
    await db.scannerGateCode.deleteMany({ where: { organizerId: ids.orgA } });
    const code = await newCode();
    const legacy = session.buildScannerSessionCookie({
      uid: ids.uidA,
      email: ids.emailA,
      role: 'ROLE_ORGANIZER',
      organizerId: ids.orgA,
      eventId: ids.eventA,
      gateExpiresAt: code.expiresAt.getTime()
    });
    expect(await scanStatus(legacy)).toBe(200);
    expect(await gate.revokeScannerGateCode(ids.orgA, code.id)).toBe(true);
    expect(await scanStatus(legacy)).toBe(401);
  });
});
