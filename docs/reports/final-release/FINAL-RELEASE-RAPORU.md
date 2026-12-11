# FINAL RELEASE CLOSURE — FAZ 1–6 bütünleşik release adayı

Tarih: 2026-12-11 · Hazırlayan: Claude (Claude Code) · Kapsam: kapanış; yeni faz veya modül yok.

**Kısa sonuç:**
- **ÜRÜN SÜRÜMÜ: GO (koşullu).** Koşullar: production merge için kullanıcı onayı ve §16'daki sıra.
- **TİCARİ SATIŞ: NO-GO.** Finansal entegrasyonlar başlatılmadı; ayrıntı §18.

Bu rapordaki bütün testler yerel, izole ortamda ve sentetik veriyle yapıldı (aksi belirtilmedikçe). Production veritabanına, `_prisma_migrations`'a, ödeme veya fatura sağlayıcısına yazma yapılmadı; gerçek müşteriye e-posta gönderilmedi. Atlanan ve çalıştırılmayan testler açıkça "çalıştırılmadı" diye yazıldı.

---

## 1. Final commit

| | |
|---|---|
| Release dalı | `release/faz1-6-rc1` = `design/faz6-platform-integrity` |
| **Final kod commit'i** | **`d273aae`** |
| Taban | `main` @ `576e2d8` |
| Yapı | Doğrusal 134 commit, merge commit yok |
| Staging | `staging/launch-03` @ `c252735` (d273aae'nin merge'ü; dosya farkı 0) |

Bu kapanış çalışmasında eklenen commitler:

| Commit | Ne | Neden |
|---|---|---|
| `a863aac` | Ana sayfa: `(home)/loading.tsx` kaldırıldı; şablon fade'i yalnız istemci içi gezinmede | Mobil LCP 6,2 sn → 0,8 sn (§4) |
| `338cdc0` | Liste ve biletlerim sayfalarında ilk kart görseli `priority` | Şehir ve biletlerim LCP |
| `06f6594` | Açık temada arayüz logosu `logo-mono-black` | §9 marka maddesi |
| `5dfe547` | Şehir/kategori BreadcrumbList; VideoObject yalnız gerçek `uploadDate` ile | SEO; uydurma tarih yok |
| `3e235ef` | Token taşıyan bilet sayfalarında `Referrer-Policy: no-referrer` başlığı | Gerçek Chrome'da Referer ile token sızıntısı bulundu (§10) |
| `113f18b` | Profil menüsünün erişilebilir adı görünen adla eşleşir; kayıtlar sayfasında başlık sırası | axe `label-content-name-mismatch` (WCAG 2.5.3), `heading-order` |
| `f6e050d` | Panel yönlendirme testi kök alan adı env'ine bağımlı değil | Gerçek CI'da kırmızıydı (§2) |
| `a5fad53` | Panel/admin tablolarında görünmez "İşlemler" başlığı sayfayı taşırmasın | Organizatör etkinlik tablosunda 1024 px'te 126 px yatay kayma |
| `c12785c` | Etkinlik detay kapağı yüklenmeden yerini ayırır | Soğuk önbellekte CLS 0,221 → 0,025 |
| `d273aae` | Token yollarında `no-referrer` `vercel.json`'da da | Staging'de bulundu: Vercel'de `vercel.json` genel kuralı `3e235ef`'in başlığını eziyordu (§3, §10) |

---

## 2. PR ve CI

| PR | Dal → hedef | Durum |
|---|---|---|
| **#27** | `release/faz1-6-rc1` → `main` | **Açık.** `d273aae` üzerinde `test-and-build` **yeşil**, Vercel Preview başarılı. **Merge = production deploy; onay bekliyor.** |
| #19–#24 | FAZ 1–6 yığını (#19 → main, diğerleri bir öncekine) | Açık. `ci.yml` yalnız main'i hedefleyen PR'larda çalıştığı için #20–#24 hiç CI almamıştı; #27 bu boşluğu kapatır. |
| #25 | `fix/ci-logout-test-jsdom` → `main` | Açık, CI **yeşil**. Main'deki kırmızı (jsdom yok → logout-cleanup testi) bununla kapanır. |
| #26 | `ops/db-bootstrap-baseline` → `main` | Açık. CI kırmızı **yalnız main'den gelen jsdom sorunu yüzünden** (aynı hata). #25 main'e girince yeniden çalıştırılmalı. |
| #13, #16 | Eski, kapsam dışı | Dokunulmadı. |

