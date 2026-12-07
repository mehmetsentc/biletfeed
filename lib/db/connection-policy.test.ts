import { describe, expect, it, vi } from 'vitest';
import {
  buildDatasourceUrl,
  describePoolParams,
  healConnectionPool,
  isNeonPoolerHost,
  isConnectionError,
  runWithConnectionPolicy,
  shouldRetryRead,
  singleFlight
} from './connection-policy';

function prismaError(code: string) {
  return Object.assign(new Error(`prisma ${code}`), { code });
}

const noSleep = () => Promise.resolve();

describe('buildDatasourceUrl', () => {
  it('eksik max_idle_connection_lifetime parametresini ekler', () => {
    const out = buildDatasourceUrl('postgresql://u:p@ep-x-pooler.eu.aws.neon.tech/db?sslmode=require');
    const url = new URL(out!);
    expect(url.searchParams.get('max_idle_connection_lifetime')).toBe('60');
    expect(url.searchParams.get('sslmode')).toBe('require');
    expect(url.hostname).toBe('ep-x-pooler.eu.aws.neon.tech');
  });

  it('Neon pooler adresine pgbouncer=true ekler', () => {
    const out = buildDatasourceUrl('postgresql://u:p@ep-x-pooler.eu-central-1.aws.neon.tech/db?sslmode=require');
    expect(new URL(out!).searchParams.get('pgbouncer')).toBe('true');
  });

  it('doğrudan (non-pooler) adrese de pgbouncer=true ekler (ölü bağlantı tahliyesi)', () => {
    expect(new URL(buildDatasourceUrl('postgresql://u:p@ep-x.eu-central-1.aws.neon.tech/db')!).searchParams.get('pgbouncer')).toBe('true');
    expect(new URL(buildDatasourceUrl('postgresql://u:p@localhost:5432/db')!).searchParams.get('pgbouncer')).toBe('true');
  });

  it('isNeonPoolerHost pooler adresini tanır', () => {
    expect(isNeonPoolerHost('ep-x-pooler.eu-central-1.aws.neon.tech')).toBe(true);
    expect(isNeonPoolerHost('ep-x.eu-central-1.aws.neon.tech')).toBe(false);
  });

  it('ortamda açıkça verilmiş pgbouncer değerini ezmez', () => {
    const out = buildDatasourceUrl('postgresql://u:p@ep-x-pooler.neon.tech/db?pgbouncer=false');
    expect(new URL(out!).searchParams.get('pgbouncer')).toBe('false');
  });

  it('ortamda verilmiş değeri ezmez', () => {
    const out = buildDatasourceUrl('postgresql://u:p@h/db?max_idle_connection_lifetime=30');
    expect(new URL(out!).searchParams.get('max_idle_connection_lifetime')).toBe('30');
  });

  it('connection_limit / pool_timeout değerlerine dokunmaz (gizlemek yok)', () => {
    const out = buildDatasourceUrl('postgresql://u:p@h/db');
    const url = new URL(out!);
    expect(url.searchParams.has('connection_limit')).toBe(false);
    expect(url.searchParams.has('pool_timeout')).toBe(false);
  });

  it('kodlanmış parola karakterlerini korur', () => {
    const out = buildDatasourceUrl('postgresql://user:p%40ss%2Fw@h:5432/db');
    const url = new URL(out!);
    expect(url.password).toBe('p%40ss%2Fw');
    expect(url.port).toBe('5432');
  });

  it('tanımsız, geçersiz veya postgres dışı URL’yi olduğu gibi döndürür', () => {
    expect(buildDatasourceUrl(undefined)).toBeUndefined();
    expect(buildDatasourceUrl('not a url')).toBe('not a url');
    expect(buildDatasourceUrl('mysql://u:p@h/db')).toBe('mysql://u:p@h/db');
  });
});

describe('describePoolParams', () => {
  it('parola/kullanıcı içermez', () => {
    const d = describePoolParams('postgresql://user:secret@ep-a-pooler.neon.tech/db?connection_limit=5');
    expect(JSON.stringify(d)).not.toContain('secret');
    expect(JSON.stringify(d)).not.toContain('user');
    expect(d).toEqual({ pooler: 'true', connection_limit: '5' });
  });
});

