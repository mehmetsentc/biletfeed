# FAZ 6 — Platform Bütünlüğü, Mobil Deneyim, Performans ve SEO · Nihai Rapor

**Tarih:** 2026-12-10 · **Dal:** `design/faz6-platform-integrity` (taban: FAZ 5 `69d9323`) · **Production'a merge edilmedi.**

> Bu raporda "doğrulandı" yalnız gerçekten çalıştırılıp sonucu görülen işler için kullanılır. Yapılamayan veya yalnız kısmen yapılan her şey ayrıca "Açık / doğrulanmadı" olarak işaretlidir.

## 1. Özet

FAZ 6 şunları ekledi veya düzeltti:
- **Kaydedilen haberler sayfası** (`/profil/kayitlar`).
- **Feed yayından kaldırma güvenliği:** iki gerçek açık kapatıldı.
  - Geri tuşuyla sessionStorage'dan dönen eski kartlar.
  - Günlük cron'un site haritasını tazelememesi.
- **Editoryal raflar:** admin sırası daha önce her açılışta siliniyordu; artık sıra ve gizleme kalıcı, öne çıkanlar admin kontrolünde.
- **Mobilde 16 px form kontrolleri.**
- **SEO:** Preview tamamen noindex, filtreli liste URL'leri `noindex, follow`.
- **Erişilebilirlik:** iki tur kontrast, erişilebilir ad, landmark ve başlık düzeltmesi. axe-core son koşu **48/48 temiz** (12 sayfa × 2 genişlik × 2 tema).
- **CI:** main dahil kırmızı olan CI'ın nedeni (eksik `jsdom`) düzeltildi.

Sonuçlar:
- Güvenlik regresyonu: A/B **65/65 PASS**.
- Entegrasyon: **85/85** — PostgreSQL 16.14 ve **18.7** (bkz. §12).
- Birim: **819 geçti / 85 atlandı**.
- Migration yok, finans dosyasına dokunulmadı.
- Entegre FAZ 1–6 sürüm adayı izole staging Preview'da READY.

**Açık kalanlar:**
- Ana sayfa mobil Lighthouse performansı 95 hedefinin altında (medyan 75).
- `/profil/kayitlar` tarayıcıda ölçülemedi.
- Gerçek cihaz ve QR testi yapılmadı.

## 2. Commitler (FAZ 6)

| Commit | Konu |
|---|---|
| `4a59ab9` | Lighthouse 13.8.0 ve axe-core 4.14.1 sabit sürüm devDependency |
| `ce5f240` | `/profil/kayitlar` — kaydedilen haberler, idempotent `DELETE` kaldırma |
| `a97ff8f` | Geri dönüşte yayından kalkmış kart gösterilmez; cron sonrası önbellek tazelenir |
| `de942b8` | Admin: editoryal raf sırası, raf gizleme, öne çıkan haberler |
| `0254c57` | Mobilde form kontrolleri 16 px (iOS odak yakınlaştırması) |
| `0d2096c` | Preview tamamen noindex; filtreli liste URL'leri `noindex, follow` |
| `b266f30` | CI: `logout-cleanup` testi jsdom'suz (main dahil kırmızı CI'ın nedeni) |
| `3cdf484` | Lighthouse/axe bulguları: kontrast, erişilebilir ad, admin CLS |
| `e385985` | İkinci tur: main landmark, başlık sırası, ad, çıkış düğmesi kontrastı |
| `5ded7c6` | Panel tablolarında işlem sütunu başlığı |
| `dbba49d` | Hero ve admin arama adı; admin feed dar ekran taşması |
| `8bbe483` | Admin feed 320 px'te uzun düğme satır kırar |

