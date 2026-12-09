/**
 * GÖREV 07.2 — DNS rebinding'e dayanıklı, IP sabitlemeli (pinned) sunucu tarafı HTTPS istemcisi.
 *
 * Sorun: "önce DNS'i doğrula, sonra fetch et" yaklaşımında fetch adı ikinci kez çözer; kötü
 * niyetli bir DNS sunucusu ilk yanıtta herkese açık, ikincide iç ağ/metadata adresi
 * döndürebilir (DNS rebinding, TOCTOU).
 *
 * Çözüm (OWASP SSRF Prevention Cheat Sheet):
 *  - Yalnızca https, yalnızca 443, kimlik bilgisi içeren URL yok.
 *  - İsteğe bağlı ana bilgisayar izin listesi (kaynak bazlı) — her yönlendirme adımında.
 *  - Bağlantının kullandığı `lookup` bizim fonksiyonumuzdur: ad bir kez çözülür, TÜM adresler
 *    doğrulanır (biri bile özel/ayrılmış ise reddedilir) ve soket yalnızca doğrulanan IP'ye
 *    bağlanır. İkinci bir çözümleme olmadığı için rebinding penceresi yoktur.
 *  - TLS doğrulaması açık kalır: sertifika, IP'ye değil URL'deki ana bilgisayar adına (SNI) göre
 *    doğrulanır. `rejectUnauthorized` hiçbir koşulda kapatılmaz.
 *  - Yönlendirmeler elle izlenir (en çok 3) ve her adım baştan doğrulanır.
 *  - Toplam zaman aşımı, akışta boyut sınırı (açılmış/decompressed gövde üzerinden — zip bombası),
 *    içerik türü kontrolü.
 *  - Sabitleme yapılamıyorsa (ör. lookup çağrılmadan bağlanılırsa) istek başarısız sayılır.
 */
import https from 'node:https';
import type { IncomingHttpHeaders, IncomingMessage } from 'node:http';
import dns from 'node:dns';
import { BlockList, isIP } from 'node:net';
import zlib from 'node:zlib';
import type { Readable } from 'node:stream';
import { logSsrfEvent, type SsrfLogContext } from '@/lib/security/ssrf-log';

export class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

// ---------------------------------------------------------------------------
// Adres sınıflandırması (IANA özel amaçlı adres kayıtları)
// ---------------------------------------------------------------------------

const BLOCKED_V4: Array<[string, number]> = [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // özel
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local (bulut metadata 169.254.169.254 dahil)
  ['172.16.0.0', 12], // özel
  ['192.0.0.0', 24], // IETF protokol atamaları
  ['192.0.2.0', 24], // TEST-NET-1
  ['192.88.99.0', 24], // 6to4 relay anycast
  ['192.168.0.0', 16], // özel
  ['198.18.0.0', 15], // kıyaslama
  ['198.51.100.0', 24], // TEST-NET-2
  ['203.0.113.0', 24], // TEST-NET-3
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4] // ayrılmış + 255.255.255.255
];

// IPv6: yalnızca küresel unicast (2000::/3) kabul edilir; içindeki özel amaçlı bloklar da reddedilir.
// ::1, ::, IPv4-eşlemeli (::ffff:0:0/96), fc00::/7 (fd00:ec2::254 metadata dahil), fe80::/10,
// ff00::/8, 64:ff9b::/96 (NAT64) zaten 2000::/3 dışındadır.
const BLOCKED_V6_IN_GLOBAL: Array<[string, number]> = [
  ['2001::', 23], // IETF protokol atamaları (Teredo 2001::/32 dahil)
  ['2001:db8::', 32], // dokümantasyon
  ['2002::', 16], // 6to4 — gömülü IPv4 iç ağ olabilir
  ['3fff::', 20] // dokümantasyon (RFC 9637)
];