#27'deki CI geçmişi:
1. İlk koşu (`113f18b`) **kırmızı.** `panel-auth-redirect.test.ts` testi `panel.localhost`'un panel alanı sayılmasını bekliyordu. CI'da `NEXT_PUBLIC_ROOT_DOMAIN=biletfeed.com` tanımlı olduğu için bu doğru değil. Ürün hatası değil, ortama bağlı bir test hatası. `f6e050d` ile düzeltildi: test silinmedi ya da atlanmadı; her iki ortam da açıkça test ediliyor.
2. `a5fad53`: `test-and-build` **yeşil** (2 dk 17 sn); Vercel Preview başarılı.
3. `c12785c` ve `d273aae`: `test-and-build` **yeşil** (son koşu 2 dk 25 sn).

Hiçbir zorunlu kontrol kaldırılmadı, branch koruması değiştirilmedi, test atlanmadı.

**Merge stratejisi önerisi (yığın kırılmadan):**
1. #25'i main'e merge edin (yalnız test dosyası; production davranışı değişmez). Main CI yeşile döner.
2. #27'yi **tek seferde** merge edin. Tek production deploy olur, bütün güvenlik düzeltmeleri birlikte girer.
3. #19–#24'ün commitleri o anda main'de olur. GitHub onları otomatik "merged" göstermezse her biri #27'ye bağlantı verilerek **kapatılır, silinmez**. Dallar ve geçmiş kalır.
4. #26 ayrı PR olarak kalır. Production etkisi yoktur (yalnız boş veritabanı kurulum betiği).

Alternatif sıralı yol: #19 → main, ardından #20…#24'ün tabanı main'e çevrilerek sırayla merge. Bu, 6 ayrı production deploy demek ve ara durumlar test edilmedi. **Önerilmez.**

---

## 3. Staging bağlantısı

- **Dal / dağıtım:** `staging/launch-03` @ `c252735` → `dpl_6eof9Fkfbu38wsWgVGiH3aFhKxyU`, READY.
- **Sabit adres (Vercel SSO korumalı):** https://biletfeed-git-staging-launch-03-shenteam1.vercel.app
- **Commit ↔ dağıtım eşleşmesi:** Dağıtım meta verisindeki `githubCommitSha` = `c252735`. Bu commit `d273aae`'nin merge'ü; `git diff d273aae c252735` boş. `dbba49d` ve `8bbe483` dahil.
- **Veritabanı:** İzole staging Neon dalı. Preview build'i migration çalıştırmaz.

**Gerçek tarayıcı denetimi (Chrome, ölçüm `c12785c` dağıtımında; sonraki commit yalnız `vercel.json`):**
- Sayfalar: `/`, `/feed`, `/sehirler/istanbul`.
- Kombinasyon: açık/koyu tema × 320/375/390/1280 px = **24.**
- Yatay taşma: **24/24'te 0 px.**
- axe (WCAG 2.0/2.1/2.2 A–AA): **24/24'te 0 ihlal.**
- Temalar: `dark` sınıfı tema çerezine göre doğru.
- Ana sayfa: hero bölümünün erişilebilir adı "Ana sayfa hero"; slider ve önceki/sonraki düğmeleri yerinde.

**Başlıklar (`d273aae` dağıtımı):**
- Preview: `robots.txt` → `Disallow: /`; yanıt başlığı `X-Robots-Tag: noindex, nofollow`. HTML'deki `meta robots` "index, follow" olsa da başlık önceliklidir; production robots değişmedi (`VERCEL_ENV` ile).
- **Bulgu ve düzeltme — `Referrer-Policy`:** `c12785c` dağıtımında `/bilet/...` yanıtı `strict-origin-when-cross-origin` idi. `vercel.json`'daki genel kural `next.config`'i eziyordu, yani `3e235ef` yerelde çalışıyor ama Vercel'de (production dahil) etkisizdi. `d273aae` ile düzeltildi. Doğrulama:
  - `/bilet/…`, `/davetiye/…`, `/biletlerim/:id/yazdir`, `/eventjoy/i/…` → `no-referrer`.
  - `/`, `/biletlerim`, `/feed`, `/etkinlik/…` → `strict-origin-when-cross-origin`.
  - `X-Frame-Options: DENY` ve `X-Content-Type-Options: nosniff` her yolda korunuyor.

**Lighthouse (mobil, tekrar ziyaret, 3 koşu medyanı, staging):**
| Sayfa | Perf | LCP | CLS |
|---|---|---|---|
| `/` | **100** | 1024 ms | 0 |
| `/feed` | **100** | 1007 ms | 0 |

