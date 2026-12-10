# Post-production stabilizasyon — 2026-12-11

**Kapsam:**
- Production commit: `bdb144b`
- Dağıtım: `dpl_68iv1GxZPV6eRD6FRBnrQPyn5p4r`

**Nasıl çalışıldı:**
- Bütün production kontrolleri **salt okunur** yapıldı:
  - HTTP GET ve başlık okuma;
  - geçersiz istek gövdesi içeren oturumsuz POST'lar;
  - Neon'da yalnız `SELECT`;
  - Vercel Observability sorguları.
- Gerçek kullanıcı verisi, sipariş, bilet, etkinlik veya ayar değiştirilmedi.
- Raporda kişisel veri veya token yok.

Zaman damgaları UTC (Türkiye = UTC+3).

---

## 1. Production kontrolleri

| Alan | Kontrol | Sonuç |
|---|---|---|
| Ana sayfa, `/etkinlikler`, `/kategoriler`, `/organizatorler`, `/organizator/bkm`, `/feed`, `/feed/[slug]`, `/sehirler/istanbul`, `/istanbul-etkinlikleri`, `/giris`, `/kayit`, `/yardim`, `/sss` | HTTP | 200 |
| Etkinlik detayı (geçmiş etkinlik) | HTTP | 200 |
| Kategori detayı `/kategoriler/[slug]` | HTTP | 404 — **beklenen.** Gelecek tarihli yayında etkinlik olmadığından kategoriler boş; sayfa yalnız etkinliği olan kategorileri gösteriyor. Sitemap'te de kategori yok. |
| Destek | `/destek` → `destek.biletfeed.com` (308) | 200 |
| Hesap, Biletlerim, Siparişlerim, Kaydedilen haberler (`/profil`, `/biletlerim`, `/siparislerim`, `/profil/kayitlar`) | Oturumsuz | Girişe 307 (koruma çalışıyor) |
| Organizatör paneli `panel.` | Oturumsuz | `/baslangic`'e 307 |
| Admin paneli `admin.` | Oturumsuz | Girişe 307 |
| `robots.txt` | İçerik | `Allow: /` + panel/dashboard `Disallow`; `X-Robots-Tag` yok |
| `sitemap.xml` | İçerik | 2435 URL (2345 feed, 26 organizatör, şehirler); etkinlik URL'si 0 (gelecek etkinlik yok) |
| `/api/health` | Gövde | `{"status":"ok"}` |
| `/api/health/ready` | Gövde | `{"status":"ready","checks":{"database":"ok"}}` |
| `/api/auth/health` | Gövde | `{"ok":true}` |

**Oturumlu görünümler doğrulanmadı.** Production'da kullanılabilecek güvenli bir test oturumu yok ve gerçek kullanıcı parolası girilmedi. Doğrulanamayanlar:
- Hesap, Biletlerim, Siparişlerim ve Kaydedilen haberler içerikleri;
- organizatör paneli;
- admin ve süper admin panelleri.

Aynı kod (`d273aae` = production ağacı) yerelde PG 18.7 ile sentetik oturumlarla test edildi (final release raporu §8–§10). Bu, production doğrulaması değildir.

**Küçük bulgu:**
- `/profil/kayitlar` oturumsuz açılınca girişten sonra `/profil`'e dönülüyor; çünkü `redirect` parametresi alt yolu korumuyor (`app/(site)/(account)/profil/layout.tsx`).
- Kullanıcı deneyimi kusuru; güvenlik etkisi yok.
- Düzeltilmedi (yeni geliştirme yapılmadı).

---

## 2. Kararlılık (Vercel Observability + Neon)

**Pencere:** 2026-12-09 22:00 → 2026-12-10 22:10 UTC (yaklaşık 24 saat).
- Yayın `bdb144b` 21:46 UTC'de canlıya geçti. Bu pencerenin yalnız son ~25 dakikası yeni sürüme ait.
- **Bu rapor 24 saatlik yeni sürüm kararlılığını kanıtlamaz.**
- Kesintisiz arka plan izleme yapılmadı; aşağıdaki değerler tek seferlik sorgulardır.