const v4Blocked = new BlockList();
for (const [net, prefix] of BLOCKED_V4) v4Blocked.addSubnet(net, prefix, 'ipv4');
const v6Global = new BlockList();
v6Global.addSubnet('2000::', 3, 'ipv6');
const v6Blocked = new BlockList();
for (const [net, prefix] of BLOCKED_V6_IN_GLOBAL) v6Blocked.addSubnet(net, prefix, 'ipv6');

/** IP adresi sunucu tarafı istek için yasak mı? Bilinmeyen/biçimsiz değer → yasak (fail-closed). */
export function isBlockedAddress(ip: string): boolean {
  const value = ip.trim().replace(/^\[|\]$/g, '').split('%')[0];
  const family = isIP(value);
  if (family === 4) return v4Blocked.check(value, 'ipv4');
  if (family === 6) {
    if (!v6Global.check(value, 'ipv6')) return true;
    return v6Blocked.check(value, 'ipv6');
  }
  return true;
}

// ---------------------------------------------------------------------------
// Ana bilgisayar izin listesi
// ---------------------------------------------------------------------------

function normalizeHost(host: string): string {
  return host.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
}

/**
 * Kaynağın kayıtlı adresinden izin listesi: ana bilgisayarın kendisi ve alt alan adları;
 * `www.` ile başlıyorsa çıplak alan adı da (www.x.com → x.com, *.x.com).
 */
export function hostAllowlistFor(rawUrl: string, extra: string[] = []): string[] {
  const out = new Set<string>();
  try {
    const host = normalizeHost(new URL(rawUrl).hostname);
    out.add(host);
    if (host.startsWith('www.')) out.add(host.slice(4));
  } catch {
    /* geçersiz URL → boş liste: hiçbir şeye izin verilmez */
  }
  for (const h of extra) if (h.trim()) out.add(normalizeHost(h));
  return [...out];
}

export function isHostAllowed(hostname: string, allowed: string[]): boolean {
  const host = normalizeHost(hostname);
  return allowed.some((a) => host === a || host.endsWith(`.${a}`));
}

// ---------------------------------------------------------------------------
// Sabitlenmiş DNS çözümlemesi
// ---------------------------------------------------------------------------

export type ResolvedAddress = { address: string; family: number };
export type Resolver = (hostname: string) => Promise<ResolvedAddress[]>;

const systemResolver: Resolver = (hostname) =>
  dns.promises.lookup(hostname, { all: true, verbatim: true }) as Promise<ResolvedAddress[]>;

/** Çözümle + TÜM sonuçları doğrula; ilk doğrulanmış adresi döndür. */
export async function resolvePinnedAddress(hostname: string, resolver: Resolver = systemResolver): Promise<ResolvedAddress> {
  const host = normalizeHost(hostname);
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) {
    throw new SsrfBlockedError('İç ağ adresi reddedildi');
  }
  const literal = isIP(host);
  const addrs = literal ? [{ address: host, family: literal }] : await resolver(host);
  if (!addrs.length) throw new SsrfBlockedError('DNS sonucu yok');
  for (const a of addrs) {
    if (isBlockedAddress(a.address)) throw new SsrfBlockedError('İç ağ / ayrılmış adres reddedildi');
  }
  const chosen = addrs[0];
  return { address: chosen.address, family: isIP(chosen.address) || chosen.family };
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address?: string | dns.LookupAddress[], family?: number) => void;

/** Node `lookup` imzası: bağlantı yalnızca doğrulanan IP'ye kurulur. */
export function createPinnedLookup(resolver: Resolver, onPinned: (addr: ResolvedAddress) => void) {
  return (hostname: string, options: unknown, callback?: LookupCallback) => {
    const cb = (typeof options === 'function' ? options : callback) as LookupCallback;
    const wantsAll = typeof options === 'object' && options !== null && (options as { all?: boolean }).all === true;
    resolvePinnedAddress(hostname, resolver).then(
      (addr) => {
        onPinned(addr);
        if (wantsAll) cb(null, [{ address: addr.address, family: addr.family }]);
        else cb(null, addr.address, addr.family);
      },
      (err: Error) => cb(err as NodeJS.ErrnoException)
    );
  };
}