Not: Staging'deki sentetik etkinliklerin hero banner'ı render edilemiyor; `/api/banners/render` 302 ile statik kapak görseline yönleniyor (catch yolu). Bu yüzden banner'ın CDN önbelleği (`s-maxage`) staging'de **doğrulanamadı.** Production'da şu an ana sayfada banner yok. Gerçek kapaklı bir etkinlikle production'da ölçülmesi açık madde.

**Doğrulanamayan — `/admin/feed` oturumlu görünümü (staging):**
- Staging admin oturumu, kullanıcının Firebase girişi gerektiriyor; parola girilmedi.
- Oturumsuz erişim 8/8 kombinasyonda `/giris`'e yönlendi (koruma çalışıyor).
- Oturumlu `/admin/feed` aynı kodla **yerelde** ölçüldü (final derleme, 320/375/390/768/1024/1280 × iki tema): taşma 0, axe temiz (§6, §17).
- Staging'de oturumlu ölçüm **çalıştırılmadı.**

---

## 4. Ana sayfa — önce / sonra (mobil)

**Ölçüm koşulları:**
- Lighthouse 13.8 node API, simüle kısıtlama (Moto G Power/4G), headless Chrome.
- Yerel production derlemesi; aynı veri ve cihaz profili.
- Her koşudan önce tarayıcı önbelleği temizlendi.
- Her senaryo **3 koşu, medyan.**
- "İlk ziyaret" = çerez yok. "Tekrar ziyaret" = çerez onayı ve şehir çerezi var.

**Kök neden (trace ile bulundu):**
- `app/(site)/(home)/loading.tsx` bir Suspense sınırı oluşturuyordu. Hero, gizli bir `<div id="S:0">` içinde akıp React 19.2'nin ~300 ms'lik açılma kısıtlamasıyla gösteriliyordu.
- Buna ek olarak `app/(site)/template.tsx`'teki `animate-in fade-in` içeriği ilk boyamada opaklık 0'da başlatıyordu. Chrome bu durumda öğeyi LCP adayı saymaz.
- Sonuçta LCP, bütün JS çalıştıktan sonraya düşüyordu; Lantern bunu ~6 sn olarak simüle ediyordu.
- **Slider ve diğer özellikler kaldırılmadı.** Yalnız `loading.tsx` silindi ve fade yalnız istemci içi gezinmeye bırakıldı.

| Senaryo | Önce | Sonra |
|---|---|---|
| Tekrar ziyaret (hero görseli yok) | perf **73**, LCP **6204 ms**, TBT 259, CLS 0 | perf **99**, LCP **830 ms**, TBT 135, CLS 0 |
| İlk ziyaret | 98 / 808 ms (LCP öğesi çerez bildirimi — yanıltıcı) | 98 / 856 ms |
| Tekrar ziyaret, gerçek hero görseliyle (final derleme) | — | perf **93**, LCP **3196 ms**, CLS 0 |
| **Staging Preview** (Vercel fra1, tekrar ziyaret) | — | perf **100**, LCP **1024 ms**, CLS 0 (banner 302 → statik görsel; §3 notu) |
| İlk ziyaret, gerçek hero görseliyle (final derleme) | — | perf **94**, LCP **2979 ms**, CLS 0,015 |

**Hedef (95+, LCP ≤ 2500 ms) yerelde, gerçek hero görseliyle karşılanmadı.** Kalan gerçek teknik neden:
- LCP öğesi hero banner görseli `/api/banners/render/[id]?v=mobile`.
- Görsel erken keşfediliyor (kaynak yükleme gecikmesi 14 ms) ve `fetchpriority=high` taşıyor.
- Süre tamamen **kaynağın yüklenmesi** (480 ms gözlenen). Yerelde CDN olmadığı için sharp her istekte görseli yeniden üretiyor.
- Production ve Preview'da yanıt `Cache-Control: public, s-maxage=604800` ile CDN'den gelir; bu durumun staging'deki ölçümü §3'te.

Sonsuz optimizasyon döngüsüne girilmedi.

---

## 5. Diğer sayfalar (mobil, tekrar ziyaret, 3 koşu medyanı, final derleme)

| Sayfa | Önce | Sonra | LCP (sonra) | CLS | Değişiklik |
|---|---|---|---|---|---|
| `/feed` | 88 | **100** | 1067 ms | 0 | Şablon düzeltmesi (§4); staging 100 / 1007 ms |
| `/feed/[slug]` | 91 | **100** | 1064 ms | 0 | Şablon düzeltmesi |
| `/etkinlik/[slug]` | 92 | **100** | 1286 ms | 0 | Şablon düzeltmesi + kapak yer ayırma (`c12785c`) |
| `/sehirler/istanbul` | 94 | **100** | 1441 ms | 0 | İlk kart görseli `priority` |
| `/biletlerim` | 91 | **96** | 2716 ms | 0 | "Sıradaki" kart kapağı `priority` |
| `/profil/kayitlar` | ölçülemiyordu | **78** | 5849 ms | 0 | §8 |

