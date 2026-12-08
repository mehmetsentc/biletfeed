const PRIVATE_HOST =
  /^(localhost|127\.|10\.|0\.|169\.254\.|::1$|\[::1\])|^(172\.(1[6-9]|2\d|3[01])\.)|^(192\.168\.)/i;

const ALLOWED_HOST_SUFFIXES = [
  'firebasestorage.googleapis.com',
  'storage.googleapis.com',
  'googleusercontent.com',
  'blob.vercel-storage.com',
  'public.blob.vercel-storage.com'
];

function siteHosts(): string[] {
  const hosts: string[] = ['biletfeed.com', 'www.biletfeed.com'];
  for (const raw of [
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.NEXT_PUBLIC_SITE_URL
  ]) {
    if (!raw) continue;
    try {
      hosts.push(new URL(raw).hostname.toLowerCase());
    } catch {
      /* ignore */
    }
  }
  const bucket = (
    process.env.FIREBASE_STORAGE_BUCKET ||
    process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET ||
    ''
  )
    .trim()
    .toLowerCase();
  if (bucket) hosts.push(bucket);
  return hosts;
}

export function isPrivateHostname(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'metadata.google.internal' || host.endsWith('.internal')) {
    return true;
  }
  return PRIVATE_HOST.test(host);
}