// ---------------------------------------------------------------------------
// İstek
// ---------------------------------------------------------------------------

export type PinnedFetchOptions = {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  headers?: Record<string, string>;
  /** Verilirse her adımda ana bilgisayar bu listede olmalı (kaynak bazlı izin listesi). */
  allowedHosts?: string[];
  /** Her adımda ek URL doğrulaması (ör. sabit görsel host listesi). */
  validateUrl?: (url: URL) => void;
  /** 2xx yanıtın içerik türü kabul edilebilir mi? (boş tür ayrıca değerlendirilir) */
  acceptContentType?: (type: string) => boolean;
  /** Test/özel çözümleyici. */
  resolver?: Resolver;
  /** Test için taşıma katmanı (varsayılan https.request). */
  transport?: typeof https.request;
  /** Yapılandırılmış red/hata logu bağlamı (GÖREV 08.2 §13). Kişisel veri içermemeli. */
  log?: SsrfLogContext;
};

export type PinnedResponse = {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
  url: string;
  contentType: string;
  remoteAddress: string;
};

function assertUrlShape(url: URL, opts: PinnedFetchOptions): void {
  if (url.protocol !== 'https:') throw new SsrfBlockedError('Yalnızca https adresler');
  if (url.username || url.password) throw new SsrfBlockedError('Kimlik bilgisi içeren adres reddedildi');
  if (url.port && url.port !== '443') throw new SsrfBlockedError('Yalnızca 443 portu');
  if (opts.allowedHosts && !isHostAllowed(url.hostname, opts.allowedHosts)) {
    throw new SsrfBlockedError(`Ana bilgisayar izin listesinde değil: ${url.hostname}`);
  }
  opts.validateUrl?.(url);
}

function decodedStream(res: IncomingMessage): Readable {
  const enc = String(res.headers['content-encoding'] ?? '').trim().toLowerCase();
  if (!enc || enc === 'identity') return res;
  if (enc === 'gzip' || enc === 'x-gzip') return res.pipe(zlib.createGunzip());
  if (enc === 'deflate') return res.pipe(zlib.createInflate());
  if (enc === 'br') return res.pipe(zlib.createBrotliDecompress());
  throw new Error(`Desteklenmeyen içerik kodlaması: ${enc}`);
}