### Fonksiyon çağrıları (production, ~24 saat)

| HTTP | Adet | Kaynak |
|---|---|---|
| 200 | 6413 | |
| **5xx** | **0** | |
| 401 | 1182 | 677 `/api/auth/me` + 664 `/api/auth/panel-me`. Oturumsuz ziyaretçinin oturum sorgusu — bilinen davranış (STATUS "her sayfada 2 adet 401"). 19 `/api/support`, 4 bildirim tercihleri, 3 kapı kodu. |
| 404 | 288 | 463/2 gün `/[cityEtkinlik]` (bilinmeyen şehir adresleri, bot taraması); 43 eski feed adresi; 24 `/odeme/guvenli/[orderId]` (süresi dolmuş ödeme sayfaları, §5) |
| 400 | 25 | 24 `/api/support` (form doğrulaması) |
| 403 | 2 | |

### Diğer göstergeler

| Konu | Sonuç |
|---|---|
| Runtime exception (Vercel `get_runtime_errors`, 24 saat) | 0 küme |
| Runtime log satırı (yayın sonrası 1 saat) | 0. Araç yalnız uygulamanın yazdığı log satırlarını döndürüyor; bu sayı tek başına "hata yok" kanıtı değildir. |
| Prisma P2024 / P1017, Firebase Auth hataları | Log ve hata kümesinde görülmedi (aynı sınırlama geçerli) |
| Cron (24 saat) | 8 cron'un hepsi 200. 277 `gate-open-reminders`, 185 `expire-orders`, 46 `event-reminders-2h`; diğerleri günde 1. Hatalı koşu yok. |
| Gecikme p95 (2026-12-10) | `/feed/[slug]` 602 ms; `/` 296 ms; `/api/auth/me` 293 ms; `/etkinlikler` 104 ms; `/feed` 95 ms; diğerleri < 90 ms |
| Neon (anlık) | 6 bağlantı (1 aktif) / 901 sınır; işlem içinde boşta bekleyen 0; deadlock 0; önbellek isabeti %98,0; boyut 97 MB |
| `pg_stat_statements` | Kurulu değil. "Aşırı sorgu" için sorgu düzeyi istatistik **alınamadı.** Kurulum production DB'de değişiklik olduğu için yapılmadı. |
| `_prisma_migrations` | Son migration 2026-12-09. `finished_at` boş tek kayıt 2026-07-01'deki başarısız ve geri alınmış bir denemeye ait; aynı migration'ın başarılı kaydı var. Prisma'nın olağan geçmişi; elle müdahale gerekmez ve yapılmadı. |
| Görsel yükleme | Bu pencerede yükleme hatası görülmedi; ayrıca ölçülmedi |

**İzleme altyapısı:**
- `/api/health/ready` hazır, ama bir uptime izleyicisine bağlı değil.
- Yeni ücretli hizmet alınmadı.
- Mevcut araçlarla önerilen izleme: Vercel Observability'de 5xx ve fonksiyon süresi; `get_runtime_errors` günlük okuma.
- 24 saatlik kontrol **2026-12-11 22:00 UTC'den sonra** tekrar yapılmalı. Bu oturum o ana kadar arka planda izleme yapmıyor.

---

## 3. Canlı performans (production, Lighthouse 13.8)

**Ölçüm yöntemi:**
- Ortam: biletfeed.com, simüle kısıtlama, headless Chrome, bu makineden.
- Her sayfa 3 koşu; tablolarda **medyan.**
- "Tekrar ziyaret" = çerez onayı + şehir çerezi.
- Yerel ve staging ölçümleriyle karıştırılmamalı (final release raporu §4–§5).

### Mobil

| Sayfa | Perf | LCP | FCP | TBT | CLS |
|---|---|---|---|---|---|
| `/` | **99** | 1781 ms | 1063 ms | 85 ms | 0,015 |
| `/feed` | **98** | 2036 ms | 1010 ms | 75 ms | 0 |
| `/etkinlik/[slug]` (geçmiş etkinlik) | **100** | 1737 ms | 1032 ms | 61 ms | 0,036 |
| `/etkinlikler` | **100** | 1014 ms | 1014 ms | 79 ms | 0 |
| `/sehirler/istanbul` | **99** | 1004 ms | 1004 ms | 94 ms | 0 |

