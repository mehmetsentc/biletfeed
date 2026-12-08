# SSRF ve DNS rebinding koruması (GÖREV 07.2)

Modül: `lib/security/pinned-fetch.ts` · Testler: `lib/security/pinned-fetch.test.ts`

## Neden

07.1'deki yaklaşım "önce `dns.lookup` ile kontrol et, sonra `fetch` et" idi. Bu yaklaşımda `fetch` adı **ikinci kez** çözüyordu. Saldırganın kontrol ettiği bir DNS sunucusu (düşük TTL) ilk yanıtta herkese açık bir adres, ikinci yanıtta `169.254.169.254` veya `10.x` döndürebilir. Bu DNS rebinding / TOCTOU açığıdır.

## Nasıl (OWASP SSRF Prevention Cheat Sheet)

| Kontrol | Uygulama |
|---|---|
| Şema / port | Yalnızca `https:` ve 443. Kullanıcı adı/parola içeren URL reddedilir. |
| Ana bilgisayar izin listesi | `allowedHosts`. Feed RSS için kaynağın kayıtlı host'u ve alt alan adları kullanılır (`hostAllowlistFor`). Her yönlendirme adımında kontrol edilir. |
| DNS doğrulama | Ad **bir kez** çözülür ve **tüm** A/AAAA sonuçları kontrol edilir. Biri bile yasaksa istek reddedilir. |
| IP sabitleme | `https.request` için `lookup` seçeneği bizim fonksiyonumuzdur. Soket yalnızca doğrulanan IP'ye bağlanır, ikinci çözümleme yoktur. `agent: false` ile havuzdan soket yeniden kullanılmaz. |
| Fail-closed | Yanıt soketinin uzak adresi sabitlenen IP değilse veya lookup hiç çağrılmadıysa yanıt kullanılmaz. |
| TLS | `rejectUnauthorized: true`. SNI ve sertifika doğrulaması URL'deki host adına göre yapılır. TLS hiçbir koşulda kapatılmaz. |
| Yönlendirme | Elle izlenir, en çok 3. Her adım şema, port, izin listesi ve DNS açısından yeniden doğrulanır. |
| Zaman aşımı | Tüm adımlar için toplam süre (varsayılan 10 sn). |
| Boyut | Akış halinde okunur. Sınır **açılmış** gövdeye uygulanır (gzip/deflate/br bombası). `content-length` önceden kontrol edilir. |
| İçerik türü | Çağıran tarafından verilir: RSS için metin/XML, görsel için `image/*`, og:image için HTML. |
| XML | `assertSafeFeedXml`: DOCTYPE/ENTITY içeren belgeler reddedilir (XXE, billion laughs). Ayrıştırıcı varlık genişletmez. |
| HTML/XSS | Kaynak metni `stripHtml` ile düz metne çevrilir. Bağlantılar `safeExternalLink` ile yalnızca http(s) olarak kabul edilir. Gövde `sanitize-html` ile temizlenir. |

Yasak adresler:

IPv4:
- 0/8, 10/8, 100.64/10 (CGNAT), 127/8
- 169.254/16 (metadata dahil)
- 172.16/12, 192.0.0/24, 192.168/16, 198.18/15
- TEST-NET blokları
- 224/4, 240/4

IPv6:
- Yalnızca küresel unicast (2000::/3) kabul edilir.
- Bu kural şunları dışarıda bırakır: `::1`, `::`, IPv4-eşlemeli `::ffff:0:0/96`, `fc00::/7` (`fd00:ec2::254` dahil), `fe80::/10`, `ff00::/8`, NAT64 `64:ff9b::/96`.
- 2000::/3 içinde ayrıca yasak: `2001::/23` (Teredo dahil), `2001:db8::/32`, `2002::/16` (6to4), `3fff::/20`.

## Kullanan yerler (bu branch)

- `fetchPublicText`: Feed RSS. Kaynak bazlı izin listesi `lib/feed/discovery/rss.ts` içinde verilir.
- `fetchPublicImageBuffer`: kapak normalleştirme, banner, bilet PDF görselleri.
- `fetchAllowedImageAsBase64`: salon haritası. Sabit host listesi her adımda kontrol edilir.
- `fetchOgImage`: daha önce ham `fetch` kullanıyordu ve iç ağ koruması **yoktu**.

