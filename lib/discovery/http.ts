import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Keşif motoru için güvenli HTTP katmanı (GÖREV 06.2).
 *
 * Bir kaynak çalışması `runWithSourceContext` içinde yürür; bu bağlamda
 * yapılan her `discoveryFetch` çağrısı:
 *   - yalnızca https ve kaynağın izinli alan adlarına gider (SSRF / sahte alan adı koruması),
 *   - yönlendirmeleri elle izler ve her adımda alan adını yeniden doğrular,
 *   - istek başı zaman aşımı + kaynak toplam süre bütçesi (deadline) uygular,
 *   - 429/5xx için sınırlı yeniden deneme + üstel bekleme yapar,
 *   - kaynak başı istek sayısını sınırlar,
 *   - hataları sınıflandırıp sağlık sayaçlarına yazar.
 * Bağlam dışında (ör. eski çağıranlar) yalnızca https + zaman aşımı uygulanır.
 */

export type FetchErrorKind =
  | 'timeout'
  | 'deadline'
  | 'rate_limited'
  | 'blocked'
  | 'http_error'
  | 'network'
  | 'host_not_allowed'
  | 'request_cap'
  | 'cancelled';

export class DiscoveryFetchError extends Error {
  constructor(
    public readonly kind: FetchErrorKind,
    message: string,
    public readonly status?: number
  ) {
    super(message);
    this.name = 'DiscoveryFetchError';
  }
}

export interface SourceHttpHealth {
  requests: number;
  ok: number;
  retries: number;
  errors: Partial<Record<FetchErrorKind, number>>;
}

export interface SourceContext {
  sourceId: string;
  allowedHosts: readonly string[];
  /** Mutlak bitiş zamanı (ms epoch) */
  deadline: number;
  requestTimeoutMs: number;
  maxRequests: number;
  maxRetries: number;
  signal?: AbortSignal;
  health: SourceHttpHealth;
}

const storage = new AsyncLocalStorage<SourceContext>();

export function getSourceContext(): SourceContext | undefined {
  return storage.getStore();
}

export function createSourceContext(
  input: Omit<SourceContext, 'health'> & { health?: SourceHttpHealth }
): SourceContext {
  return { ...input, health: input.health ?? { requests: 0, ok: 0, retries: 0, errors: {} } };
}

export function runWithSourceContext<T>(ctx: SourceContext, fn: () => Promise<T>): Promise<T> {
  return storage.run(ctx, fn);
}

/** Bağlamın süresi veya iptali dolduysa true — döngüler erken çıkmak için kullanır */
export function isSourceBudgetExhausted(): boolean {
  const ctx = getSourceContext();
  if (!ctx) return false;
  return Date.now() >= ctx.deadline || !!ctx.signal?.aborted || ctx.health.requests >= ctx.maxRequests;
}

const PRIVATE_HOST =
  /^(localhost|.*\.local|.*\.internal|0\.0\.0\.0|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?|\[?f[cd][0-9a-f]{2}:)/i;

/** Tam eşleşme veya alt alan adı; "bubilet.com.tr.evil.com" / "evilbubilet.com.tr" eşleşmez */
export function hostAllowed(hostname: string, allowed: readonly string[]): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  if (PRIVATE_HOST.test(h) || /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(':')) return false;
  return allowed.some((d) => h === d || h.endsWith(`.${d}`));
}

export function assertSafeUrl(raw: string, allowed: readonly string[] | null): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new DiscoveryFetchError('host_not_allowed', `Geçersiz URL: ${raw.slice(0, 120)}`);
  }
  if (url.protocol !== 'https:') {
    throw new DiscoveryFetchError('host_not_allowed', `Yalnızca https: ${url.protocol}`);
  }
  if (url.username || url.password) {
    throw new DiscoveryFetchError('host_not_allowed', 'Kimlik bilgisi içeren URL reddedildi');
  }
  if (allowed && !hostAllowed(url.hostname, allowed)) {
    throw new DiscoveryFetchError('host_not_allowed', `İzinsiz alan adı: ${url.hostname}`);
  }
  if (!allowed && PRIVATE_HOST.test(url.hostname)) {
    throw new DiscoveryFetchError('host_not_allowed', `Özel ağ adresi: ${url.hostname}`);
  }
  return url;
}

function record(ctx: SourceContext | undefined, kind: FetchErrorKind) {
  if (!ctx) return;
  ctx.health.errors[kind] = (ctx.health.errors[kind] ?? 0) + 1;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      resolve();
    }, { once: true });
  });

export interface DiscoveryFetchOptions extends Omit<RequestInit, 'redirect' | 'signal'> {
  timeoutMs?: number;
  maxRedirects?: number;
}

/**
 * Güvenli fetch. Başarısız durumda `DiscoveryFetchError` fırlatır.
 * Sağlık sayaçları bağlamdaki `health` nesnesine yazılır.
 */