### Masaüstü

| Sayfa | Perf | LCP | FCP | TBT | CLS |
|---|---|---|---|---|---|
| `/` | **100** | 496 ms | 373 ms | 0 | 0,005 |
| `/feed` | **100** | 461 ms | 337 ms | 0 | 0,005 |
| `/etkinlik/[slug]` (geçmiş etkinlik) | **100** | 494 ms | 346 ms | 0 | 0,028 |
| `/etkinlikler` | **100** | 345 ms | 345 ms | 0 | 0,005 |
| `/sehirler/istanbul` | **100** | 367 ms | 367 ms | 0 | 0,005 |

**Hero banner:** Production ana sayfasında şu an **banner yok** (`/api/banners/render` isteği 0). Bu yüzden banner'ın CDN önbelleği ve banner LCP davranışı production'da **doğrulanamadı.** Test için banner oluşturulmadı.

**Not:** Etkinlik listesi ve şehir sayfası şu an boş (gelecek etkinlik yok). Bu sayfaların skorları dolu bir listeyi temsil etmez.

---

## 4. Güvenlik (production)

| Koruma | Doğrulama | Sonuç |
|---|---|---|
| Bilet yollarında `no-referrer` (Referer token sızıntısı) | `/bilet/…`, `/davetiye/…`, `/biletlerim/:id/yazdir` başlıkları | `Referrer-Policy: no-referrer` — **kapalı** |
| Özel sayfalarda `private, no-store` | Bilet, davetiye, yazdırma | `private, no-cache, no-store` |
| Genel başlıklar | Her yol | HSTS (2 yıl, preload), `X-Frame-Options: DENY`, `frame-ancestors 'none'`, CSP |
| Oturum çerezi | Kod (`lib/auth/session-cookie.ts`) | `HttpOnly`, `Secure` (production), `SameSite=Lax`, alan `.biletfeed.com`. Production'da oturum açılmadığı için yanıt üzerinde gözlenmedi. |
| Bilet görseli / PDF | Oturumsuz | 401 |
| QR doğrulama `/api/tickets/validate` | Oturumsuz / yabancı Origin | 401 / 403 |
| Admin API (siparişler, muhasebe dışa aktarma, banka iadeleri, raflar) | Oturumsuz | 403 |
| Organizatör API | Oturumsuz | 401 |
| Feed görünürlüğü | Arşivlenmiş haber / yayındaki haber | 404 / 200; arşivlenmiş haber sitemap'te yok |

**Production'da doğrulanmadı** (oturum gerektiriyor):
- Oturum iptali;
- admin ve organizatör yetki matrisi;
- kullanıcı veri izolasyonu;
- IBAN maskeleme;
- geçerli bilet ile QR doğrulama;
- bilet aktarımı.

Aynı kod yerelde sentetik veriyle doğrulandı. Production'da gerçek bilet kullanılmadı ve token rotasyonu yapılmadı.

**URL'nin erişim loglarına yazılması (Referer'dan ayrı risk):**
- Bilet ve davetiye token'ı URL yolunda taşınıyor: `/bilet/<token>`.
- `no-referrer` token'ın üçüncü taraflara ve alt kaynak isteklerine gitmesini engeller. Ancak **isteğin kendisi** yine de şunlara yazılabilir:
  - Vercel istek ve Observability kayıtlarına (yol bazında);
  - kullanıcının tarayıcı geçmişine;
  - paylaşılan ekran görüntülerine;
  - e-posta sağlayıcısının bağlantı tarayıcılarına.
- Analitik tarafında yol `/bilet/[gizli]` olarak temizleniyor (FAZ 4). Vercel'in kendi kayıtları temizlenmiyor; bu kayıtları görme yetkisi yalnız Vercel ekip üyelerinde.
- Olası azaltımlar (uygulanmadı, karar gerekir):
  - token'ı yol yerine URL parçasına (`#`) taşımak;
  - e-postada tek kullanımlık, kısa ömürlü bağlantı;
  - Vercel log saklama süresini sınırlamak.