**Notlar:**
- **Feed ölçüm verisi:** Sentetik feed kapakları (`/faz5-sentetik/*.png`) depoda yok. Temiz kurulumda 400 dönüp bileşen istemcide yedek görsele geçtiği için ilk final ölçümde feed 85 göründü. Bu kod gerilemesi değil, test verisi eksiği. Kapaklar yalnız test kopyasında üretilip (git'e girmez) yeniden ölçüldü: 100.
- **`/profil/kayitlar` LCP:** `ProfileLayoutClient` istemci tarafı kimlik doğrulaması bitene kadar iskelet gösteriyor; liste ondan sonra çiziliyor. Düzeltmek kimlik doğrulama akışını değiştirmek demek. "Düşük riskli" kapsamında değil; açık madde.
- **Etkinlik sayfası CLS:** Tek koşuluk ilk ziyaret taramasında 0,238 (mobil) ve 0,393 (masaüstü) görüldü. Sebebi bulundu: kapak görselinin yeri ayrılmıyordu; sunucu görsel önbelleği soğukken içerik ~252 px itiliyordu. Bu hata **main'de (production'da) da mevcut.** `c12785c` ile düzeltildi: soğuk önbellekte mobil 0,221 → 0,025, masaüstü 0,005.

Kapsam dışında bırakılanlar (brief gereği): framework yükseltmesi, yeni önbellek servisi, production yük testi, özel verinin paylaşımlı önbelleğe alınması.

---

## 6. Erişilebilirlik (axe-core 4.14.1)

- **Genel tarama (final derleme):** 12 sayfa × 2 genişlik (375, 1280) × 2 tema = **48 kombinasyonun hepsi temiz.**
- **`/profil/kayitlar`** (mobil/masaüstü × açık/koyu, oturumlu):
  - Masaüstü 0 ihlal.
  - Mobilde 1 **moderate** best-practice bulgusu: `region`. "Ana içeriğe geç" bağlantısı landmark dışında. Site genelinde ortak bir desen, WCAG ihlali değil; açık madde.
- **Bu çalışmada düzeltilenler:**
  - Profil menüsü düğmesi (**serious**, WCAG 2.5.3): oturum açık her sayfada, xl masaüstünde.
  - Kayıtlar sayfası başlık sırası (`heading-order`).

---

## 7. Birim testler

