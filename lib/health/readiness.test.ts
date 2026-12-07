import { describe, expect, it, vi } from 'vitest';
import { createReadinessCheck } from './readiness';

describe('createReadinessCheck', () => {
  it('başarılı sonda → ready; TTL içinde tekrar sorgu yok', async () => {
    let t = 0;
    const probe = vi.fn().mockResolvedValue(1);
    const check = createReadinessCheck(probe, { now: () => t, ttlMs: 10_000 });
    expect(await check()).toMatchObject({ ready: true, database: 'ok' });
    t = 9_999;
    await check();
    expect(probe).toHaveBeenCalledTimes(1);
    t = 10_001;
    await check();
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it('eşzamanlı 100 istek tek sonda kullanır', async () => {
    const probe = vi.fn(() => new Promise((r) => setTimeout(r, 20)));
    const check = createReadinessCheck(probe);
    await Promise.all(Array.from({ length: 100 }, () => check()));
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('DB hatası → not ready; yalnızca kod loglanır, mesaj/adres loglanmaz', async () => {
    const log = vi.fn();
    const err = Object.assign(new Error('Can’t reach database server at secret-host:5432'), { code: 'P1001' });
    const check = createReadinessCheck(() => Promise.reject(err), { log });
    expect(await check()).toMatchObject({ ready: false, database: 'fail' });
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ code: 'P1001' }));
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret-host');
  });

  it('asılı kalan sorgu zaman aşımında fail döner', async () => {
    const check = createReadinessCheck(() => new Promise(() => {}), { timeoutMs: 30, log: () => {} });
    const started = Date.now();
    expect(await check()).toMatchObject({ ready: false });
    expect(Date.now() - started).toBeLessThan(500);
  });
});