---

## 5. Ticari satış bekleme modu — mevcut satış akışı

| Konu | Durum (salt okunur) |
|---|---|
| Ödeme sağlayıcısı (production env adları) | `PAYMENT_PROVIDER`, `IYZICO_API_KEY`, `IYZICO_SECRET_KEY`, `IYZICO_BASE_URL` **tanımlı.** Kod `production` için varsayılan olarak iyzico kullanır. Değerler okunmadı. |
| Paraşüt (production env adları) | `PARASUT_*` kimlik bilgileri tanımlı; `EINVOICE_EFATURA_MOCK` tanımlı (değer okunmadı). |
| Satışa açık etkinlik | **0.** Yayında 110 etkinlik var, hepsi geçmiş (son tarih 2026-10-03). 16 iptal, 1 gelecek tarihli **taslak.** |
| Geçmiş satışlar | 8149 ödenmiş sipariş (sonuncusu 2026-10-03), 3 iade |
| Son 30 gün | 5 sipariş (2026-12-10 00:00–01:18 UTC, aynı kullanıcı): o sırada yayında olan, sonra taslağa alınan bir etkinlikte iyzico ödemesi başlatılmış. **Hiçbirinde ödeme kimliği yok; hepsi süre dolunca `expire-orders` ile iptal.** Tahsilat yok. |
| Yayın kapısı | Organizatör etkinlikleri `pending` başlar; yayın admin onayı ile (`approveInternalEvent`). |

**Tespit (yayından önce):** NO-GO kararı yalnız belgelerdeydi; admin ücretli bir etkinliği onaylasa production'da gerçek iyzico tahsilatı başlayabilirdi.

**Uygulanan (2026-12-11, kullanıcı onayıyla):** #29 ile kod düzeyinde satış kilidi, main `07aea5a`, dağıtım `dpl_52CKZQiLEgMrtF6EmLACnASoc5P4`.
- Ücretli ödeme yalnız `PAID_CHECKOUT_ENABLED=true` iken başlar; tanımsız = kapalı.
- Production env'de değişken tanımlı değil (Vercel, salt okunur). **Production ortam değişikliği yapılmadı.**
- Kilit noktaları: `createCheckout`, `createCartCheckout`, `startPaymentCheckout`, `/odeme/guvenli/[orderId]`.
- Kapsam denetiminde bulunan açık: Tosla kart sayfası `/odeme/kart/[orderId]`. Düzeltme ve satın alma sayfalarındaki "Bu etkinlik için online bilet satışı şu anda aktif değildir." açıklaması **#30'da, production onayı bekliyor.**
- Etkilenmeyenler: ödeme callback'i, iade, muhasebe, ücretsiz bilet, harici etkinlik, mevcut biletler ve QR.
- `PAYMENT_PROVIDER` değiştirilmedi (`free` ücretli bileti bedelsiz verirdi).

