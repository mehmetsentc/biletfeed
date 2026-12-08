import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertSafeUrl,
  createSourceContext,
  discoveryFetch,
  DiscoveryFetchError,
  hostAllowed,
  mapWithConcurrency,
  runWithSourceContext
} from '@/lib/discovery/http';
import { runSources, sourceGate, SOURCE_REGISTRY, getSourceById } from '@/lib/discovery/sources';
import type { ScraperAdapter } from '@/lib/scraper/types';

afterEach(() => vi.unstubAllGlobals());

function ctx(over: Partial<Parameters<typeof createSourceContext>[0]> = {}) {
  return createSourceContext({
    sourceId: 't',
    allowedHosts: ['bubilet.com.tr'],
    deadline: Date.now() + 10_000,
    requestTimeoutMs: 1_000,
    maxRequests: 10,
    maxRetries: 2,
    ...over
  });
}

describe('alan adı / SSRF koruması', () => {
  it.each([
    ['www.bubilet.com.tr', true],
    ['bubilet.com.tr', true],
    ['bubilet.com.tr.evil.com', false],
    ['evilbubilet.com.tr', false],
    ['127.0.0.1', false],
    ['localhost', false],
    ['169.254.169.254', false]
  ])('%s → %s', (host, ok) => {
    expect(hostAllowed(host, ['bubilet.com.tr'])).toBe(ok);
  });
  it('http, javascript:, kimlik bilgili URL reddedilir', () => {
    expect(() => assertSafeUrl('http://bubilet.com.tr/x', ['bubilet.com.tr'])).toThrow(DiscoveryFetchError);
    expect(() => assertSafeUrl('javascript:alert(1)', ['bubilet.com.tr'])).toThrow();
    expect(() => assertSafeUrl('https://u:p@bubilet.com.tr/', ['bubilet.com.tr'])).toThrow();
  });
});

describe('discoveryFetch', () => {
  it('izinsiz alan adına yönlendirmeyi izlemez', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 302, headers: { location: 'https://evil.example/x' } })));
    const c = ctx();
    await expect(runWithSourceContext(c, () => discoveryFetch('https://www.bubilet.com.tr/a'))).rejects.toMatchObject({ kind: 'host_not_allowed' });
  });
  it('429 → yeniden dener, sonra başarı', async () => {
    let n = 0;
    vi.stubGlobal('fetch', vi.fn(async () => (++n === 1 ? new Response('', { status: 429, headers: { 'retry-after': '0' } }) : new Response('ok'))));
    const c = ctx();
    const res = await runWithSourceContext(c, () => discoveryFetch('https://www.bubilet.com.tr/a'));
    expect(await res.text()).toBe('ok');
    expect(c.health.retries).toBe(1);
  });
  it('403 → blocked (aşılmaz, yeniden denenmez)', async () => {
    const f = vi.fn(async () => new Response('', { status: 403 }));
    vi.stubGlobal('fetch', f);
    const c = ctx();
    await expect(runWithSourceContext(c, () => discoveryFetch('https://www.bubilet.com.tr/a'))).rejects.toMatchObject({ kind: 'blocked' });
    expect(f).toHaveBeenCalledTimes(1);
    expect(c.health.errors.blocked).toBe(1);
  });
  it('istek sınırı aşılınca request_cap', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('ok')));
    const c = ctx({ maxRequests: 1 });
    await runWithSourceContext(c, async () => {
      await discoveryFetch('https://www.bubilet.com.tr/a');
      await expect(discoveryFetch('https://www.bubilet.com.tr/b')).rejects.toMatchObject({ kind: 'request_cap' });
    });
  });
  it('zaman aşımı sınıflandırılır', async () => {
    vi.stubGlobal('fetch', vi.fn((_u: unknown, init: RequestInit) => new Promise((_, rej) => {
      init.signal?.addEventListener('abort', () => rej(new Error('aborted')));
    })));
    const c = ctx({ requestTimeoutMs: 20, maxRetries: 0 });
    await expect(runWithSourceContext(c, () => discoveryFetch('https://www.bubilet.com.tr/a'))).rejects.toMatchObject({ kind: 'timeout' });
  });
  it('iptal sinyali çalışmayı durdurur', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('ok')));
    const ac = new AbortController();
    ac.abort();
    const c = ctx({ signal: ac.signal });
    await expect(runWithSourceContext(c, () => discoveryFetch('https://www.bubilet.com.tr/a'))).rejects.toMatchObject({ kind: 'cancelled' });
  });
});