export function isAllowedMapImageHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (isPrivateHostname(host)) return false;
  if (siteHosts().includes(host)) return true;
  return ALLOWED_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`)
  );
}

/** Organizatör harita URL’si — SSRF’ye açık iç ağ / metadata adreslerini reddeder */
export function assertSafePublicImageUrl(raw: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('Geçersiz görsel adresi');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Harita görseli yalnızca HTTPS olmalıdır');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Geçersiz görsel adresi');
  }
  if (!isAllowedMapImageHost(parsed.hostname)) {
    throw new Error('Harita görseli bu kaynaktan indirilemez');
  }
  return parsed;
}

export async function fetchAllowedImageAsBase64(
  rawUrl: string,
  options?: { maxBytes?: number; timeoutMs?: number }
): Promise<{ mime: string; data: string }> {
  const url = assertSafePublicImageUrl(rawUrl);
  const maxBytes = options?.maxBytes ?? 8 * 1024 * 1024;
  const timeoutMs = options?.timeoutMs ?? 10_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
      headers: { Accept: 'image/*' }
    });
    const redirected =
      res.status >= 300 &&
      res.status < 400 &&
      res.headers.get('location');
    let finalRes = res;
    if (redirected) {
      const next = assertSafePublicImageUrl(new URL(redirected, url).toString());
      finalRes = await fetch(next, {
        method: 'GET',
        redirect: 'error',
        signal: controller.signal,
        headers: { Accept: 'image/*' }
      });
    }
    if (!finalRes.ok) throw new Error('Harita görseli indirilemedi');
    const buf = Buffer.from(await finalRes.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw new Error('Harita görseli çok büyük');
    }
    const mime =
      finalRes.headers.get('content-type')?.split(';')[0]?.trim() || 'image/jpeg';
    if (!mime.startsWith('image/')) {
      throw new Error('AI için görsel (JPG/PNG/WebP) gerekli — PDF desteklenmez');
    }
    return { mime, data: buf.toString('base64') };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Harita görseli zaman aşımına uğradı');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}


const MAX_REMOTE_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_REDIRECTS = 3;

function isPrivateIp(ip: string): boolean {
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivateIp(v.slice(7));
  if (v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80')) {
    return true;
  }
  return (
    PRIVATE_HOST.test(v) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(v) || // CGNAT
    /^(22[4-9]|2[3-5]\d)\./.test(v) // multicast / reserved
  );
}

/** Sunucu tarafı uzak görsel indirme hedefi güvenli mi? (SSRF) */
async function assertPublicFetchTarget(url: URL): Promise<void> {
  if (url.protocol !== 'https:') throw new Error('Yalnızca https görsel adresleri');
  if (isPrivateHostname(url.hostname)) throw new Error('İç ağ adresi reddedildi');
  const { lookup } = await import('node:dns/promises');
  const addrs = await lookup(url.hostname.replace(/^\[|\]$/g, ''), { all: true });
  if (addrs.length === 0 || addrs.some((a) => isPrivateIp(a.address))) {
    throw new Error('İç ağ adresi reddedildi');
  }
}

/**
 * Herkese açık bir görseli güvenle indir: https, iç ağ / metadata adresleri
 * (DNS çözümlemesi dahil) ve her yönlendirme adımı kontrol edilir, boyut sınırlı.
 */
export async function fetchPublicImageBuffer(
  raw: string,
  init: { timeoutMs?: number; userAgent?: string } = {}
): Promise<Buffer> {
  let current = new URL(raw);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicFetchTarget(current);
    const res = await fetch(current, {
      redirect: 'manual',
      signal: AbortSignal.timeout(init.timeoutMs ?? 12_000),
      headers: init.userAgent ? { 'User-Agent': init.userAgent } : undefined
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error('Geçersiz yönlendirme');
      current = new URL(location, current);
      continue;
    }
    if (!res.ok) throw new Error(`Görsel indirilemedi: ${res.status}`);
    const type = res.headers.get('content-type') ?? '';
    if (type && !type.startsWith('image/')) throw new Error('Görsel değil');
    const declared = Number(res.headers.get('content-length') ?? '0');
    if (declared > MAX_REMOTE_IMAGE_BYTES) throw new Error('Görsel çok büyük');
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_REMOTE_IMAGE_BYTES) throw new Error('Görsel çok büyük');
    return buf;
  }
  throw new Error('Çok fazla yönlendirme');
}


/** Yanıt gövdesini akış halinde okur; sınır aşılırsa okumayı keser (dev yanıt belleği doldurmaz). */
async function readBodyCapped(res: Response, maxBytes: number): Promise<Buffer> {
  const declared = Number(res.headers.get('content-length') ?? '0');
  if (declared > maxBytes) throw new Error('Yanıt çok büyük');
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new Error('Yanıt çok büyük');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/**
 * GÖREV 07.1 — Herkese açık METİN kaynağını (RSS/Atom) güvenle indir:
 * yalnızca https; iç ağ / localhost / metadata adresleri (DNS çözümlemesi dahil)
 * reddedilir; her yönlendirme adımı yeniden doğrulanır (en fazla 3); gövde akış
 * halinde boyut sınırıyla okunur; içerik türü metin/XML olmalıdır.
 *
 * Sınır: DNS kontrolü ile bağlantı arasındaki kısa pencerede (DNS rebinding)
 * çözümleme değişebilir; özel bir dispatcher olmadan tamamen kapatılamaz.
 * Bu nedenle yalnızca admin tarafından kayıtlı ve https kaynaklar çekilir.
 */
export async function fetchPublicText(
  raw: string,
  init: { timeoutMs?: number; userAgent?: string; maxBytes?: number; accept?: RegExp } = {}
): Promise<string> {
  const maxBytes = init.maxBytes ?? 2_000_000;
  const accept = init.accept ?? /^(text\/|application\/(rss\+xml|atom\+xml|xml|rdf\+xml))/i;
  let current = new URL(raw);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (current.username || current.password) throw new Error('Kimlik bilgisi içeren adres reddedildi');
    if (current.protocol !== 'https:') throw new Error('Yalnızca https kaynaklar');
    await assertPublicFetchTarget(current);
    const res = await fetch(current, {
      redirect: 'manual',
      signal: AbortSignal.timeout(init.timeoutMs ?? 10_000),
      headers: { 'User-Agent': init.userAgent ?? 'BiletFeed-Bot/1.0', Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9' }
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error('Geçersiz yönlendirme');
      current = new URL(location, current);
      continue;
    }
    if (!res.ok) throw new Error(`Kaynak yanıtı ${res.status}`);
    const type = (res.headers.get('content-type') ?? '').split(';')[0].trim();
    if (type && !accept.test(type)) throw new Error(`Beklenmeyen içerik türü: ${type}`);
    const buf = await readBodyCapped(res, maxBytes);
    return buf.toString('utf8');
  }
  throw new Error('Çok fazla yönlendirme');
}

/** Kullanıcı/kaynak kaynaklı bağlantı yalnızca http(s) ve kimlik bilgisi içermiyorsa kabul edilir. */
export function safeExternalLink(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password) return null;
    if (isPrivateHostname(u.hostname)) return null;
    return u.toString();
  } catch {
    return null;
  }
}