## GÖREV 06 (keşif motoru) entegrasyonu — UYGULANMADI

GÖREV 06 branch'i (`feat/gorev-06-discovery-engine`) BLOCKED durumda. Migration'ları main'e taşınmayacak. Bu yüzden entegrasyon yalnızca belgelenmiştir.

`lib/discovery/http.ts → discoveryFetch` hâlâ şu döngüyü kullanır:

```ts
res = await fetch(url, { redirect: 'manual', ... })
```

Bu döngü her adımda `assertSafeUrl` çalıştırır, ancak bağlantıyı sabitlemez. Rebinding penceresi bu yüzden açıktır.

06 main'e alınırken yapılacaklar:
1. Döngüdeki `fetch(url, …)` yerine şu çağrı yazılır: `pinnedFetch(url.href, { maxRedirects: 0, allowedHosts: allowed ?? undefined, timeoutMs: Math.min(perRequest, remaining), maxBytes: <kaynak sınırı>, headers })`.
   - Yönlendirme döngüsü 06'da kalır. Mevcut `assertSafeUrl` ve izin listesi adımları korunur.
   - Dönen `{status, headers, body}` değeri `new Response(body, { status, headers })` ile sarılır. Böylece retry, 429 ve 403 BLOCKED mantığı değişmeden kalır.
2. İptal: `ctx.signal`, `pinnedFetch` seçeneklerine eklenecek bir `signal` ile `req.destroy()`'a bağlanmalıdır. Bu küçük bir ek gerektirir.
3. `SsrfBlockedError`, `DiscoveryFetchError('blocked')` olarak eşlenir. Kaynak BLOCKED sayılır ve yeniden denenmez.
4. `http:` kaynak gerekiyorsa izin verilmez. Fail-closed kuralı gereği kaynak BLOCKED kalır.
5. Migration gerekmez.

## Bilinen sınırlar

- Bu konteynerde doğrudan DNS/çıkış yok (yalnızca vekil sunucu). Canlı bir siteye sabitlemeli istek burada denenemedi.
  - Doğrulama sahte taşıma katmanı ve sahte çözümleyici ile yapıldı: rebinding, yönlendirme, izin listesi, boyut, gzip bombası, fail-closed.
  - Ayrıca gerçek `https.request`'in bizim lookup fonksiyonumuzu çağırdığı test edildi.
- İlk gerçek doğrulama, onaylı release'ten sonra admin "kaynak testi (fetch_only)" ile yapılmalıdır.
- Vercel'de kurumsal HTTP vekil sunucusu kullanılmaz. `https.request` doğrudan bağlanır, bu yüzden sabitleme orada etkilidir.

## 2026-12-08 — Release öncesi doğrulama (GÖREV 07.3)

- IP literal host'lar (ondalık `2130706433`, hex `0x7f000001`, kısaltılmış `127.1`, oktal `0177.0.0.1`,
  IPv4-mapped `[::ffff:127.0.0.1]`, `169.254.169.254`, `[fd00:ec2::254]`) transport'a hiç ulaşmadan reddedilir.
- Timeout testi: yanıt vermeyen transport'ta istek süre sınırında iptal edilir (fail-closed).
- Kapsam: RSS/haber sayfası, OG/metadata, görsel aynalama, scraper HTML (`lib/scraper/fetch-html.ts`)
  ve kapak aynalama artık `pinnedFetch` üzerinden. Kalan ham `fetch` çağrıları sabit/ENV ile belirlenen
  sağlayıcı host'larına gider (AI, Firebase REST, Paraşüt/GİB, Resend, Tosla, Tavily, Google Places).
- **Canlı internet testi yapılamadı**: bu ortamda dış HTTPS bir ajan proxy'si üzerinden geçtiği için
  gerçek DNS yeniden bağlama (rebinding) / yönlendirme senaryoları yalnızca birim testlerde (sahte
  lookup + transport) doğrulandı. Engellenen istekler `SsrfBlockedError` olarak çağırana döner; ayrı bir yapılandırılmış log yoktur, çağıranın hata log’ları izlenmelidir.
- Scraper production'da pasif (`SCRAPER_ENABLED` tanımsız); RSS kaynakları değişmedi, yeni kaynak açılmadı.
- GÖREV 06 planı (finansal/keşif migration'ları) bu release'e dahil değildir; BLOCKED kalır.