describe('shouldRetryRead', () => {
  it('okuma + P1017 → yeniden dene; P1001 (ulaşılamıyor) → deneme', () => {
    expect(shouldRetryRead('findMany', prismaError('P1017'))).toBe(true);
    expect(shouldRetryRead('groupBy', prismaError('P1001'))).toBe(false);
  });

  it('yazma işlemleri asla yeniden denenmez', () => {
    for (const op of ['create', 'createMany', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany']) {
      expect(shouldRetryRead(op, prismaError('P1017'))).toBe(false);
    }
  });

  it('P2024 (havuz dolu) yeniden denenmez', () => {
    expect(shouldRetryRead('findMany', prismaError('P2024'))).toBe(false);
  });

  it('bağlantı dışı hatalar yeniden denenmez', () => {
    expect(shouldRetryRead('findMany', prismaError('P2002'))).toBe(false);
    expect(shouldRetryRead('findMany', new Error('x'))).toBe(false);
  });
});

describe('isConnectionError', () => {
  it('bağlantı kodlarını tanır', () => {
    expect(isConnectionError(prismaError('P2024'))).toBe(true);
    expect(isConnectionError(prismaError('P1017'))).toBe(true);
    expect(isConnectionError(prismaError('P2025'))).toBe(false);
    expect(isConnectionError(null)).toBe(false);
  });
});

describe('runWithConnectionPolicy', () => {
  it('kopan bağlantıdan sonra okumayı bir kez yeniden dener ve kurtarır', async () => {
    const execute = vi
      .fn()
      .mockRejectedValueOnce(prismaError('P1017'))
      .mockResolvedValueOnce(['ok']);
    const log = vi.fn();
    const result = await runWithConnectionPolicy(
      { model: 'Event', operation: 'findMany' },
      execute,
      { log, sleep: noSleep }
    );
    expect(result).toEqual(['ok']);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ code: 'P1017', retry: true }));
  });

  it('yazma işlemini (sipariş/bilet) ikinci kez çalıştırmaz', async () => {
    const execute = vi.fn().mockRejectedValue(prismaError('P1017'));
    await expect(
      runWithConnectionPolicy({ model: 'Order', operation: 'create' }, execute, {
        log: vi.fn(),
        sleep: noSleep
      })
    ).rejects.toMatchObject({ code: 'P1017' });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('en fazla bir kez dener; ikinci hata yukarı fırlatılır ve loglanır', async () => {
    const execute = vi.fn().mockRejectedValue(prismaError('P1017'));
    const log = vi.fn();
    await expect(
      runWithConnectionPolicy({ model: 'Event', operation: 'findFirst' }, execute, {
        log,
        sleep: noSleep
      })
    ).rejects.toMatchObject({ code: 'P1017' });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenLastCalledWith(expect.objectContaining({ retryFailed: true }));
  });

  it('P2024’ü loglar ama yeniden denemez', async () => {
    const execute = vi.fn().mockRejectedValue(prismaError('P2024'));
    const log = vi.fn();
    await expect(
      runWithConnectionPolicy({ model: 'FeedView', operation: 'findMany' }, execute, {
        log,
        sleep: noSleep
      })
    ).rejects.toMatchObject({ code: 'P2024' });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ code: 'P2024', retry: false }));
  });

  it('bağlantı dışı hataları loglamadan aynen fırlatır', async () => {
    const execute = vi.fn().mockRejectedValue(prismaError('P2002'));
    const log = vi.fn();
    await expect(
      runWithConnectionPolicy({ model: 'Order', operation: 'findMany' }, execute, {
        log,
        sleep: noSleep
      })
    ).rejects.toMatchObject({ code: 'P2002' });
    expect(log).not.toHaveBeenCalled();
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('eşzamanlı okumalar bağımsız kurtarılır (her biri en fazla 2 çağrı)', async () => {
    const executes = Array.from({ length: 10 }, (_, i) => {
      let failed = false;
      return vi.fn(() => {
        if (i % 2 === 0 && !failed) {
          failed = true;
          return Promise.reject(prismaError('P1017'));
        }
        return Promise.resolve(i);
      });
    });
    const results = await Promise.all(
      executes.map((execute) =>
        runWithConnectionPolicy({ model: 'Event', operation: 'findMany' }, execute, {
          log: vi.fn(),
          sleep: noSleep
        })
      )
    );
    expect(results).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    executes.forEach((execute, i) => expect(execute).toHaveBeenCalledTimes(i % 2 === 0 ? 2 : 1));
  });
});