describe('mapWithConcurrency', () => {
  it('eşzamanlılığı sınırlar', async () => {
    let active = 0;
    let peak = 0;
    await mapWithConcurrency([...Array(20).keys()], 3, async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 2));
      active--;
    });
    expect(peak).toBeLessThanOrEqual(3);
  });
});

describe('kaynak envanteri ve kapı', () => {
  it('bilinen tüm kaynaklar envanterde', () => {
    const ids = SOURCE_REGISTRY.map((s) => s.id);
    for (const id of ['bubilet', 'biletix', 'biletimo', 'gecce', 'biletino', 'biletinial', 'passo', 'bugece', 'mobilet']) {
      expect(ids).toContain(id);
    }
  });
  it('izin gerektiren kaynak varsayılan olarak çalışmaz', () => {
    expect(sourceGate(getSourceById('bubilet')!, {} as NodeJS.ProcessEnv).runnable).toBe(false);
    // GÖREV 06.3: env listesi izin yerine geçmez
    expect(sourceGate(getSourceById('bubilet')!, { DISCOVERY_SOURCES_ENABLED: 'bubilet' } as unknown as NodeJS.ProcessEnv).runnable).toBe(false);
    expect(sourceGate(getSourceById('izmir-acik-veri')!, { DISCOVERY_SOURCES_ENABLED: 'izmir-acik-veri' } as unknown as NodeJS.ProcessEnv).runnable).toBe(true);
    expect(sourceGate(getSourceById('ticketmaster')!, { DISCOVERY_SOURCES_ENABLED: 'ticketmaster', TICKETMASTER_API_KEY: 'x' } as unknown as NodeJS.ProcessEnv).runnable).toBe(false);
    expect(sourceGate(getSourceById('gecce')!, { DISCOVERY_SOURCES_ENABLED: 'gecce' } as unknown as NodeJS.ProcessEnv).runnable).toBe(false);
  });
});

describe('runSources yalıtım', () => {
  const env = { DISCOVERY_SOURCES_ENABLED: 'izmir-acik-veri,bubilet,passo,biletino' } as unknown as NodeJS.ProcessEnv;
  it('bir kaynağın hatası diğerlerini durdurmaz', async () => {
    const adapters: ScraperAdapter[] = [
      { platform: 'IZMIR_ACIK_VERI', label: 'I', scrapeNewEvents: async () => { throw new Error('patladı'); } },
      { platform: 'IZMIR_ACIK_VERI', label: 'I2', scrapeNewEvents: async () => ({ platform: 'IZMIR_ACIK_VERI', events: [], errors: [], completeness: { listingPlanned: 1, listingOk: 1, listingFailed: 0, detailPlanned: 0, detailOk: 0, detailFallback: 0, truncated: false, complete: true } }) }
    ];
    const { reports, results } = await runSources(adapters, { totalBudgetMs: 5_000, env });
    expect(reports.map((r) => r.outcome)).toEqual(['failed', 'failed']);
    expect(results).toHaveLength(2);
  });
  it('kaynak bütçesi aşan istekleri keser, rapor timeout/partial olur', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('ok')));
    const adapters: ScraperAdapter[] = [{
      platform: 'IZMIR_ACIK_VERI',
      label: 'I',
      scrapeNewEvents: async () => {
        let ok = 0;
        for (let i = 0; i < 120; i++) {
          try { await discoveryFetch('https://openapi.izmir.bel.tr/x'); ok++; } catch { break; }
        }
        return { platform: 'IZMIR_ACIK_VERI', events: [], errors: [`${ok}`], completeness: { listingPlanned: 120, listingOk: ok, listingFailed: 120 - ok, detailPlanned: 0, detailOk: 0, detailFallback: 0, truncated: false, complete: ok === 120 } };
      }
    }];
    const { reports } = await runSources(adapters, { totalBudgetMs: 5_000, env });
    expect(reports[0]!.http.requests).toBe(80); // izmir maxRequests
    expect(reports[0]!.completeness?.complete).toBe(false);
  });
  it('izinsiz kaynak skipped olarak raporlanır', async () => {
    const adapters: ScraperAdapter[] = [{ platform: 'BUBILET', label: 'B', scrapeNewEvents: vi.fn() }];
    const { reports } = await runSources(adapters, { totalBudgetMs: 5_000, env: {} as NodeJS.ProcessEnv });
    expect(reports[0]!.outcome).toBe('skipped');
    expect(adapters[0]!.scrapeNewEvents).not.toHaveBeenCalled();
  });
});