function requestOnce(url: URL, opts: PinnedFetchOptions, deadline: number, maxBytes: number): Promise<PinnedResponse> {
  const transport = opts.transport ?? https.request;
  const resolver = opts.resolver ?? systemResolver;
  // IP literalinde Node `lookup` çağırmaz ve doğrudan bağlanır: literal, istek
  // GÖNDERİLMEDEN burada doğrulanır ve sabitlenir (kör SSRF'yi önler).
  const literalHost = normalizeHost(url.hostname);
  const literalFamily = isIP(literalHost);
  if (literalFamily && isBlockedAddress(literalHost)) {
    return Promise.reject(new SsrfBlockedError(`İç ağ / ayrılmış adres reddedildi: ${literalHost}`));
  }
  return new Promise<PinnedResponse>((resolve, reject) => {
    let pinned: ResolvedAddress | null = literalFamily ? { address: literalHost, family: literalFamily } : null;
    let settled = false;
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      req.destroy();
      reject(err instanceof Error ? err : new Error(String(err)));
    };
    const remaining = Math.max(deadline - Date.now(), 1);
    const req = transport(
      url,
      {
        method: 'GET',
        agent: false, // bağlantı havuzu yok: her istek kendi sabitlenmiş soketini kurar
        lookup: createPinnedLookup(resolver, (addr) => {
          pinned = addr;
        }) as never,
        rejectUnauthorized: true,
        servername: isIP(normalizeHost(url.hostname)) ? undefined : normalizeHost(url.hostname),
        headers: { 'accept-encoding': 'gzip, deflate, br', ...(opts.headers ?? {}) }
      },
      (res) => {
        // Fail-closed: soket sabitlenmiş IP'ye bağlanmadıysa yanıtı kullanma.
        const remote = res.socket?.remoteAddress ?? null;
        if (!pinned || (remote && remote.replace(/^::ffff:/, '') !== pinned.address.replace(/^::ffff:/, ''))) {
          res.resume();
          fail(new SsrfBlockedError('IP sabitleme doğrulanamadı'));
          return;
        }
        const status = res.statusCode ?? 0;
        const contentType = String(res.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
        const base = { status, headers: res.headers, url: url.toString(), contentType, remoteAddress: pinned.address };
        if (status >= 300 && status < 400) {
          res.resume();
          settled = true;
          clearTimeout(timer);
          resolve({ ...base, body: Buffer.alloc(0) });
          return;
        }
        if (status >= 200 && status < 300 && opts.acceptContentType && contentType && !opts.acceptContentType(contentType)) {
          res.resume();
          fail(new Error(`Beklenmeyen içerik türü: ${contentType}`));
          return;
        }
        const declared = Number(res.headers['content-length'] ?? '0');
        if (declared > maxBytes) {
          res.resume();
          fail(new Error('Yanıt çok büyük'));
          return;
        }
        let stream: Readable;
        try {
          stream = decodedStream(res);
        } catch (err) {
          res.resume();
          fail(err);
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        stream.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > maxBytes) {
            stream.destroy();
            fail(new Error('Yanıt çok büyük'));
            return;
          }
          chunks.push(chunk);
        });
        stream.on('error', fail);
        res.on('error', fail);
        stream.on('end', () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({ ...base, body: Buffer.concat(chunks) });
        });
      }
    );
    const timer = setTimeout(() => fail(new Error('Zaman aşımı')), remaining);
    req.on('error', fail);
    req.end();
  });
}

/**
 * Sabitlenmiş GET. 2xx olmayan son yanıt da döner (çağıran `status`'u kontrol eder);
 * yönlendirmeler izlenir ve her adım baştan doğrulanır.
 */
export async function pinnedFetch(raw: string, opts: PinnedFetchOptions = {}): Promise<PinnedResponse> {
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const state: { url: URL | string; hop: number } = { url: raw, hop: 0 };
  try {
    return await pinnedFetchInner(raw, opts, timeoutMs, state);
  } catch (err) {
    // Yalnızca gözlem: karar değişmez, hata aynen yeniden atılır.
    logSsrfEvent(err, { url: state.url, redirectCount: state.hop, timeoutMs, context: opts.log });
    throw err;
  }
}

async function pinnedFetchInner(
  raw: string,
  opts: PinnedFetchOptions,
  timeoutMs: number,
  state: { url: URL | string; hop: number }
): Promise<PinnedResponse> {
  const maxRedirects = Math.min(Math.max(opts.maxRedirects ?? 3, 0), 5);
  const maxBytes = opts.maxBytes ?? 2_000_000;
  const deadline = Date.now() + timeoutMs;
  let current: URL;
  try {
    current = new URL(raw);
  } catch {
    throw new SsrfBlockedError('Geçersiz adres');
  }
  for (let hop = 0; hop <= maxRedirects; hop++) {
    state.url = current;
    state.hop = hop;
    assertUrlShape(current, opts);
    const res = await requestOnce(current, opts, deadline, maxBytes);
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.location;
      if (!location) throw new Error('Geçersiz yönlendirme');
      current = new URL(Array.isArray(location) ? location[0] : location, current);
      continue;
    }
    return res;
  }
  state.hop = maxRedirects + 1;
  throw new Error('Çok fazla yönlendirme');
}