describe('healConnectionPool', () => {
  it('ölü bağlantılar bitene kadar sondalar, sonra durur', async () => {
    let dead = 5;
    const probe = vi.fn(() => (dead-- > 0 ? Promise.reject(prismaError('P1017')) : Promise.resolve(1)));
    expect(await healConnectionPool(probe)).toEqual({ probes: 6, healthy: true });
  });

  it('sonda sayısı sınırlıdır (sonsuz döngü yok)', async () => {
    const probe = vi.fn(() => Promise.reject(prismaError('P1017')));
    expect(await healConnectionPool(probe, 3)).toEqual({ probes: 3, healthy: false });
    expect(probe).toHaveBeenCalledTimes(3);
  });

  it('bağlantı kopması dışı hatada hemen durur, fırlatmaz', async () => {
    const probe = vi.fn(() => Promise.reject(prismaError('P2024')));
    expect(await healConnectionPool(probe)).toEqual({ probes: 1, healthy: false });
  });
});

describe('runWithConnectionPolicy + heal', () => {
  it('yazma kopmasında havuzu temizler ama yazmayı tekrar etmez', async () => {
    const execute = vi.fn().mockRejectedValue(prismaError('P1017'));
    const heal = vi.fn().mockResolvedValue({ probes: 3, healthy: true });
    const log = vi.fn();
    await expect(
      runWithConnectionPolicy({ model: 'Ticket', operation: 'create' }, execute, { log, heal, sleep: noSleep })
    ).rejects.toMatchObject({ code: 'P1017' });
    expect(heal).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ retry: false, healProbes: 3 }));
  });

  it('P2024’te havuz temizliği çalışmaz (bağlantılar canlı, sadece meşgul)', async () => {
    const heal = vi.fn();
    await expect(
      runWithConnectionPolicy(
        { model: 'Event', operation: 'findMany' },
        () => Promise.reject(prismaError('P2024')),
        { log: vi.fn(), heal, sleep: noSleep }
      )
    ).rejects.toMatchObject({ code: 'P2024' });
    expect(heal).not.toHaveBeenCalled();
  });
});

describe('singleFlight', () => {
  it('eşzamanlı çağrılar tek yürütmeyi paylaşır; bitince yeniden çalışır', async () => {
    let release!: () => void;
    const fn = vi.fn(() => new Promise<number>((r) => (release = () => r(42))));
    const run = singleFlight(fn);
    const all = Promise.all(Array.from({ length: 50 }, () => run()));
    release();
    expect(await all).toEqual(Array(50).fill(42));
    expect(fn).toHaveBeenCalledTimes(1);
    const again = run();
    release();
    await again;
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('hata durumunda da kilit bırakılır', async () => {
    const fn = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce(1);
    const run = singleFlight(fn);
    await expect(run()).rejects.toThrow('x');
    await expect(run()).resolves.toBe(1);
  });
});

describe('P1001 (DB ulaşılamıyor)', () => {
  it('sonda yapılmaz, okuma yeniden denenmez, hata hemen yüzeye çıkar', async () => {
    const execute = vi.fn().mockRejectedValue(prismaError('P1001'));
    const heal = vi.fn();
    const log = vi.fn();
    await expect(
      runWithConnectionPolicy({ model: 'Event', operation: 'findMany' }, execute, { log, heal, sleep: noSleep })
    ).rejects.toMatchObject({ code: 'P1001' });
    expect(heal).not.toHaveBeenCalled();
    expect(execute).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ code: 'P1001', retry: false }));
  });
});