export async function discoveryFetch(rawUrl: string, options: DiscoveryFetchOptions = {}): Promise<Response> {
  const ctx = getSourceContext();
  const { timeoutMs, maxRedirects = 5, ...init } = options;
  const allowed = ctx?.allowedHosts ?? null;
  const maxRetries = ctx?.maxRetries ?? 0;

  let attempt = 0;
  for (;;) {
    if (ctx) {
      if (ctx.signal?.aborted) {
        record(ctx, 'cancelled');
        throw new DiscoveryFetchError('cancelled', 'Çalışma iptal edildi');
      }
      if (Date.now() >= ctx.deadline) {
        record(ctx, 'deadline');
        throw new DiscoveryFetchError('deadline', `${ctx.sourceId}: süre bütçesi doldu`);
      }
      if (ctx.health.requests >= ctx.maxRequests) {
        record(ctx, 'request_cap');
        throw new DiscoveryFetchError('request_cap', `${ctx.sourceId}: istek sınırı (${ctx.maxRequests})`);
      }
      ctx.health.requests++;
    }

    const perRequest = timeoutMs ?? ctx?.requestTimeoutMs ?? 20_000;
    const remaining = ctx ? Math.max(1, ctx.deadline - Date.now()) : perRequest;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(perRequest, remaining));
    const onAbort = () => controller.abort();
    ctx?.signal?.addEventListener('abort', onAbort, { once: true });

    try {
      let url = assertSafeUrl(rawUrl, allowed);
      let res: Response | null = null;
      for (let hop = 0; hop <= maxRedirects; hop++) {
        res = await fetch(url, { ...init, redirect: 'manual', signal: controller.signal });
        if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
          // Her yönlendirme adımı aynı izin listesiyle doğrulanır (açık yönlendirme / SSRF)
          url = assertSafeUrl(new URL(res.headers.get('location')!, url).href, allowed);
          continue;
        }
        break;
      }
      if (!res || (res.status >= 300 && res.status < 400)) {
        record(ctx, 'http_error');
        throw new DiscoveryFetchError('http_error', `Çok fazla yönlendirme: ${rawUrl}`);
      }
      if (res.status === 429 || res.status >= 500) {
        const kind: FetchErrorKind = res.status === 429 ? 'rate_limited' : 'http_error';
        if (attempt < maxRetries && (!ctx || Date.now() < ctx.deadline)) {
          attempt++;
          if (ctx) ctx.health.retries++;
          const retryAfter = Number(res.headers.get('retry-after'));
          const backoff = Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter * 1000, 10_000)
            : Math.min(500 * 2 ** attempt, 8_000);
          await sleep(backoff, ctx?.signal);
          continue;
        }
        record(ctx, kind);
        throw new DiscoveryFetchError(kind, `HTTP ${res.status} for ${url.href}`, res.status);
      }
      if (res.status === 401 || res.status === 403) {
        // Erişim kontrolü / bot koruması: AŞILMAZ, kaynak BLOCKED sayılır
        record(ctx, 'blocked');
        throw new DiscoveryFetchError('blocked', `Erişim engellendi (HTTP ${res.status}): ${url.hostname}`, res.status);
      }
      if (!res.ok) {
        record(ctx, 'http_error');
        throw new DiscoveryFetchError('http_error', `HTTP ${res.status} for ${url.href}`, res.status);
      }
      if (ctx) ctx.health.ok++;
      return res;
    } catch (e) {
      if (e instanceof DiscoveryFetchError) throw e;
      if (controller.signal.aborted) {
        if (ctx?.signal?.aborted) {
          record(ctx, 'cancelled');
          throw new DiscoveryFetchError('cancelled', 'Çalışma iptal edildi');
        }
        const kind: FetchErrorKind = ctx && Date.now() >= ctx.deadline ? 'deadline' : 'timeout';
        record(ctx, kind);
        throw new DiscoveryFetchError(kind, `Zaman aşımı: ${rawUrl.slice(0, 120)}`);
      }
      record(ctx, 'network');
      throw new DiscoveryFetchError('network', e instanceof Error ? e.message : String(e));
    } finally {
      clearTimeout(timer);
      ctx?.signal?.removeEventListener('abort', onAbort);
    }
  }
}

/**
 * Sınırlı eşzamanlılıkla eşleme (sınırsız Promise.all yerine).
 * Bütçe dolunca kalan öğeler işlenmez; `skipped` sayısı döner.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<{ results: (R | undefined)[]; skipped: number }> {
  const results: (R | undefined)[] = new Array(items.length);
  let next = 0;
  let skipped = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      if (isSourceBudgetExhausted()) {
        skipped++;
        continue;
      }
      results[i] = await fn(items[i]!, i);
    }
  });
  await Promise.all(workers);
  return { results, skipped };
}