**Kapsam (hangi commit'te ne koştu):**
- Temiz `npm ci` + tsc + test + build: ayrı worktree'de `a5fad53` üzerinde. Aynı adımlarla PG 18.7 entegrasyon, A/B, QR, raf, mobil denetim ve axe de bu commit'te koştu.
- Sonraki iki commit dar kapsamlı:
  - `c12785c`: tek bileşen (kapak oranı).
  - `d273aae`: `vercel.json` + test.
- Bu iki commit için etkilenen testler tekrarlandı: tam birim takımı (**834 geçti / 85 atlandı**), tsc, build, CLS ölçümü. Ayrıca gerçek CI (`test-and-build`, temiz `npm ci` + build) **`d273aae` üzerinde yeşil.**
- Staging Preview tarayıcı ve başlık denetimi (§3) tekrarlandı.
- DB katmanına dokunulmadığı için entegrasyon, A/B ve QR yeniden koşturulmadı.

**`a5fad53` temiz çalıştırma sonuçları:**

- `npm ci`: 762 paket, kurulum başarılı.
- `npx tsc --noEmit`: **0 hata** (temiz checkout; iCloud " 2"/" 3" kopyaları yok).
- `npm test`: **129 dosya geçti, 9 atlandı; 824 test geçti, 85 atlandı.** Atlanan 85 test, DB gerektiren entegrasyon testleri; §8'de ayrıca çalıştırıldı.
- `SKIP_MIGRATE=true npx next build`: başarılı.
- CI ortam değişkenleriyle (`NEXT_PUBLIC_ROOT_DOMAIN=biletfeed.com` …) tam takım da yeşil.

---

## 8. PostgreSQL 18.7 entegrasyon

- Sürüm: PostgreSQL **18.7** (Homebrew), izole küme, port 55433.
- `npm run test:integration` → **9 dosya, 85/85 geçti.**
- Boş veritabanında bootstrap (§11) sonrası da 85/85.

**`/profil/kayitlar` tarayıcı testi — 18/18 geçti:**
- Ortam: gerçek Chrome, sunucunun imzaladığı sentetik oturumlar.
- İstemci Firebase SDK'sı için buluta hiç bağlanmayan `demo-` önekli yapılandırma kullanıldı. Kimlik doğrulama koruması kaldırılmadı.
- Firebase Auth Emulator kodu bu dalda değil (`test/gorev-08-2-auth-emulator`), bu yüzden kullanılamadı.

Doğrulananlar:
- **Erişim:** Oturumsuz erişim girişe yönlenir. A'nın 14 kaydı iki sayfada (12 + 2) eksiksiz listelenir.
- **Yayında olmayan içerik:** Başlığı görünmez; yalnız sayısı bildirilir.
- **Kaldırma:** Kayıt silinir. Çift/üçlü tıklama tek DELETE isteği üretir; kayıt geri eklenmez (DB ile doğrulandı).
- **Hesap izolasyonu:**
  - B, A'nın kayıtlarını göremez.
  - Aynı tarayıcıda hesap değişince önceki veri görünmez; geri tuşu da göstermez.
  - A'nın DELETE isteği B'nin kaydını etkilemez.
- **Oturum iptali:** Eski çerezle sayfa girişe yönlenir, API 401 döner.
- **Önbellek ve indeksleme:** `private, no-store` + `noindex`.
- **Görsel:** Ekran görüntüleri mobil/masaüstü × açık/koyu; yatay taşma 0 px.

---

## 9. A/B veri izolasyonu (PG 18.7)

- `scripts/faz4-ab` paketi, final derleme, PG 18.7 → **65/65 geçti.**
- Kapsam: profil, bilet, QR, PDF, görsel, sipariş, bildirim, favori, takip, destek, aktarım, oturum iptali.

**Raf API yetki matrisi (gerçek HTTP) — 22/22:**
- Oturumsuz GET ve PUT: 403.
- Normal kullanıcı ve organizatör: 403.
- Yalnız `feed.view` yetkili admin: okur (200), yazamaz (403).
- `feed.manage` yetkili admin: okur ve yazar (200).
- Başka yetkileri olan admin: 403.
- Yabancı Origin ve Origin/Referer'sız istek (CSRF): 403.
- Geçersiz gövde 400, eksik raf listesi 409.
- Yetkisiz denemelerden sonra raf sırası değişmedi; test sonunda özgün sıra geri yüklendi.
- Yanıtlar `private, no-store`.
- Yetkiler genişletilmedi; `FEED_DAILY_AUTOPUBLISH` değiştirilmedi.

---

## 10. QR ve e-posta bileti (PG 18.7, sentetik) — 29/29

| Kontrol | Sonuç |
|---|---|
| Geçerli bilet doğrulanır; girişte `entry_count=1` | PASS |
| Aynı bilet ikinci kez okutulamaz (USED) | PASS |
| Kullanılmış / iptal / iade / başka etkinlik bileti reddedilir | PASS |
| Başka organizatörün kapısı bileti doğrulayamaz | PASS |
| Kullanıcı oturumu ve oturumsuz istek kapı doğrulaması yapamaz (401) | PASS |
| **Eşzamanlı:** 2 kapı oturumu, 12 paralel okutma → tam 1 giriş | PASS |
| Geçerli **eski e-posta bilet bağlantısı** açılır; `private, no-store`, `noindex` | PASS |
| Yanlış token ile bağlantı 404 | PASS |
| **Aktarım:** kabulde token yenilenir; **eski QR reddedilir**; **yeni sahibin QR'ı geçerli** | PASS |
| Aktarım sonrası eski e-posta bağlantısı 404; yeni bağlantı açılır | PASS |
| **Eski sahip** yeni QR görselini ve PDF'i alamaz (404) | PASS |
| Yeni sahip PDF ve QR görselini alır; yanıt `private, no-store` | PASS |
| Kapı (scanner) oturumu bilet belgesi indiremez — **doğrulama ve indirme yetkisi ayrı** | PASS |

**Token sızıntısı (gerçek Chrome + sunucu logu):**
- **Bulgu:** Bilet sayfasındaki `<meta name="referrer" content="no-referrer">`, `<head>`'deki önden yüklemelerden sonra geldiği için yetmiyordu. Sayfa başına 38 aynı köken alt kaynak isteği (font, CSS, script) tam URL'yi, yani token'ı, Referer olarak gönderiyordu.
- **Düzeltme:** `3e235ef` — HTTP başlığı ile `no-referrer`.
- **Sonuç:** Referer'da token **0**, istek URL'lerinde 0, analitik gövdelerinde 0, sunucu logunda 0. Analitik yolları `/bilet/[gizli]` olarak temizleniyor.
- **Vercel'de ikinci bulgu:** `vercel.json` genel kuralı bu başlığı eziyordu. `d273aae` ile düzeltildi ve staging'de başlık seviyesinde doğrulandı (§3). Staging'de geçerli bilet token'ı olmadığından Chrome alt istek taraması staging'de değil, yerelde yapıldı.

Kısıtlar korundu:
- Gerçek müşteri bileti iptal edilmedi.
- Toplu token rotasyonu yapılmadı; imzalama sırları değiştirilmedi.
- E-posta gönderilmedi.
- Bu raporda gerçek token yok.

---

## 11. Felaket kurtarma — bootstrap ve ayrı PR (#26)

İki senaryo ayrı ele alındı:

- **A. Mevcut production DB'nin güncellenmesi:**
  - Bu release'te **migration yok** (`prisma/` farkı 0 dosya).
  - Production'da `migrate deploy` hiçbir şey uygulamaz.
  - `_prisma_migrations`'a elle INSERT/UPDATE/DELETE yapılmadı.
  - Uygulanmış migration dosyaları ve Prisma şeması değiştirilmedi.
- **B. Boş DB'den kurulum (#26, `ops/db-bootstrap-baseline`):**
  - **Neden gerekli:** Migration geçmişi boş DB'de baştan oynatılamıyor.
  - **Çözüm:**
    - `prisma/bootstrap/00-baseline.sql`: `17cfe23^` şemasından `migrate diff --from-empty` + boş `_prisma_migrations` tablosu.
    - Ardından standart `prisma migrate deploy`.
  - **Betik:** `scripts/db/bootstrap-empty-database.ts`; `--dry-run` / `--confirm` destekler.
  - **Betiğin reddettiği hedefler:** production (`VERCEL_ENV=production`), `DATABASE_URL` ile aynı DB (pooler farkı yok sayılarak) ve geçmişi olmayan dolu DB (çıkış kodu 2).

**PG 18.7 doğrulaması:**

| Senaryo | Sonuç |
|---|---|
| Boş DB | 39/39 migration uygulandı, checksum'lar 39/39 eşleşti |
| Yeniden çalıştırma | DDL yok, şema hash'i aynı |
| Production kopyası simülasyonu | Yalnız deploy; şema ve veri aynı, gereksiz DDL yok |
| G02/G03 | Dahil değil |
| Veri kaybı | Yok |
| Entegrasyon takımı (bootstrap edilmiş DB) | 85/85 |

**Ayrı konu olarak açık:** Production şemasıyla `schema.prisma` arasındaki 49 satırlık fark. Bootstrap DB'de kalan 50 ifadelik fark aynı kategorilerde. Production şeması onarılmadı.

---

## 12. Production migration farkı

- **0.** `git diff origin/main..d273aae -- prisma/` → dosya yok.
- Oturum iptali migration'ı (`20261207000000_auth_session_revocation`) zaten main'de.
- G02/G03 dahil değil.

## 13. Finansal fark

Para hareketini etkileyen kod farkı yok. Değişen dosyalar:
- `app/api/admin/accounting/export`, `app/api/admin/bank-refunds`, `lib/accounting/exports.ts`, `lib/services/accounting-admin.ts` ve 4 admin bileşeni.

Değişikliklerin hepsi şunlar:
- IBAN, yalnız `finance.iban.view` yetkisiyle tam görünür; diğer adminlere maskeli gösterilir.
- Dışa aktarma ve iade listesi yanıtları `Cache-Control: private, no-store`.
- Metin ve terminoloji düzenlemeleri.

**Ödeme, iade, komisyon, hakediş ve fatura hesaplama mantığı değişmedi.**
- iyzico, Paraşüt ve Tosla dosyalarına dokunulmadı.
- `WALLET_ENABLED` kapalı.
- Yeni zorunlu env değişkeni yok (`.env.example` farkı 0).

---

## 14. Geri alma planı

**Instant Rollback koşulsuz güvenli değildir.** Bu release'teki güvenlik düzeltmelerinin çoğu yalnız bu release'te var. Mevcut production dağıtımına dönmek şunları **yeniden açar:**
- Admin yetki kapanışı (granüler yetkiler, tam IBAN, e-posta araması, QR anahtarı sızıntısı).
- `/profil` sunucu oturum kapısı.
- Bilet sahipliği ve kullanılamayan bilete belge üretilmemesi.
- Atomik aktarım kabulü, bilete özel token yenileme ve aktarım iptali.
- Analitikte bilet yollarının gizlenmesi ve Referer koruması.
- Feed yayından kaldırma görünürlüğü.

Şema değişikliğinin olmaması tek başına geri almanın güvenli olduğunu kanıtlamaz. Yeni kodun ürettiği veriler eski kodla birlikte kalır: yenilenmiş bilet token'ları, aktarım durumları, oturum iptal zaman damgaları, raf ayarları, kayıtlı haberler. Eski kodda oturum iptali kontrolü main'de mevcut, ama aktarım ve QR kuralları değil.

**Sıra:**
1. **Önce ileri düzeltme (forward-fix).** Sorun dar ise tek commit'lik düzeltme ve aynı CI + Preview kapısı.
2. **Geri alma adayı gerekiyorsa** güvenlik düzeltmelerini koruyan bir aday kullanılmalı:
   - Sorunlu özellik commit'i `git revert` ile geri alınır; release'in kalanı yerinde kalır.
   - Geri alma adayı da #27 gibi PR + CI + Preview'dan geçer.
3. **Bakım modu:** Kod tabanında hazır bir bakım modu **yok.** Ciddi bir veri bütünlüğü riski olursa seçenekler:
   - Vercel'de geçici yönlendirme ya da statik bakım sayfası. **Kullanıcı onayıyla** proje ayarı değişikliği olur.
   - Ya da yalnız etkilenen uç noktaların kapatılması.
   - Önceden hazırlanmadığı için bu bir açık maddedir.
4. **Instant Rollback** yalnız site tamamen erişilemez durumdaysa son çare olarak kullanılmalı. Kullanılırsa:
   - Yukarıdaki güvenlik açıklarının geri geldiği kabul edilmeli.
   - En kısa sürede ileri düzeltmeye geçilmeli.

---

## 15. Fiziksel cihaz testleri

**Çalıştırılmadı.** Bu oturumda gerçek bir iOS ya da Android cihaz yoktu. Bütün mobil sonuçlar headless Chrome emülasyonu; **PASS olarak sayılmadı.**

Ticari kabulün ön koşulu olarak açık kalanlar:
- Gerçek telefonda QR kapı tarayıcısı (kamera, ışık, ekran parlaklığı).
- Klavye ile çentik ve sabit alt bant çakışması.
- Capacitor kabuğu; Safari ve iOS çerez davranışı.
- Gerçek ağda LCP.

---

## 16. Production sürüm sırası

Her adım ayrı onay gerektirir. Hiçbiri yapılmadı.

1. #25'i main'e merge et → main CI yeşil.
2. #27'nin son commit'te CI ve Vercel Preview'ının yeşil olduğunu doğrula.
3. **Kullanıcı onayı** → #27 merge (= production deploy). Production migration yok. Build adımındaki `migrate deploy` uygulanacak migration bulamaz.
4. Deploy sonrası duman testi (salt okunur): ana sayfa, `/feed`, etkinlik detayı, giriş, `robots.txt` (`Allow: /`, `noindex` yok), bir admin sayfası.
5. 24 saat runtime hata ve log izleme (Vercel). Sorun çıkarsa §14.
6. #19–#24'ü #27 bağlantısıyla kapat; geçmiş korunur.
7. #26 (bootstrap) ayrı değerlendirilir; production'a etkisi yok.
8. Ticari satış: §18 tamamlanmadan açılmaz.

---

## 17. ÜRÜN SÜRÜMÜ: GO (koşullu)

**Gerekçe:**
- Kod kalitesi kapıları final commit üzerinde yeşil: temiz kurulum, tip kontrolü, 824 birim test, build, gerçek CI.
- Güvenlik regresyon testleri yeşil: PG 18.7 entegrasyon 85/85, A/B 65/65, QR 29/29, raf 22/22, kayıtlar 18/18.
- Migration farkı 0; finansal hesaplama farkı 0.
- Bu kapanışta bulunan 5 gerçek hata düzeltildi: Referer token sızıntısı (uygulama + `vercel.json` katmanı), menü erişilebilir adı, tablo taşması, kapak CLS'i.
- Staging Preview: 24 kombinasyonda taşma 0 / axe 0; ana sayfa ve feed Lighthouse 100.

**Koşullar:**
- Kullanıcı onayı.
- §16 sırası.
- Fiziksel cihaz testlerinin (§15) ticari kabulden önce yapılması.

## 18. TİCARİ SATIŞ: NO-GO

Bu kapanışta, brief gereği, aşağıdakilerin hiçbiri yapılmadı:
- iyzico Sandbox başlatılmadı; gerçek kart testi yapılmadı; 3DS değiştirilmedi.
- Paraşüt etkinleştirilmedi; finansal belge oluşturulmadı.
- G02/G03 uygulanmadı.
- Gerçek iade, hakediş ve finansal onarım yapılmadı.
- Sağlayıcı anahtarları değiştirilmedi; ücretli servis alınmadı.
- `WALLET_ENABLED` açılmadı.

Satışın açılması için:
- iyzico uçtan uca (Sandbox → canlı, 3DS, iade).
- Paraşüt e-Fatura/e-Arşiv.
- G02/G03 kararı.
- Gerçek cihaz QR testi.

Bunlar en sona bırakıldı. Ticari belgeler (`docs/PROJECT_INSTRUCTIONS.md`, `STATUS.md`) bu kapanışta değiştirilmedi; yeni finansal durum yok.

---

## Açık maddeler (bu release'i engellemez)

1. `/profil/kayitlar` mobil LCP: istemci kimlik doğrulama kapısı (§5).
2. Site geneli "Ana içeriğe geç" bağlantısı için `region` bulgusu (moderate).
3. Bakım modu altyapısı yok (§14).
4. Production şeması ↔ `schema.prisma` 49 satırlık fark (ayrı konu).
5. Firebase Auth Emulator altyapısı ayrı dalda; release'e alınmadı.
6. Sentetik feed kapak dosyaları depoda yok (yalnız yerel ölçümü etkiler).
7. #26 CI'ı #25 sonrası yeniden çalıştırılmalı.
8. Staging'de oturumlu `/admin/feed` ölçümü (yalnız yerelde yapıldı) ve banner CDN önbelleği (§3).
9. Ana sayfa yerel ölçümünde hero banner render'ı (sharp, CDN'siz) LCP'yi 2,9–3,2 sn'ye çekiyor; staging'de bu yol temsil edilmedi.