**Doğrulama ayrımı:**
- Yerel izole PG 18.7: kilit testleri 7/7, entegrasyon 92/92, birim 850 (#30 dalı).
- Production: yalnız sayfalar, sağlık uçları ve runtime hata kontrolü. **Gerçek ücretli siparişle production kilit testi yapılmadı.**
- Production'da bekleyen sipariş 0, satışa açık gelecek etkinlik 0 (2026-12-11, Neon salt okunur).

**Korunması gerekenler:** harici etkinliklere yönlenen keşif, satın alınmış biletlerin görüntülenmesi, PDF ve QR girişi. Mevcut biletli etkinliklerin hepsi geçmiş tarihli.

---

## 6. Database bootstrap (#26)

- CI ilk koşuda main'deki jsdom sorunu yüzünden kırmızıydı. #25 sonrası dal main ile güncellendi (`7c35fcd`) ve **`test-and-build` yeşil.**
- Korumalar (koddan ve 9 birim testinden doğrulandı):
  - `VERCEL_ENV=production` → çalışmaz;
  - hedef URL uygulamanın `DATABASE_URL`'i ile aynı → reddedilir;
  - geçmişi olmayan dolu DB → reddedilir;
  - geçmişi olan DB → yalnız `migrate deploy`.
- **Merge edilmedi.** Production migration geçmişine dokunulmadı.
- Production şeması ↔ `schema.prisma` 49 satırlık fark **ayrı açık madde** olarak duruyor.

---

## 7. Fiziksel cihaz kabul listesi (çalıştırılmadı)

Cihaz erişimi yok; aşağıdakiler **çalıştırılmadı**, PASS sayılmaz. Her madde iOS (Safari + Capacitor kabuğu) ve Android (Chrome) için ayrı işaretlenmeli.

| # | Test | Kabul ölçütü |
|---|---|---|
| 1 | Giriş (e-posta + Google) | Giriş sonrası doğru sayfaya dönülür; çerez `.biletfeed.com` alt alanlarında geçerli |
| 2 | Hesap değiştirme | Çıkış + başka hesapla giriş; önceki hesabın biletleri, siparişleri ve kayıtları geri tuşunda bile görünmez |
| 3 | Mobil navigasyon | Alt menü, geri tuşu, menü açma/kapama; çentik ve alt çubuk çakışması yok |
| 4 | Input zoom | Giriş, kayıt, ödeme ve arama alanlarında odaklanınca sayfa yakınlaşmaz (≥16 px yazı) |
| 5 | QR bilet görüntüleme | Ekran parlaklığı yüksekken QR net; ekran görüntüsü QR'ı gösterir ama token metni sayfada yok |
| 6 | PDF bilet | İndirilir, cihazda açılır; QR okunur |
| 7 | Kamera ile QR okutma | Kapı terminalinde kamera izni, düşük ışık, eğik açı; tek okutmada sonuç |
| 8 | Aynı biletin ikinci kez okutulması | İkinci okutma "kullanılmış" olarak reddedilir; iki cihazdan eşzamanlı okutmada tek giriş |
| 9 | Ağ kesintisi | Uçak modunda bilet ekranı açılır (çevrimdışı indirilmişse); kapı terminali bağlantı hatasını açıkça gösterir, sahte "geçerli" sonuç vermez |

---

## 8. Test sayıları — netleştirme

| Sayı | Commit | Koşu |
|---|---|---|
| 823 geçti / 85 atlandı | `113f18b` | Temiz worktree, `npm ci` sonrası (ilk final denemesi) |
| **824** geçti / 85 atlandı | `a5fad53` | Temiz worktree, `npm ci` + tsc + build; aynı commit'te PG 18.7 entegrasyon 85/85, A/B 65/65, QR 29/29, raf 22/22, mobil denetim, axe |
| **834** geçti / 85 atlandı | `d273aae` | Ana worktree; +10 test, `vercel.json` başlık eşleme testleri. Gerçek CI (`test-and-build`, temiz kurulum + build) de bu commit'te ve `bdb144b`'de yeşil. |

Final release adayında (`c12785c`, `d273aae`) **yeniden çalıştırılmayanlar:**
- PG 18.7 entegrasyon, A/B, QR ve raf matrisi;
- `/profil/kayitlar` tarayıcı testi;
- mobil denetim, axe tam taraması.

Gerekçe: bu iki commit yalnız bir görsel oranını ve `vercel.json` başlıklarını değiştiriyor; DB veya yetki katmanına dokunmuyor. Bu bir gerekçe, test yerine geçmez.

---

## Kalan zorunlu kabul maddeleri

1. 24 saatlik kararlılık kontrolü (2026-12-11 22:00 UTC sonrası).
2. Production'da oturumlu doğrulama: hesap, biletler, panel, admin, IBAN maskeleme, oturum iptali. Test hesabı gerekir.
3. Fiziksel cihaz testleri (§7).
4. #30 (Tosla kart sayfası kilidi + satın alma açıklaması) production onayı.
5. Ticari kabul: iyzico, Paraşüt, G02/G03 — talimat bekleniyor. Ticari satış NO-GO; `WALLET_ENABLED` kapalı.
6. Production şema farkı (49 satır), #26 merge kararı, banner CDN doğrulaması (gerçek banner olduğunda).