FAZ 6 kod farkı (rapor hariç): 45 dosya, +1677 / −141. **Migration farkı: 0** (`prisma/migrations` FAZ 6'da ve `origin/main...HEAD` arasında değişmedi). **Finans dosyası farkı (FAZ 6): 0** — ödeme, iyzico, Paraşüt, Tosla, iade, fatura, muhasebe, payout, cüzdan, sipariş ve fulfill dosyalarına dokunulmadı.

## 3. Araçlar ve lockfile

- `lighthouse@13.8.0`, `axe-core@4.14.1` → `devDependencies`, `--save-exact`; `PUPPETEER_SKIP_DOWNLOAD=1` ile kuruldu (tarayıcı indirilmedi, sistem Chrome kullanıldı).
- Production bağımlılık sayısı değişmedi (560).
- Lockfile yan etkisi: isteğe bağlı eş `tldts-core` 7.4.6 → 7.6.6. npm lockfile'daki proje adını çalışma klasörü adıyla değiştirmişti; `biletfeed` olarak geri yazıldı. `npm ci --dry-run` tutarlı.
- Ücretli hizmet yok. Vercel koruması veya kimlik doğrulama ölçüm için kaldırılmadı; tüm ölçümler yerel production derlemesinde (`next build` + `next start`) yapıldı.

## 4. Kaydedilen haberler — `/profil/kayitlar`

- Mevcut `feed_bookmarks` tablosu; **migration yok**, localStorage yok.
- Sunucu tarafı sayfalama (`?sayfa=`, 12/sayfa), `noindex`, oturum yoksa `/giris?redirect=/profil/kayitlar`.
- Yalnız oturum sahibinin kayıtları; liste sorgusu `post: publishedWithImageWhere()` ile yayın kapısından geçer. Yayından kalkmış/silinmiş/gelecek tarihli haberlerin **yalnız sayısı** gösterilir, başlığı sızmaz.
- Mevcut `FeedStoryRow` kartı kullanıldı; gerçek boş durum (`EmptyState` + Feed'e git) ve hata durumu var.
- "Kayıtlardan çıkar": yeni idempotent `DELETE /api/feed/[id]/bookmark` (aynı köken, oturum, UUID, hız sınırı, `no-store`). Eski toggle çift tıklamada kaydı geri ekleyebiliyordu.
- Hesap menüsü: "Kaydedilen Haberler"; mobil hızlı sekmeler: "Kayıtlar".
- **Doğrulandı (gerçek PostgreSQL entegrasyon testi):** sahiplik, gizli haber sızmaz + `hiddenCount`, eş zamanlı iki çıkarma tek azaltım, başkasının kaydı etkilenmez, sayfalama tekrarsız/atlamasız (14 kayıt, 2 sayfa).
- **Açık:** sayfa tarayıcıda ölçülemedi — `/profil/*` istemci tarafında Firebase kullanıcısı bekliyor, yerel derlemede Firebase istemci yapılandırması yok (bkz. §8).

## 5. Feed önbellek ve yayından kaldırma güvenliği

Sorulan: yayından kaldırılan haber 300 sn ISR yüzünden görünmeye devam ediyor mu?

| Yüzey | Durum | Kanıt |
|---|---|---|
| Haber detayı `/feed/[slug]` | Derleme çıktısında dinamik (`ƒ`); çerez okuduğu için `revalidate = 300` fiilen devrede değil. Kapı her istekte uygulanır → 404 | build tablosu, FAZ 5 yerel uçtan uca |
| Feed ana sayfa / raflar / öne çıkanlar | Dinamik (`revalidate = 0`), tüm listeler `publishedWithImageWhere()` | entegrasyon testi |
| Feed arama, `/api/feed` | Kapıdan geçer | FAZ 5 entegrasyon testi |
| İlgili haberler / sanatçı sayfası | Kapıdan geçer; sanatçı sayfası 60 sn ISR → artık tazeleme listesinde | `revalidate-public.ts` |
| Kaydedilenler | Kapıdan geçer, gizlilerin yalnız sayısı | entegrasyon testi |
| Site haritası (1 sa önbellek) | Admin değişikliği tazeliyordu; **günlük cron'un zamanlanmış yayın / onay geri çekme işlemi tazelemiyordu** → düzeltildi | `a97ff8f` |
| Geri dönüşte sessionStorage | **Önceden kart içeriği saklanıyordu**: kaldırılan haber 30 dk içinde geri tuşuyla görünebilirdi → artık yalnız sayfa sayısı + kaydırma tutulur, kartlar `/api/feed`'den yeniden çekilir (en fazla 5 sayfa) | `a97ff8f` |

Mevcut `revalidatePublicFeedSurfaces` mekanizması kullanıldı; yeni önbellek katmanı eklenmedi. Yayın güvenliği performans skorunun önünde tutuldu (geri dönüşte sayfalar yeniden çekilir).

## 6. Editoryal raflar (admin)

- **Kök hata:** `ensureFeedCategories` her `/feed` açılışında `sort_order` ve `is_active`'i sabit listeye geri yazıyordu; admin sırası kalıcı olamazdı. Artık yalnız eksik kategoriyi oluşturur ve ad/açıklamayı günceller.
- Admin Feed sayfasında "Feed rafları": yukarı/aşağı sıra ve görünürlük. `GET` → `feed.view`, `PUT` → `feed.manage` (mevcut izinler, CSRF + oturum). Liste eksik/fazla/tekrarlıysa 409. Kaydedince herkese açık yüzeyler tazelenir.
- Öne çıkanlar: admin'in yıldızladığı (`isFeatured`) yayındaki haberler ilk sayfada olmasa da önce gelir; boş yer kalite sıralamasıyla dolar.
- **Mevcut alanlar; migration yok.** Otomatik yayın, toplu A/B/C, yorum, scraping, AI ajanı eklenmedi.
- **Ayrı madde (DB alanı gerektirir, yapılmadı):** video rafının konumu ve manşet sabitleme için modelde alan yok. Eklemek migration ister → onay bekler.
- **Doğrulandı:** sıra/gizleme kalıcı, senkron geri yazmaz, gizli kategori herkese açık listede yok, eksik/tekrarlı liste reddedilir (entegrasyon); öne çıkan kuralı (birim test).

## 7. Mobil

- Viewport: `width=device-width, initial-scale=1, viewport-fit=cover`; **`maximum-scale`/`user-scalable` yok — yakınlaştırma kapatılmadı** (kod taraması).
- Form kontrolleri: panel, admin ve sitede onlarca ham `<input>/<select>/<textarea>` `text-sm` (14 px) idi. Tek katmansız kural yalnız `<768px`'te 16 px'e sabitler; masaüstü yoğunluğu korunur.
- **Otomatik mobil denetim** (yerel production derlemesi, headless Chrome **emülasyonu — gerçek cihaz değil**):
  - Kapsam: 8 sayfa × 9 genişlik (320, 375, 390, 430, 768, 1024, 1280, 1440, 1920) × 2 tema = **144 ölçüm**.
  - Ölçülenler: belge yatay taşması, `<768px`'te 16 px altı görünür form kontrolü, viewport'ta yakınlaştırma engeli, `lang`.
  - Sonuç: form kontrolleri 0, yakınlaştırma engeli 0, `lang="tr"` her yerde.
  - Tek bulgu: `/admin/feed` 320–390 px'te belgeyi 21–91 px yatay taşırıyordu. Neden: inceleme filtreleri ve pano ızgarasında grid öğesi `min-width:auto`. Düzeltildi ve doğrulandı: 320 px'te 91 → 7 px. Kalan 7 px (uzun metinli `whitespace-nowrap` düğme) son commit `8bbe483` ile düzeltildi; tip kontrolü yeşil, **tarayıcıda yeniden ölçülmedi**.
- Sabit alt bantlar (uygulama bandı, mobil bilet çubuğu) `env(safe-area-inset-bottom)` kullanıyor (kod okuması). Gerçek klavye ve çentik çakışması **gerçek cihazda test edilmedi**.
- Popup: uygulama bandı kapatılabilir. Çerez onayı ve şehir seçimi ilk ziyarette birer kez çıkıyor. Yeni popup eklenmedi.
- **Açık temada logo:** "feed" kelimesinin neon rengi beyaz zeminde zayıf okunuyor (bkz. `screenshots/giris-375-light.png`). Orijinal renkler değiştirilmedi. Tek renkli logo varlığı marka dosyası gerektirir → açık madde.
- Ekran görüntüleri (sentetik veri): `screenshots/` içinde 9 temsilî kare (320–1920 px, koyu/açık; ana sayfa, feed, haber, etkinlik, giriş, organizatör, admin).

## 8. Performans (Lighthouse 13.8.0, laboratuvar)

**Koşullar:** yerel production derlemesi (`next start`, `localhost:3401`), yerel PostgreSQL 16 + sentetik veri, sistem Chrome headless, Lighthouse simüle kısıtlama (mobil: varsayılan Moto G Power/4G; masaüstü: desktop config). Her ölçümden önce tarayıcı önbelleği, çerezler ve köken depolaması temizlenip yalnız sentetik çerezler konuldu.

> **Bunlar laboratuvar verisidir, saha verisi değildir.** Yerel ağ (TTFB 10–45 ms) gerçek Vercel fra1 + Neon gecikmesini yansıtmaz. **INP saha verisi yok** (CrUX/RUM toplanmıyor); TBT yalnız laboratuvar göstergesidir.

| Sayfa | Form | Perf | A11y | BP | SEO | LCP ms | CLS | TBT ms | TTFB ms | JS KB | Görsel KB | Toplam KB | İstek | Taban Perf/A11y |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| / | mobil | 75 | 100 | 92 | 100 | 5339 | 0 | 249 | 28 | 362 | 24 | 765 | 53 | 95/100 (3 koşu medyanı) |
| / | masaüstü | 98 | 100 | 96 | 100 | 1101 | 0.005 | 0 | 31 | 362 | 198 | 943 | 60 | 98/97 (3 koşu medyanı) |
| /feed | mobil | 88 | 100 | 96 | 100 | 2981 | 0 | 293 | 38 | 351 | 91 | 814 | 59 | 95/100 |
| /feed | masaüstü | 100 | 100 | 100 | 100 | 713 | 0.005 | 0 | 56 | 351 | 20 | 756 | 68 | 100/97 |
| /feed/[slug] | mobil | 91 | 100 | 100 | 100 | 3078 | 0 | 189 | 45 | 350 | 25 | 753 | 52 | 94/100 |
| /feed/[slug] | masaüstü | 100 | 100 | 100 | 100 | 693 | 0.005 | 0 | 30 | 350 | 196 | 935 | 61 | 100/96 |
| /etkinlik/[slug] | mobil | 92 | 100 | 100 | 100 | 2937 | 0 | 205 | 45 | 800 | 57 | 1229 | 66 | 92/97 |
| /etkinlik/[slug] | masaüstü | 100 | 100 | 100 | 100 | 698 | 0.005 | 0 | 45 | 809 | 213 | 1414 | 81 | 100/97 |
| /kategoriler | mobil | 98 | 100 | 100 | 100 | 795 | 0 | 160 | 22 | 339 | 8 | 721 | 52 | 99/96 |
| /kategoriler | masaüstü | 98 | 98 | 100 | 100 | 1121 | 0.005 | 0 | 19 | 339 | 179 | 916 | 68 | 100/95 |
| /sehirler/istanbul | mobil | 94 | 100 | 100 | 100 | 2813 | 0 | 161 | 31 | 345 | 24 | 741 | 51 | 94/98 |
| /sehirler/istanbul | masaüstü | 100 | 100 | 100 | 100 | 641 | 0.005 | 0 | 24 | 345 | 194 | 943 | 71 | 100/95 |
| /giris | mobil | 98 | 100 | 100 | 58 | 1374 | 0.015 | 140 | 17 | 419 | 14 | 726 | 49 | 97/96 |
| /giris | masaüstü | 100 | 100 | 100 | 58 | 360 | 0 | 0 | 12 | 419 | 20 | 732 | 49 | 100/97 |
| /destek | mobil | 95 | 100 | 96 | 92 | 1213 | 0 | 257 | 15 | 332 | 4 | 633 | 39 | 100/100 |
| /destek | masaüstü | 100 | 100 | 96 | 92 | 291 | 0 | 0 | 11 | 332 | 3 | 651 | 49 | 100/100 |
| /profil/kayitlar | mobile | **ölçülemedi** — istemci girişe yönlendirdi (Firebase istemcisi yok) | | | | | | | | | | | | geçersiz (giriş) |
| /profil/kayitlar | desktop | **ölçülemedi** — istemci girişe yönlendirdi (Firebase istemcisi yok) | | | | | | | | | | | | geçersiz (giriş) |
| /biletlerim (kullanıcı A) | mobil | 91 | 100 | 100 | 69 | 3112 | 0 | 183 | 44 | 377 | 88 | 837 | 55 | geçersiz (giriş) |
| /biletlerim (kullanıcı A) | masaüstü | 100 | 100 | 100 | 69 | 710 | 0.005 | 0 | 62 | 377 | 86 | 863 | 69 | geçersiz (giriş) |
| /organizator-panel/etkinlikler (organizatör) | mobil | 100 | 100 | 100 | 61 | 772 | 0 | 33 | 24 | 362 | 8 | 726 | 47 | geçersiz (giriş) |
| /organizator-panel/etkinlikler (organizatör) | masaüstü | 100 | 100 | 100 | 61 | 249 | 0 | 0 | 20 | 394 | 4 | 782 | 63 | geçersiz (giriş) |
| /admin/feed (süper admin) | mobil | 96 | 100 | 100 | 61 | 797 | 0 | 216 | 30 | 464 | 8 | 864 | 48 | geçersiz (giriş) |
| /admin/feed (süper admin) | masaüstü | 100 | 100 | 96 | 61 | 230 | 0 | 0 | 31 | 464 | 7 | 888 | 70 | geçersiz (giriş) |

Notlar:
- **Taban sütunu yalnız yön göstericidir.** Taban ölçümde Lighthouse'un depolama sıfırlaması çerezleri silmişti (`extraHeaders` ile gönderilen çerez Chrome'da uygulanmadı). Bu yüzden:
  - Herkese açık sayfalar çerez bandı açıkken ölçüldü; ana sayfada LCP öğesi muhtemelen banttı.
  - Özel sayfalar girişe yönlendi; **bu skorlar admin, organizatör veya kullanıcı skoru olarak raporlanmadı**.
  - Sonraki ölçümlerde çerezler CDP ile kondu, önbellek ve depolama elle temizlendi (soğuk önbellek korundu).
- **Ana sayfa mobil: 75** (3 koşu: 72 / 75 / 76; LCP 5.3–6.4 sn simüle).
  - LCP öğesi hero slaytındaki H2 başlık.
  - Kısıtlamasız gerçek Chrome'da gözlenen LCP 276 ms.
  - Fark Lighthouse'un simüle 4G + 4× CPU modelinden geliyor; kök neden bu fazda izole edilemedi. Adaylar: istemci bileşeni hero slaytı ve 400 ms'lik render-blocking CSS tahmini.
  - Özellik kaldırarak puan yükseltilmedi. **Açık madde.**
- Özel sayfalarda SEO 58–69 olması beklenen davranış: `noindex` (is-crawlable). Özel sayfaların dizine girmemesi bilinçli.
- `/destek` mobil 100 → 95: yalnız TBT dalgalanması (46 → 257 ms); kod değişikliği yok. Konsoldaki 401 Firebase olmayan yerel ortamdan geliyor.
- Ana sayfa ve admin konsolundaki 404/400 kaynak hataları yerel sentetik veride eksik görsellerden ve yapılandırılmamış dış servislerden geliyor; production'da ayrıca doğrulanmadı.
- `/organizator-panel` kökü kurulum akışına (`/baslangic`) yönlendirdiği için organizatör sayfası olarak `/organizator-panel/etkinlikler` ölçüldü.
- `/profil/kayitlar`: sunucu 200 dönüyor (curl + oturum), ancak `ProfileLayoutClient` istemcide Firebase kullanıcısı bekliyor; yerel derlemede Firebase istemci yapılandırması yok. FAZ 4'teki emülatör kurulumu bu fazda yeniden kurulmadı. **Ölçülmedi.**

## 9. SEO

Yerel production derlemesinde HTML ve JSON-LD denetimi; staging Preview'da başlık ve robots denetimi.

| Konu | Sonuç |
|---|---|
| title / description / canonical | Tüm herkese açık sayfalarda var; filtreli URL'lerin kanoniği temel sayfa |
| Open Graph / Twitter | `og:title`, `og:image`, `og:type`, `twitter:card` tüm denetlenen sayfalarda var |
| Organization + WebSite | Kök layout'ta her sayfada |
| NewsArticle | Haber detayında; `datePublished` / `dateModified` gerçek DB tarihleri, `author`, `image` |
| BreadcrumbList | Haber ve etkinlik detayında. Kategori ve şehir sayfalarında yok (iyileştirme adayı) |
| Event | Etkinlik detayında; `offers.price` DB'deki bilet tipi fiyatından (sentetikte 450 TRY) |
| VideoObject | Video gömülü haberde var. **`uploadDate` yok:** platform yükleme tarihi bilinmiyor; uydurulmadı. Google zengin sonuç için `uploadDate` ister → açık madde |
| Sahte değer | `aggregateRating`, `review`, kapasite ve uydurma sanatçı yok (denetlenen 8 sayfada) |
| Özel sayfalar | `noindex` (önceki fazların testi + Lighthouse is-crawlable) ve robots.txt'te `Disallow` |
| **Preview / staging** | Yeni: `X-Robots-Tag: noindex, nofollow` ve robots.txt `Disallow: /` (staging `bea0b0e` üzerinde doğrulandı). Vercel önceden de `x-robots-tag: noindex` ekliyordu, ancak robots.txt tüm siteye izin verip site haritasını ilan ediyordu |
| Boş filtre kombinasyonları | Yeni: `/etkinlikler`, `/kategoriler/[slug]`, `/sehirler/[slug]`, `/feed` dolu sorgu parametresiyle `noindex, follow`. Örnek: `/feed?kategori=yok-boyle` staging'de `noindex, follow` |
| Dil | Varsayılan Türkçe (`lang="tr"`), mevcut locale'ler değişmedi |

## 10. Erişilebilirlik (WCAG 2.2 AA)

Düzeltilenler:
- **Kontrast:**
  - Feed rozetleri (3.2–4.0 → -700 tonları).
  - Altbilgi notları (white/30, white/45).
  - Hesap menüsünde çıkış düğmesi (koyu temada 3.91).
  - Auth bağlantıları yalnız renkle ayırt ediliyordu (1.53:1) → altı çizili.
- **WCAG 2.5.3 (görünen etiket ad içinde):** şehir düğmeleri (3 yer), uygulama mağazası rozetleri, ana sayfa hero bağlantısı, admin arama.
- **Yapı:**
  - Giriş/kayıt kabuğuna `<main>`.
  - Şehir/kategori sayfalarında h1→h3 atlaması için görünmez h2.
  - Organizatör etkinlik/kupon tablolarında boş işlem başlığı.
- **CLS:** admin feed yüklenirken yer ayrılır (masaüstü CLS 0.205 → 0).

Otomatik sonuçlar (son derleme `dbba49d`):
- **axe-core 4.14.1** (WCAG 2.0/2.1/2.2 A + AA etiketleri): 12 sayfa × 375/1280 px × koyu/açık = **48/48 ihlalsiz**. İlk koşuda ana sayfa ve admin'de `label-content-name-mismatch` vardı; düzeltildi.
- **Lighthouse erişilebilirlik:** ölçülen tüm sayfalarda 98–100.
- **Manuel (sınırlı):** mobil ekran görüntülerinde metin okunurluğu ve odak halkası sınıfları (kod) incelendi.

Ekran okuyucu (VoiceOver/TalkBack) ile gerçek gezinti **yapılmadı**.

> **Otomatik testler tam erişilebilirliği kanıtlamaz.** axe-core ve Lighthouse WCAG ölçütlerinin yalnız bir kısmını otomatik denetleyebilir; ekran okuyucu ile gerçek gezinme, odak sırası, bilişsel yük ve hareket ölçütleri insan denetimi ister.

## 11. Uçtan uca ve güvenlik regresyonu

| Kontrol | Sonuç | Nasıl |
|---|---|---|
| Kullanıcı A/B veri izolasyonu (profil, bilet, QR, PDF, görsel, sipariş, bildirim, favori, takip, destek, aktarım) | **65/65 PASS** | `scripts/faz4-ab/ab.mjs`, FAZ 6 derlemesine karşı, yeni yerel DB `biletfeed_faz6ab` + taze sentetik tohum |
| Oturum iptali (iptal sonrası 401, diğer kullanıcı etkilenmez) | PASS (A/B içinde) | aynı |
| Atomik bilet aktarımı, QR rotasyonu | PASS (A/B içinde, aktarım kabulü token yeniler) | aynı |
| Feed yayın kapısı (detay, liste, arama, raflar, kaydedilenler, ilgili etkinlikler, sayaçlar) | PASS | entegrasyon `feed-visibility` (10 test) |
| Admin rol ayrımı | Sentetik `ROLE_ADMIN` (izin listesi boş) `/admin/feed`'e erişemedi (`/?error=unauthorized`); süper admin erişti | curl, yerel |
| Raf API izinleri | GET `feed.view`, PUT `feed.manage` + CSRF (kod + mevcut guard) | kod incelemesi; HTTP ile 403 testi **yapılmadı** |
| Entegrasyon paketi | **85/85** (9 dosya) | PostgreSQL 16.14 |
| Birim | **819 geçti, 85 atlandı** (atlananlar DB/emülatör gerektiren testler) | `npm test` |

Değişmeyen ve önceki fazlarda doğrulanan korumalar, FAZ 6'da kodlarına dokunulmadı:
- UTC güvenli iptal, alt alan çerezleri, hidrasyon form koruması.
- IBAN/CSV izinleri, CSV formül enjeksiyonu.
- Embed izin listesi, SSRF, Preview sağlayıcı korumaları.

Eski e-posta bilet bağlantıları ve token'ların log/analytics/referrer'a sızması bu fazda **yeniden test edilmedi**. Kod değişmedi; `Referrer-Policy: strict-origin-when-cross-origin` staging başlıklarında doğrulandı.

Sentetik ziyaretçi/kullanıcı/organizatör/admin akışları tarayıcıda ayrıca Lighthouse ve axe ile gezildi (bkz. §8, §10). Satın alma uçtan uca **yapılmadı** (finansal bekleme).

## 12. PostgreSQL 18

**Yapıldı (kullanıcı onayıyla, 2026-12-10).**
- **Kurulum:** `brew install postgresql@18` → **18.7**, production ile aynı ana/alt sürüm. Keg-only kuruldu; arka plan servisi başlatılmadı.
- **İzole küme:** `initdb` ile scratchpad'de, port 55433. Production'a veya Neon'a dokunulmadı; G02/G03 dalda yok.
- **Entegrasyon paketi:** PG 18.7'de **85/85** (9 dosya). Testlerin gerçekten bu kümeye yazdığı istatistikle doğrulandı (309 ekleme / 95 silme). PG 16.14'te de 85/85.
- **Şema:** proje yönergesine uygun olarak `prisma db push` ile kuruldu, PG 18'de hatasız.
- **Bulgu — sürümden bağımsız:** `prisma migrate deploy` boş bir veritabanında ilk migration'da (`20260623000000_organizer_panel_full`) `relation "organizers" does not exist` ile durdu. Migration zincirinde temel şemayı oluşturan bir baseline yok; ilk dosya tabloların var olduğunu varsayıyor. Bu PG 18'e özgü değil; PG 16'da da aynı olur.
  - Production etkilenmez: mevcut veritabanı yalnız yeni migration'ları uygular.
  - Etkilenen durum: sıfırdan ortam kurulumu (felaket kurtarma, yeni staging) migration'larla yapılamaz.
  - Şema onarımı veya baseline migration'ı **eklenmedi**; ayrı onay gerektirir.
- A/B güvenlik regresyonu (65/65) yerel sunucuyla PG 16'da koşuldu; PG 18'de **tekrarlanmadı**.

## 13. CI

`test-and-build` (GitHub Actions) yalnız `main` hedefli PR'da çalışıyor; #19 ve main üzerinde **kırmızıydı**. Neden: `lib/auth/logout-cleanup.test.ts` `@vitest-environment jsdom` kullanıyor, `jsdom` ise `package.json`'da yok (yerelde vitest'in isteğe bağlı eşi olarak kalmıştı). CI'da `npm ci` sonrası "Cannot find package 'jsdom'" ile worker açılamıyordu. Düzeltme FAZ 6'da (`b266f30`): test bellek içi Storage ile yazıldı, yeni bağımlılık eklenmedi, `node_modules/jsdom` geçici olarak kaldırılarak doğrulandı. Not: düzeltme yalnız FAZ 6 dalında; #19'un CI'ı, zincir main'e alınana kadar kırmızı görünmeye devam eder.

## 14. Sürüm adayı ve paket

- **Entegre Preview:** `staging/launch-03` ← `design/faz6-platform-integrity` (`--no-ff`, commit `bea0b0e`), dağıtım `dpl_B4DfsrKJV1jGcKjfmZCZ1xcHdHQv` **READY**. FAZ 1–6'nın tamamını içerir.
  - Staging'de doğrulananlar: robots `Disallow: /`, `X-Robots-Tag: noindex, nofollow`, filtreli feed `noindex, follow` ve 200 (FAZ 5 feed sayfası staging'de açılıyor).
  - Staging veri tabanındaki haber içeriği ayrıca gözden geçirilmedi.
  - Not: son iki commit (`dbba49d`, `8bbe483`) staging'e alınmadı; FAZ 6 dal Preview'ında yer alacak.
- **PR sırası:** #19 FAZ 1 (← main) → #20 FAZ 2 → #21 FAZ 3 → #22 FAZ 4 → #23 FAZ 5 → **FAZ 6 PR** (← `design/faz5-feed-experience`).
- **Son commit:** `design/faz6-platform-integrity` ucu (bkz. PR).
- **Migration farkı:** `origin/main...HEAD` ve staging'de **0 dosya**. Production build'i migration çalıştırmaz.
- **Finans farkı (FAZ 6):** 0. Önceki fazlardaki finans dokunuşları (CSV formül koruması, IBAN izinleri, sipariş listeleri) kendi raporlarında.
- **Yeni env değişkeni:** yok. Kullanılanlar: `VERCEL_ENV` (Vercel otomatik).
- **Güvenli geri alma:**
  - Vercel'de önceki production dağıtımına "Instant Rollback" — kod/şema değişikliği yok, migration olmadığı için DB geri alması gerekmez.
  - Kod düzeyinde FAZ 6 commitleri tek tek `git revert` edilebilir; hiçbiri auth, QR veya oturum iptali kodunu değiştirmiyor.
  - **Auth ve QR düzeltmeleri FAZ 1–4'te.** FAZ 6'yı geri almak onları etkilemez. Bütün zinciri geri almak gerekirse FAZ 4 güvenlik commitleri ayrı tutulmalı.

## 15. Finansal bekleme

Ertelenenler (dokunulmadı): iyzico Sandbox, gerçek ödeme, 3DS değişikliği, Paraşüt aktivasyonu, gerçek fatura, G02/G03, finansal onarım, payout, gerçek iade, anahtar rotasyonu. `WALLET_ENABLED` kapalı. **Canlı satış: NO-GO.**

## 16. Açık maddeler

1. **Ana sayfa mobil Lighthouse performansı** 75 (hedef 95). LCP simülasyonu 5.3–6.4 sn, gerçek tarayıcıda 276 ms. Kök neden izolasyonu gerekiyor.
2. **`/profil/kayitlar` tarayıcı ölçümü:** Firebase Auth Emulator ile yeniden kurulmalı.
3. **Migration zincirinde baseline yok:** boş veritabanına `migrate deploy` çalışmıyor (sürümden bağımsız). Sıfırdan kurulum için baseline migration'ı onay gerektirir. A/B regresyonu PG 18'de tekrarlanmadı.
4. **Gerçek cihaz testleri** (iOS Safari, Android Chrome; klavye, safe-area, QR kamera tarama): cihaz yok, yapılmadı. Emülasyon gerçek cihaz yerine sayılmadı.
5. **Açık tema logo okunurluğu:** tek renkli logo varlığı (marka dosyası) gerekli.
6. **VideoObject `uploadDate`:** gerçek tarih kaynağı yok. Alan eklemek migration ister.
7. **Video rafı konumu / manşet sabitleme:** DB alanı gerekir, migration onayı ister.
8. **#19 ve main CI** kırmızı. Düzeltme FAZ 6'da; zincir main'e girince yeşillenir.
9. **Eski e-posta bilet bağlantısı ve token sızıntısı** yeniden test edilmedi (kod değişmedi).
10. **INP saha verisi yok;** yalnız laboratuvar ölçümü.
11. `8bbe483` (admin 320 px düğme) tarayıcıda yeniden ölçülmedi.
12. **Raf API'sinin izinsiz kullanıcıya 403 vermesi** HTTP ile test edilmedi (mevcut guard kullanılıyor).

## 17. FAZ 7 hazırlığı

Finansal aktivasyon başlatılmadı. FAZ 7 için önkoşullar: iyzico Sandbox anahtarı (kullanıcıdan), G02/G03 için ayrı onay (PG 18.7 yerel kümesi hazır), gerçek cihaz QR testi.