---

## Ek — Production yayını (2026-12-11, kullanıcı onayıyla)

**Merge ve dağıtım:**
1. #25 main'e merge edildi (merge commit `83b5c30`). Değişen dosya yalnız bir test.
2. #27 main'e merge edildi (merge commit `bdb144b`).
   - Merge öncesi kontrol: main ile release'in birleşik ağacı, release ağacıyla birebir aynıydı (fark 0).
   - `test-and-build` hem PR başında hem main'de yeşil.
3. Production dağıtımı `dpl_68iv1GxZPV6eRD6FRBnrQPyn5p4r` READY. `biletfeed.com` ve bütün alt alan adları bu dağıtıma bağlandı. Production migration uygulanmadı (fark 0).

**Duman testi (salt okunur):**
- 200 dönen sayfalar: `/`, `/feed`, `/sehirler/istanbul`, `/giris`, `/etkinlikler`, `robots.txt`, `sitemap.xml`, bir feed detayı.
- `robots.txt` → `Allow: /`. Production'da `X-Robots-Tag` yok.
- `/bilet/…` → `Referrer-Policy: no-referrer`. Genel sayfalarda `strict-origin-when-cross-origin` ve `X-Frame-Options: DENY`.
- `admin.biletfeed.com` oturumsuz → girişe 307. `/api/admin/feed/shelves` oturumsuz → 403.
- Vercel runtime hataları (yayın sonrası 20 dk): **0.**

**PR'lar:**
- #19 GitHub tarafından otomatik "merged" sayıldı.
- #20–#24 #27 bağlantısıyla kapatıldı. Dallar korunuyor.
- #26 açık; CI'ı #25 sonrası yeniden çalıştırılmalı.

**Açık kalanlar:**
- 24 saatlik izleme.
- Fiziksel cihaz testleri.
- **Ticari satış hâlâ NO-GO** (§18).

### Ek 2 — Ücretli satış kilidi (2026-12-11)

- #29 kullanıcı onayıyla production'a alındı: main `07aea5a`, dağıtım `dpl_52CKZQiLEgMrtF6EmLACnASoc5P4`.
- `PAID_CHECKOUT_ENABLED` varsayılan kapalı; production env'de tanımlı değil, ortam değişikliği yapılmadı.
- Gerçek ücretli siparişle production kilit testi yapılmadı; doğrulama yerel izole PG 18.7'de.
- Tosla kart sayfası kilidi ve satın alma açıklaması #30 ile production'da (main `9d712b8`).
- Ticari satış NO-GO devam ediyor.
