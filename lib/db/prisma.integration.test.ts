/**
 * Gerçek PostgreSQL ile bağlantı politikası entegrasyon testleri.
 *
 * Varsayılan `npm test` çalıştırmasında ATLANIR. Yalnızca yerel/izole bir test
 * veritabanıyla çalıştırın — ASLA production DATABASE_URL ile değil:
 *
 *   DB_INTEGRATION_URL=postgresql://postgres@localhost:55432/biletfeed_test \
 *   DATABASE_URL=$DB_INTEGRATION_URL npm run test:integration
 *
 * (Dosyalar sıralı çalışmalı: testler bağlantıları zorla keser.)
 *
 * Veritabanı şeması önceden `prisma db push` ile uygulanmış olmalıdır.
 * `pg_terminate_backend` ile bağlantılar zorla kesilir (P1017 benzetimi).
 * `buildDatasourceUrl` her PostgreSQL adresine `pgbouncer=true` ekler; testler
 * de bu modu kullanır (BELGELEME testi hariç).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createPrismaClient } from './prisma';

const baseUrl = process.env.DB_INTEGRATION_URL;
const suite = baseUrl ? describe : describe.skip;

function withParams(params: Record<string, string>): string {
  const u = new URL(baseUrl!);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u.toString();
}

/** Production ile aynı mod: Neon pooler → pgbouncer=true. */
function prodLike(app: string, extra: Record<string, string> = {}) {
  return withParams({ application_name: app, pgbouncer: 'true', ...extra });
}

