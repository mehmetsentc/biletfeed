# GÖREV 08 — Mobil, SEO ve performans (2026-12-08)

Dal: `feat/gorev-08-mobile-seo-performance` (main `34e6085` tabanlı). **Main'e merge edilmedi, production'a alınmadı, migration yok.**
Preview: `biletfeed-kmzjiobu5-shenteam1.vercel.app` (dal alias'ı `biletfeed-git-feat-gorev-08-mobile-seo-performance-shenteam1.vercel.app`).

## Ölçüm yöntemi — laboratuvar ≠ saha

- **Laboratuvar (lab):** Lighthouse 12.8.2, Chromium (Playwright paketi), mobil = Moto G Power emülasyonu + simüle 4G/4× CPU; masaüstü = `--preset=desktop`. Tek koşu; ±5 puan gürültü beklenir.
- **Production taban çizgisi:** `https://biletfeed.com` konteyner proxy'si üzerinden (ek gecikme içerir). Production'da yayında etkinlik olmadığı için etkinlik/sanatçı/sonuçlu arama sayfaları production'da ölçülemedi.
- **Önce/sonra karşılaştırması:** aynı makinede, aynı **yerel sentetik veritabanında** (12→36 sentetik etkinlik, 3 banner, 12 sentetik haber, sentetik görseller — production verisi yok, sahte etkinlik production'a eklenmedi) `main 34e6085` (önce) ve bu dal (sonra) `next build && next start` ile.
- **Saha (field) verisi:** site `AppSpeedInsights` (Vercel Speed Insights) yüklüyor; gerçek kullanıcı CWV verisi Vercel panelinde (Speed Insights) görülür — bu oturumda okunmadı. Search Console bağlantısı yok. Lab skorları kullanıcı deneyimini temsil etmez; yayın sonrası karşılaştırma Speed Insights/Search Console saha verisiyle yapılmalı.
- Playwright WebKit gerçek iPhone Safari **değildir**; iOS sonuçları raporlanmadı.

## 1. Production taban çizgisi (lab, önce)

| Sayfa | Mobil perf | Mobil LCP | Mobil TBT | Masaüstü perf | Not |
|---|---|---|---|---|---|
| `/` | 69 | 4.5 sn | 610 ms | 74 | **masaüstü CLS 0.974** |
| `/etkinlikler` | 76 | 4.5 sn | 360 ms | 99 | |
| `/feed` | 71 | 4.9 sn | 430 ms | 99 | |
| `/feed/[slug]` | 73 | 4.5 sn | 420 ms | 100 | |
| `/mekanlar/alora` | 80 | 4.1 sn | 306 ms | 100 | yeniden koşu |
| `/organizator/[slug]` | 77 | 5.1 sn | 220 ms | 98 | |
| `/giris` | 79 | 3.9 sn | 380 ms | 100 | SEO 58 = bilinçli noindex |
| `/sehirler/ankara` | 77 | 4.3 sn | 360 ms | 99 | |
| `/ara?q=konser` | 79 | 4.2 sn | 310 ms | 99 | yeniden koşu |

Erişilebilirlik 95–100, Best Practices 93–96. Toplam JS aktarımı 635–885 KiB.

## 2. Kök nedenler

1. **Masaüstü CLS 0.974** — `HomeCityChips`: aktif şehir yokken SSR'da boş, istemcide konum tespiti sırasında ~75 px'lik "konum tespit ediliyor" barı açılıp kapanıyor, tüm `<main>` kayıyordu (Playwright layout-shift kaynakları: `MAIN#main-content 65→140→65`).
2. **Mobil LCP = çerez bandı metni** (`#cookie-consent-desc`): band yalnızca istemcide (`ready` sonrası) render ediliyordu → 3.2–3.9 sn render gecikmesi.
3. **Hero görseli:** Next 15.5 `priority` `fetchpriority` vermiyor; üç ayrı `<Image>` (mobil/tablet/masaüstü) DOM'da.
4. **Feed videoları:** makale açılır açılmaz üçüncü taraf iframe (YouTube/Vimeo/Spotify) yükleniyordu.
5. **JS:** kök layout'taki global `AuthProvider` Firebase Auth + App + Storage SDK'sını (~136 KiB ham) **her sayfada** yüklüyor; tüm rotalar gzip 272–279 KiB. `next build` tablosundaki "First Load JS" (feed 131 kB) layout parçalarını ayrı saydığından yanıltıcı.
6. **SEO/i18n:** `Accept-Language` göndermeyen istekler (Googlebot vb.) `DEFAULT_LOCALE='en'` nedeniyle **İngilizce HTML** (`<html lang="en">`) alıyordu; canonical/hreflang ise Türkçe sayfayı (`tr-TR`) işaret ediyor.
7. **Gizli sayfalar indekslenebilir:** bilet devri, ödeme sonuç, hesap sayfaları, `bilet/*`, `davetiye/*`, auth ve print düzenleri noindex değildi.
8. **PWA manifest:** var olmayan ekran görüntüleri ve 192 px ikonda yanlış `maskable` beyanı.
9. **Web font:** Inter (`display: swap`) önceden yüklenmiyor; font değişimi metin LCP adayını yeniden raporluyor (bkz. öneriler).

## 3. Yapılan değişiklikler (commit'ler)

| Commit | Değişiklik |
|---|---|
| `dc4fed8` | Kişisel/gizli belirteçli sayfalar noindex (12 sayfa + auth/print/bilet/davetiye layout) + test |
| `7635418` | Manifest: sahte ekran görüntüleri kaldırıldı, 192 px ikon `any` |
| `19545de` | Feed videoları tıkla-yükle (facade): ilk çizimde iframe/üçüncü taraf istek yok, erişilebilir oynat düğmesi, sandbox korunuyor |
| `02346b9` | Hero `<picture>` art direction (`getImageProps`), mobil LCP görseli `fetchpriority=high`, `loading=eager`; diğer slaytlar lazy |
| `705e9fb` | Şehir barı aktif şehir yokken hiç render edilmez (CLS) |
| `cecc299` | Çerez bandı SSR'da render edilir; seçim yapılmışsa tema init betiği `html[data-consent]` işaretler, CSS ilk boyamadan önce gizler. Kök layout çerez okumaz (statiklik korunur) |
| `f7d3059` | Şehir barı CLS regresyon testi |
| `6cf4529` | Build düzeltmesi: istemci oynatıcı sunucu modüllerini (sharp, firebase-admin) çekmiyor (`lib/feed/embed-constants.ts`) |
| `728013f` | Başlıksız (bot) istekler Türkçe HTML alır; desteklenmeyen diller hâlâ İngilizce + test |
| `dad1303` | `npm run perf:budget` — JS paket bütçesi (regresyon koruması) |

## 4. Önce/sonra (lab, yerel sentetik veri, aynı makine)

Sütunlar: perf | LCP | TBT | CLS | a11y | SEO.

| Sayfa | Önce (main 34e6085) | Sonra (bu dal) |
|---|---|---|
| `/` mobil | 59 · 5.2 sn · 933 ms · 0.007 · 100 · 92 | **63** · 5.0 sn · **731 ms** · 0.000 · 100 · 92 |
| `/` masaüstü | 85 · 1.2 sn · 149 ms · 0.005 · 97 · 92 | **89** · 0.9 sn · **80 ms** · 0.005 · 97 · 92 |
| `/etkinlik/[slug]` mobil | 76 · 5.2 sn · 256 ms · 0 | 77 · 5.3 sn · **191 ms** · 0 |
| `/etkinlik/[slug]` masaüstü | 98 · 1.1 sn · 29 ms | 98 · 1.2 sn · 4 ms |
| `/feed` mobil | 72 · 5.0 sn · 386 ms | 75 · 5.8 sn · **237 ms** |
| `/feed/[slug]` mobil | 70 · 5.8 sn · 355 ms | 74 · 5.6 sn · **258 ms** |
| `/sanatci/[slug]` mobil | 70 · 5.4 sn · 410 ms | **82** · **4.4 sn** · **199 ms** |
| `/ara?q=` mobil | 72 · 5.6 sn · 325 ms | **76** · **4.7 sn** · 326 ms |
| `/ara?q=` masaüstü | 98 · 1.1 sn · 56 ms | 99 · 0.9 sn · 24 ms |

**Production koşulunda CLS (aktif şehir yok, boş yerel DB, Playwright, 4× CPU, 3 koşu, 1350×940):**
`/` masaüstü CLS **0.195 → 0.004–0.024**. (Production Lighthouse'ta aynı kaydırma 0.974 ölçülmüştü.)

Not: Lighthouse `en-US` dil başlığı gönderdiği için iki tarafta da İngilizce sayfa ölçüldü; karşılaştırma tutarlı.

## 5. JS / CSS

- Rota başına gzip JS (kök + site layout + sayfa): ana sayfa 279 KiB, etkinlik 274, feed 273, haber 272, etkinlikler 274.
- En büyük ortak maliyet: Firebase Auth SDK (`d9d7b974`, ~100 KiB ham) + App/Storage (`1417`, ~36 KiB) — kök `AuthProvider` (731 satır) üzerinden her sayfada.
- **Bu turda değiştirilmedi:** oturum/kimlik doğrulama akışı (Capacitor/ATT kuralları dahil) güvenlik açısından hassas; Firebase'in yalnızca giriş/oturum varlığında dinamik yüklenmesi ayrı, test edilmiş bir görev olmalı (tahmini kazanç: her sayfada ~40–45 KiB gzip, mobil TBT'de belirgin düşüş).
- Regresyon koruması: `npm run perf:budget` (build sonrası), bütçe ölçümün ~%5 üstü.

## 6. Görseller

- Hero: tek `<picture>`; mobil `<img>` LCP adayı `fetchpriority=high`, `loading=eager`; tablet/masaüstü kaynakları media query ile.
- Feed kart/haber kapakları zaten `next/image`; LCP görseli lazy değil.
- Header logosu 15 genişlikli `srcset` ile önden yükleniyor; `sizes` 114/140 px olduğundan tarayıcı küçük varyantı seçiyor (sorun yok).

## 7. Veritabanı (yerel, sentetik)

Sayfa başına yaklaşık SQL ifade sayısı (`pg_stat_database` işlem farkı; Prisma her sorguyu örtük işlemde çalıştırır):

| Sayfa | 12 etkinlik | 36 etkinlik |
|---|---|---|
| `/` | 29 | 21 (önbellek isabeti) |
| `/etkinlikler` | 8 | 8 |
| `/sehirler/istanbul` | 11 | 10 |
| `/mekanlar/[slug]` | 8 | 8 |
| `/etkinlik/[slug]` | 14 | — |
| `/feed` | 17 | — |
| `/feed/[slug]` | 9 | — |

Sorgu sayısı veri hacmiyle büyümüyor → **N+1 bulunmadı.** Yerel sunucu yanıt süresi 25–65 ms. Production'da yük testi yapılmadı (kural). p95 için production gözlemi: Vercel Observability (salt okunur) önerilir.

## 8. Bölge (analiz, değişiklik yok)

- `vercel.json` `regions: ["fra1"]`; production dağıtımı `dpl_5PT6VHunoqJAF5L1fMJtkpqfkPiJ` → `regions: ["fra1"]`.
- Runtime loglarındaki `region=iad1` isteğin giriş noktasıdır (ör. Vercel cron tetikleyicileri ABD'den gelir); fonksiyonlar fra1'de çalışır.
- Neon bölgesi bu oturumda doğrulanmadı (Neon MCP yetkisiz). Öneri: Neon projesi `aws-eu-central-1` (Frankfurt) değilse fonksiyon↔DB gidiş-dönüşü her sorguda eklenir; Neon konsolundan doğrulayın.

## 9. Upstash (analiz, değişiklik yok, satın alma yok)

- Uyarı: `[Upstash Redis] The 'url' property is missing or undefined` / `'token' …` — production'da her soğuk başlatmada (ör. `/api/health/ready`, `/api/cron/expire-orders`).
- **Kök neden:** `lib/redis.ts` içindeki eski `export const redis = new Redis({ url: process.env.KV_REST_API_URL ?? '', … })` modül yüklenirken oluşturuluyor. Projede yalnızca `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` adları tanımlı (`KV_REST_API_*` yok). Yeni `getRedisClient()` her iki adı da okuyor ve doğru çalışıyor.
- Eski `redis` dışa aktarımını kullananlar: `lib/subdomains.ts`, `lib/eventjoy/invitations.ts` — bu yollar Redis çağırırsa **boş URL ile başarısız olur** (işlevsel risk).
- Öneri (ayrı küçük değişiklik, onayla): iki kullanımı `getRedisClient()`'a taşıyıp eski dışa aktarımı kaldırmak. Ücretli servis gerekmez.

## 10. SEO

- Robots/sitemap doğru; feed makalesi canonical + OG/Twitter + `NewsArticle` + `BreadcrumbList` JSON-LD (`serializeJsonLd`).
- Gizli sayfalar artık noindex (madde 7).
- Bot dili düzeltildi (madde 6). **hreflang:** dil aynı URL'de çerez/başlıkla değiştiği için yalnızca `tr-TR` + `x-default` beyan ediliyor — bu doğru; EN/DE/RU ayrı URL'leri olmadan ek hreflang eklenmemeli. Çok dilli indeksleme isteniyorsa `/en/…` gibi URL yapısı ürün kararıdır.
- i18n TR/EN/DE/RU çeviri dosyaları mevcut; bu turda çeviri eksikliği denetimi yapılmadı.

## 11. Search Console (salt okunur / bağlantı adımları)

Bu oturumda Search Console erişimi yok. Bağlantı adımları (sahibi yapmalı):
1. search.google.com/search-console → "Mülk ekle" → **Alan (Domain)** mülkü: `biletfeed.com`.
2. Verilen TXT kaydını DNS'e ekleyin (alan adı Vercel DNS'teyse Vercel → Domains → DNS Records).
3. Doğrulandıktan sonra Sitemaps → `https://biletfeed.com/sitemap.xml` gönderin.
4. İzlenecekler: Core Web Vitals (saha verisi, mobil/masaüstü), Sayfa dizine ekleme (noindex sayfaların "Hariç tutuldu" olması beklenir), URL denetimi ile `/` için "Taranan sayfa" HTML'inde `lang="tr"` doğrulaması (bu dal yayına alındıktan sonra).
5. Ajan erişimi istenirse yalnızca **Kısıtlı (salt okunur)** kullanıcı ekleyin.

## 12. PWA

- Service worker **kayıtlı değil**; `public/sw.js` yalnızca tarayıcı (kapı) kabuğu için ağ-öncelikli önbellek içeren, hiçbir yerde kaydedilmeyen artık dosya. Ödeme/kullanıcı/panel verisi önbelleğe alınmıyor.
- Manifest düzeltildi (madde 8). `prefer_related_applications: true` tarayıcı "yükle" önerisini bastırır — ürün kararı (native uygulamaya yönlendirme) olarak bırakıldı.

## 13. Erişilebilirlik

- Lighthouse a11y 95–100 (tüm ölçülen sayfalar). Zoom engellenmiyor (`maximum-scale`/`user-scalable=no` yok).
- Tıkla-yükle oynatıcı: `<button>` + açıklayıcı `aria-label`, harici bağlantı `rel="noopener noreferrer"`.
- Tema: Light/Dark/System, ilk boyamadan önce engelleyici betikle uygulanıyor (tema yanıp sönmesi yok); marka renkleri (#D9F61A / #000000 / #FFFFFF) ve Design System v3 değiştirilmedi.

## 14. Açık öneriler (onay gerektirir)

1. Firebase Auth SDK'sını kök layout'tan tembel yüklemeye almak (en büyük JS kazancı; auth regresyon testleri + native test gerekir).
2. Web font: Inter için yalnızca `latin`/`latin-ext` alt kümesini önden yüklemek ya da `display: 'optional'` denemek — marka tipografisi etkisi tasarımla birlikte değerlendirilmeli.
3. Upstash eski istemcisini kaldırmak (madde 9).
4. Neon bölgesini doğrulamak (madde 8).
5. Saha verisi için Search Console bağlantısı (madde 11).

## Doğrulama

- `npx tsc --noEmit` ✓, `npm test` ✓ (66 dosya geçti / 3 atlandı; 409 test geçti / 29 atlandı), `SKIP_MIGRATE=true npx next build` ✓, `npm run perf:budget` ✓.
- Preview `dpl_Hhm5mBjuuUj6ryJz1vj5cTpv7wN4` READY; ana sayfa 200, çerez bandı SSR'da.