async function errorCode(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
    return 'ok';
  } catch (error) {
    return String((error as { code?: string }).code);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

suite('prisma connection policy (gerçek PostgreSQL)', () => {
  let admin: PrismaClient;
  let errSpy: ReturnType<typeof vi.spyOn>;
  const clients: PrismaClient[] = [];
  const track = (c: PrismaClient) => (clients.push(c), c);

  beforeAll(async () => {
    if (/neon\.tech|biletfeed\.com/i.test(baseUrl!)) {
      throw new Error('Entegrasyon testi uzak/production veritabanında çalıştırılamaz');
    }
    admin = new PrismaClient({ datasourceUrl: baseUrl });
    await admin.notFoundLog.deleteMany({ where: { path: { startsWith: '/__it__' } } });
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterAll(async () => {
    errSpy.mockRestore();
    await Promise.all(clients.map((c) => c.$disconnect()));
    await admin.notFoundLog.deleteMany({ where: { path: { startsWith: '/__it__' } } });
    await admin.$disconnect();
  });

  async function terminate(app: string) {
    await admin.$executeRawUnsafe(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = $1`,
      app
    );
    await sleep(200);
  }

  function loggedText(): string {
    return errSpy.mock.calls.map((c: unknown[]) => c.join(' ')).join('\n');
  }

  it('eşzamanlı 60 okuma 5 bağlantılık havuzda P2024 olmadan tamamlanır', async () => {
    const client = track(createPrismaClient(prodLike('bf_it_conc', { connection_limit: '5' })));
    const results = await Promise.all(Array.from({ length: 60 }, () => client.notFoundLog.findMany({ take: 1 })));
    expect(results).toHaveLength(60);
  });

  it('BELGELEME: varsayılan modda ölü bağlantı findMany’de havuzdan atılmaz (Prisma 6.19)', async () => {
    // Bu test kök nedeni kanıtlar; Prisma davranışı değişirse güncellenmeli.
    const app = 'bf_it_default';
    const raw = track(new PrismaClient({ datasourceUrl: withParams({ application_name: app, connection_limit: '1' }) }));
    await raw.notFoundLog.count();
    await terminate(app);
    const seq = [];
    for (let i = 0; i < 3; i++) seq.push(await errorCode(() => raw.notFoundLog.findMany({ take: 1 })));
    expect(seq).toEqual(['P1017', 'P1017', 'P1017']);
  });

  it('pgbouncer modunda 5/5 bağlantı ölse de ilk okuma kurtarılır', async () => {
    const app = 'bf_it_read';
    // Dondurulan instance senaryosu: havuzdaki 5 bağlantının tamamı ölür.
    const client = track(createPrismaClient(prodLike(app, { connection_limit: '5' })));
    await Promise.all(
      Array.from({ length: 10 }, () => client.$queryRawUnsafe('SELECT pg_sleep(0.1)::text'))
    );
    const warm = await admin.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT count(*) AS n FROM pg_stat_activity WHERE application_name = '${app}'`
    );
    expect(Number(warm[0].n)).toBe(5);
    errSpy.mockClear();

    await terminate(app);
    expect(await errorCode(() => client.notFoundLog.findMany({ take: 1 }))).toBe('ok');
    expect(await errorCode(() => client.notFoundLog.findFirst({ select: { id: true } }))).toBe('ok');
    expect(loggedText()).toMatch(/"code":"P1017"[^}]*"retry":true/);
  });

  it('yazma işlemi kopmada yeniden denenmez (çift kayıt yok) ve sonraki yazma çalışır', async () => {
    const app = 'bf_it_write';
    const client = track(createPrismaClient(prodLike(app, { connection_limit: '1' })));
    await client.notFoundLog.count();
    errSpy.mockClear();

    await terminate(app);
    const path = `/__it__/write-${Date.now()}`;
    const first = await errorCode(() => client.notFoundLog.create({ data: { path } }));
    expect(['P1017', 'P1001']).toContain(first);
    expect(await admin.notFoundLog.count({ where: { path } })).toBe(0);
    expect(loggedText()).toMatch(/"operation":"create"[^}]*"retry":false/);

    // Ölü bağlantı atıldı → sonraki yazma yeni bağlantıyla tam bir kez yazılır.
    expect(await errorCode(() => client.notFoundLog.create({ data: { path } }))).toBe('ok');
    expect(await admin.notFoundLog.count({ where: { path } })).toBe(1);
  });

  it('interaktif transaction ve FOR UPDATE pgbouncer modunda çalışır', async () => {
    const client = track(createPrismaClient(prodLike('bf_it_tx', { connection_limit: '2' })));
    const path = `/__it__/tx-${Date.now()}`;
    const row = await client.notFoundLog.create({ data: { path } });
    await client.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id::text FROM not_found_logs WHERE id = ${row.id}::uuid FOR UPDATE`;
      expect(locked).toHaveLength(1);
      await tx.notFoundLog.update({ where: { id: row.id }, data: { referrer: 'locked' } });
    });
    expect((await admin.notFoundLog.findUnique({ where: { id: row.id } }))?.referrer).toBe('locked');
  });

  it('boşta bağlantı ömrü dolunca bağlantı sunucu kesmeden yenilenir', async () => {
    const app = 'bf_it_idle';
    const client = track(
      createPrismaClient(prodLike(app, { connection_limit: '1', max_idle_connection_lifetime: '1' }))
    );
    await client.notFoundLog.count();
    await sleep(2_500);
    await terminate(app); // sunucu tarafı boşta bağlantı kesmesi benzetimi
    expect(await errorCode(() => client.notFoundLog.create({ data: { path: `/__it__/idle-${Date.now()}` } }))).toBe('ok');
  }, 15_000);

  it('havuz doluyken P2024 loglanır ve yeniden denenmez', async () => {
    const client = track(createPrismaClient(prodLike('bf_it_pool', { connection_limit: '1', pool_timeout: '1' })));
    errSpy.mockClear();
    // PrismaPromise tembeldir: .then ile hemen başlatılır.
    const hog = client.$queryRawUnsafe('SELECT pg_sleep(2.5)::text').then(() => undefined);
    await sleep(200);

    const started = Date.now();
    expect(await errorCode(() => client.notFoundLog.count())).toBe('P2024');
    // Tek deneme ≈ pool_timeout (1 sn); yeniden deneme olsaydı ≥ 2 sn sürerdi.
    expect(Date.now() - started).toBeLessThan(1_900);
    expect(loggedText()).toMatch(/"code":"P2024"[^}]*"retry":false/);
    await hog;
  }, 15_000);
  it('Preview salt okunur modu: okuma çalışır, hiçbir yazma veritabanına ulaşmaz', async () => {
    const preview = track(createPrismaClient(prodLike('bf_it_ro'), { VERCEL_ENV: 'preview', NODE_ENV: 'production' }));
    const before = await admin.notFoundLog.count({ where: { path: '/__it__ro' } });

    expect(await errorCode(() => preview.notFoundLog.findMany({ take: 1 }))).toBe('ok');
    expect(await errorCode(() => preview.notFoundLog.count())).toBe('ok');
    expect(await errorCode(() => preview.$queryRaw`SELECT 1`)).toBe('ok');

    const blocked = 'BF_PREVIEW_READ_ONLY';
    expect(await errorCode(() => preview.notFoundLog.create({ data: { path: '/__it__ro' } }))).toBe(blocked);
    expect(await errorCode(() => preview.notFoundLog.createMany({ data: [{ path: '/__it__ro' }] }))).toBe(blocked);
    expect(await errorCode(() => preview.notFoundLog.updateMany({ where: { path: '/__it__ro' }, data: { path: '/__it__ro2' } }))).toBe(blocked);
    expect(await errorCode(() => preview.notFoundLog.deleteMany({ where: { path: '/__it__ro' } }))).toBe(blocked);
    expect(
      await errorCode(() => preview.notFoundLog.upsert({ where: { id: '00000000-0000-4000-8000-000000000000' }, create: { path: '/__it__ro' }, update: {} }))
    ).toBe(blocked);
    expect(await errorCode(() => preview.$executeRawUnsafe(`INSERT INTO not_found_logs (id, path) VALUES (gen_random_uuid(), '/__it__ro')`))).toBe(blocked);
    expect(await errorCode(() => preview.$executeRaw`DELETE FROM not_found_logs WHERE path = '/__it__ro'`)).toBe(blocked);
    // Etkileşimli transaction içindeki yazma da engellenir ve hiçbir şey commit edilmez
    expect(
      await errorCode(() =>
        preview.$transaction(async (tx) => {
          await tx.notFoundLog.findMany({ take: 1 });
          await tx.notFoundLog.create({ data: { path: '/__it__ro' } });
        })
      )
    ).toBe(blocked);
    // Toplu (dizi) transaction
    expect(await errorCode(() => preview.$transaction([preview.notFoundLog.create({ data: { path: '/__it__ro' } })]))).toBe(blocked);

    expect(await admin.notFoundLog.count({ where: { path: { in: ['/__it__ro', '/__it__ro2'] } } })).toBe(before);
  }, 15_000);

  /** Neon'daki `neon.timeline_id` ayarının yerel karşılığı (yeni bağlantılar görür). */
  async function setTimeline(id: string | null) {
    const db = new URL(baseUrl!).pathname.slice(1);
    await admin.$executeRawUnsafe(
      id === null
        ? `ALTER DATABASE "${db}" RESET "neon.timeline_id"`
        : `ALTER DATABASE "${db}" SET "neon.timeline_id" = '${id}'`
    );
  }

  it('production ve yerel: yazma serbest (Preview uzantısı yok)', async () => {
    for (const env of [{ VERCEL_ENV: 'production' }, {}]) {
      const c = track(createPrismaClient(prodLike('bf_it_rw'), env));
      expect(await errorCode(() => c.notFoundLog.create({ data: { path: '/__it__rw' } }))).toBe('ok');
    }
    expect(await admin.notFoundLog.count({ where: { path: '/__it__rw' } })).toBe(2);
  }, 15_000);

  it('PREVIEW_DB_ISOLATED=true yalnız beyan: hedef doğrulanmadan yazma yok', async () => {
    const isolated = { VERCEL_ENV: 'preview', PREVIEW_DB_ISOLATED: 'true' };
    const blocked = 'BF_PREVIEW_READ_ONLY';
    try {
      // Kimlik okunamıyor (Neon dışı / ayar yok) → fail-closed, okuma serbest
      await setTimeline(null);
      const unknown = track(createPrismaClient(prodLike('bf_it_tg1'), isolated));
      expect(await errorCode(() => unknown.notFoundLog.count())).toBe('ok');
      expect(await errorCode(() => unknown.notFoundLog.create({ data: { path: '/__it__tg' } }))).toBe(blocked);

      // Production timeline'ı → yazma yok (transaction içi ve ham SQL dahil)
      await setTimeline('58c682eafde9054a81c5ac6719b53a77');
      const prod = track(createPrismaClient(prodLike('bf_it_tg2'), isolated));
      expect(await errorCode(() => prod.notFoundLog.create({ data: { path: '/__it__tg' } }))).toBe(blocked);
      expect(
        await errorCode(() => prod.$transaction(async (tx) => tx.notFoundLog.create({ data: { path: '/__it__tg' } })))
      ).toBe(blocked);
      expect(
        await errorCode(() => prod.$executeRawUnsafe(`INSERT INTO not_found_logs (id, path) VALUES (gen_random_uuid(), '/__it__tg')`))
      ).toBe(blocked);

      // Staging timeline'ı → yazma serbest; beklenen kimlik tanımlıysa yalnız o
      await setTimeline('af449a136ef6e04bb39edfad3298bac9');
      const staging = track(createPrismaClient(prodLike('bf_it_tg3'), isolated));
      expect(await errorCode(() => staging.notFoundLog.create({ data: { path: '/__it__tg' } }))).toBe('ok');
      const wrong = track(
        createPrismaClient(prodLike('bf_it_tg4'), { ...isolated, PREVIEW_EXPECTED_DB_TIMELINE: 'baska-bir-timeline' })
      );
      expect(await errorCode(() => wrong.notFoundLog.create({ data: { path: '/__it__tg' } }))).toBe(blocked);
    } finally {
      await setTimeline(null);
    }
    expect(await admin.notFoundLog.count({ where: { path: '/__it__tg' } })).toBe(1);
  }, 20_000);
});
