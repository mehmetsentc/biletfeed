# FAZ 2 — Organizer Studio tamamlama raporu

- **Tarih:** 2026-12-10
- **Dal:** `design/faz2-organizer-studio`. Taban: `design/faz1-tasarim-sistemi`.
- **PR:** #20 (taslak).
- **Doğrulama ortamı:** staging Preview `biletfeed-git-staging-launch-03-shenteam1.vercel.app`.
  - Dal: `staging/launch-03`.
  - İzole Neon dalı: `staging-launch-03`.
  - İzole Firebase kullanılıyor.
- **Production:** dokunulmadı. Main'e merge yok, production DB'ye yazma yok.

Bu rapor yalnız gerçekten çalıştırılan kontrolleri "doğrulandı" diye yazar. Çalıştırılmayanlar **Kalanlar** bölümünde ayrıca listelenmiştir.

---

## 1. Bulunan sorunlar

| # | Sorun | Nerede görüldü | Durum |
|---|---|---|---|
| 1 | Panelden giriş yapan organizatör ana sayfaya düşüyordu. Ana/Preview host'ta `/organizator-panel/*` yolu, panel alt alanı sanılıyordu. | Preview | Düzeltildi (11147a5) |
| 2 | Preview/staging'de paylaşım bağlantısı `https://localhost:3000/...` üretiyordu. | Etkinlik çalışma alanı | Düzeltildi (c5850b6) |
| 3 | Kapağı olmayan organizatörde rastgele Unsplash stok fotoğrafı gösteriliyordu. | Organizatör profili | Düzeltildi (76313d9) |
| 4 | Katılımcı listesi bütün biletleri tarayıcıya tek seferde gönderiyordu. Sayfalama, durum filtresi ve sıralama yoktu. | Biletler ve Katılımcılar | Düzeltildi (c5364e5) |
| 5 | CSV dışa aktarımında formül enjeksiyonu açığı vardı (`=`, `+`, `-`, `@` ile başlayan hücreler). | Dışa aktarım | Düzeltildi (c5364e5) |
| 6 | Organizatör için okunabilir bir finans özeti ekranı yoktu. | — | Eklendi (dbbf285) |
| 7 | Etkinliklerim'de yalnız liste görünümü vardı. | Etkinliklerim | Kart ve Takvim eklendi (1cff907) |
| 8 | Etkinlik oluşturmada mekân ve açıklama hataları ancak son adımda çıkıyordu. | Oluşturma sihirbazı | Düzeltildi (477fd04) |
| 9 | Kapak yüklenemezse etkinlik sessizce kapaksız kaydediliyordu. | Oluşturma sihirbazı | Düzeltildi (477fd04) |
| 10 | Etkinlik oluşup kurallar kaydedilemezse, tekrar "Kaydet" mükerrer etkinlik oluşturuyordu. | Oluşturma sihirbazı | Düzeltildi (477fd04) |
| 11 | Organizatör giriş sayfasındaki logo `/baslangic`'e gidiyordu; ana sitede ve Preview'da bu yol 404 veriyordu. | Staging bağlantı taraması | Düzeltildi (8fb390e) |
| 12 | Baskı biletinde (e-posta alıcısı yok) ve iptal/iade satırında "Yeniden Gönder" görünüyordu. Manuel girişten sonra satır yenilenmiyordu. | Staging, gerçek baskı biletleriyle | Düzeltildi (a1a7d35) |
| 13 | Genel Bakış'taki "Son Girişler" saati UTC ile gösteriliyordu (16:55 yerine 13:55). | Staging, DB ile karşılaştırma | Düzeltildi (7feb93e) |

## 2. Yapılan iyileştirmeler

**Giriş yönlendirmesi**
- Panel host'u yalnız hostname'den tespit ediliyor.
- `redirect` parametresi mevcut `sanitizeRedirectPath` ile süzülüyor: dış adres, `//`, şema ve ters bölü reddediliyor.
- Panel host'unda temiz yola (`/biletler`), ana host'ta `/organizator-panel/...` yoluna dönülüyor.
- Çerez alanı ve oturum mantığı değişmedi.

**Paylaşım bağlantısı**
- `resolveSiteBaseUrl` şu sırayla çalışıyor:
  1. Açık `NEXT_PUBLIC_SITE_URL`
  2. Preview'da Vercel dal adresi (host regex ile doğrulanır)
  3. Kanonik alan
  4. Production adresi
  5. Yalnız yerel geliştirmede `localhost`
- `Host` / `X-Forwarded-Host` başlıklarına güvenilmiyor.
- Taslak etkinlik bağlantısı public sayfada yalnız sahibine veya admine görünüyor (`getEventBySlugForViewer`, değişmedi).

**Organizatör kapağı**
- Öncelik sırası: kendi kapağı → logodan bulanık marka zemini → merkezi BiletFeed neon zemini.
- Görsel kırılırsa SafeImage fallback'e düşüyor.

**Katılımcı yönetimi**
- Sunucu tarafında sayfalama: 25 kayıt.
- Filtreler: Tümü, Geçerli, Kullanılmış, Giriş yapmamış, İptal edilmiş, İade edilmiş; ayrıca bilet türü.
- Arama ad, bilet kodu ve bilet türünde. Sıralama: yeni, eski, ad, giriş.
- Sütunlar: ad, bilet türü, sipariş referansı (`#` + 8 karakter), durum, giriş durumu ve tarihi, satın alma tarihi.
- Yalnız güvenli alanlar seçiliyor; e-posta, telefon, TC ve token gönderilmiyor.
- Mobilde kart görünümü.

**Finansal özet** (`/organizator-panel/finans`, salt raporlama)
- Gösterilenler: brüt, satılan bilet, komisyon, indirim, tahmini net, planlanan ödeme, ödeme incelemesine uygun, inceleme gerekli, ödendi (doğrulanmış), iptal, iade.
- Sağlayıcı kesintisi mutabakat tamamlanmadıkça "Doğrulanmadı" olarak gösteriliyor.
- Banka mutabakatı olmayan hakediş "ödendi" gösterilmiyor (mevcut `classifyPayout` sınıflandırması).
- Etkinlik ve tarih filtresi var; hazır aralıklar: Tüm zamanlar, Son 30 gün, Bu ay.
- Sıfır durumunda açıklama var. Sorgu hatasında sıfır yerine hata uyarısı çıkıyor.
- Sahte grafik veya örnek veri yok.

**Kart ve Takvim**
- Görünüm `?gorunum=liste|kart|takvim`, ay `?ay=YYYY-AA` ile seçiliyor.
- Filtreler (durum, arama) görünümler arasında korunuyor.
- Durumlar merkezi `eventStatusTone`/`Label` ile çiziliyor.
- Masaüstünde 7 sütunlu ay ızgarası (günde en çok 3 etkinlik, sonrası "+N"), mobilde gün gün ajanda.
- Çok günlü etkinlikler her güne yayılıyor. Saat hesabı İstanbul'a göre.
- Ek kütüphane kullanılmadı.

**Etkinlik oluşturma**
- 1., 2., 3. ve 4. adımlar kendi adımında doğrulanıyor. İstemci kuralları sunucu kurallarıyla aynı: başlık en az 3, açıklama en az 10 karakter, mekân veya online URL zorunlu.
- Bilgiler ileri/geri geçişte ve sayfa yenilemede kalıyor: mevcut localStorage taslak altyapısı aynen kullanılıyor.
- Kaydedilmemiş değişiklik varken sayfadan çıkılırsa tarayıcı uyarı veriyor.
- Ağ kesintisi veya sunucu hatasında "kaydedilmedi" mesajı çıkıyor; başarı bildirimi yalnız DB yanıtı başarılıysa geliyor.
- Hydration guard (SAFE_FORM_PROPS) korundu.
- Fiyat, kontenjan ve satış kuralları değişmedi.

**QR**
- Sonuç durumları ayrıştırıldı: geçerli, kullanılmış, geçersiz, çevrimdışı.
- Çevrimdışında yanlış "başarılı" gösterilmiyor (cb0f6ec).

## 3. Değişen dosyalar

FAZ 1 tabanına göre 71 dosya: 4754 satır eklendi, 980 satır silindi.

**Yeni dosyalar**
- Bileşenler:
  - `components/organizator-panel/attendee-list.tsx`
  - `components/organizator-panel/attendee-search-form.tsx`
  - `components/organizator-panel/event-calendar.tsx`
  - `components/organizator-panel/event-workspace-nav.tsx`
  - `components/organizator-panel/finance-filter-form.tsx`
  - `components/organizers/organizer-cover.tsx`
- Sayfa: `app/organizator-panel/(terminal)/finans/page.tsx`
- Servisler:
  - `lib/services/organizer-attendees.ts`
  - `lib/services/organizer-finance-summary.ts`
- `lib/organizator/` altında:
  - `event-calendar.ts`
  - `event-filters.ts`
  - `event-wizard-validation.ts`
  - `event-workspace.ts`
  - `dashboard-summary.ts`
  - `ticket-type-state.ts`
- `lib/organizer/` altında: `panel-nav.ts`, `public-profile.ts`
- `lib/tickets/scan-outcome.ts`
- Testler: bu modüllerin her biri için `*.test.ts`, ayrıca:
  - `components/auth/panel-auth-redirect.test.ts`
  - `lib/config/site-url.test.ts`

**Değişen dosyalar (öne çıkanlar)**
- `components/auth/panel-auth-redirect.tsx`, `components/auth/organizer-auth-shell.tsx`
- `lib/config/domain.ts`, `lib/services/organizers.ts`, `lib/export/csv.ts`
- `components/organizator-panel/` altında:
  - `create-event-wizard.tsx`
  - `event-management-table.tsx`
  - `sidebar.tsx`
  - `shell.tsx`
  - `check-in-stats.tsx`
  - `organizer-ticket-actions.tsx` (geriye uyumlu `canResend`)
  - `organizer-ticket-event-filter.tsx`

**Değişmeyen alanlar**
- `prisma/` (migration yok)
- `lib/payments/`, `lib/accounting/`, `lib/einvoice/`
- iyzico, Paraşüt, G02, G03
- Auth/oturum doğrulama mantığı
- FAZ 1 paylaşılan bileşenleri yeniden yazılmadı.

## 4. Rotalar

| Rota | Durum |
|---|---|
| `/organizator-panel/baslangic` | Genel Bakış (FAZ 2 tasarım) |
| `/organizator-panel/etkinlikler?gorunum=liste\|kart\|takvim&ay=YYYY-AA&durum=&q=` | Liste / Kart / Takvim |
| `/organizator-panel/etkinlik/[id]` | Etkinlik çalışma alanı + bilet türleri |
| `/organizator-panel/etkinlik/yeni`, `/etkinlik/[id]/duzenle` | Oluşturma / düzenleme sihirbazı |
| `/organizator-panel/biletler?event=&durum=&sirala=&q=&sayfa=&tur=` | Katılımcı tablosu |
| `/organizator-panel/finans?etkinlik=&baslangic=&bitis=` | **Yeni** finansal özet |
| `/organizator-panel/tarayici` | QR giriş kontrolü |
| `/organizator/[slug]` | Herkese açık profil (marka kapağı) |

Panel alt alanında (`panel.biletfeed.com`) aynı sayfalar ön eksiz yollardan açılıyor (`/biletler`, `/finans` …). Menüde yalnız backend'i olan sayfalar var.

## 5. Önce / sonra ekran görüntüleri

Klasör: `docs/reports/faz2/screenshots/`. Tüm görüntüler staging Preview'dan, sentetik veriyle alındı.

- **Ana set** (son staging derlemesi):
  - `01`–`11` numaralı dosyalar: masaüstü koyu (1440) + mobil açık (375). Katılımcılar `08`, QR mobil `10` (tarayıcı her temada koyu).
  - `10b`: QR "Daha önce kullanıldı" sonucu.
- **Ara set** (`ara-*`, aynı FAZ 2 dalının önceki staging derlemesinden):
  - masaüstü açık tema Genel Bakış
  - mobil koyu Genel Bakış, bilet türleri ve menü çekmecesi
  - oluşturma adımında tarih hatası
- **Gizlilik:** QR ve profil görüntülerinde oturumdaki hesabın e-posta adresi ve kullanıcı adı ekran alınmadan önce sayfada `•••` ile maskelendi.
- **"Önce" görüntüleri:** FAZ 2 öncesi için ayrı ekran görüntüsü arşivi yok, o yüzden "önce" durumu sözlü verilmiştir.
  - Paylaşım: önce `https://localhost:3000/etkinlik/...`, şimdi `https://biletfeed-git-staging-launch-03-shenteam1.vercel.app/etkinlik/faz2-test-taslak-konser` (staging HTML'inde `localhost:3000` geçişi: 0).
  - Kapak: önce rastgele Unsplash, şimdi marka zemini.

## 6. Mobil Preview

- **Yatay taşma taraması:** tarayıcı emülasyonuyla 320, 375, 390 ve 430 px'te yapıldı; `scrollWidth == innerWidth`, taşan öğe 0.
  - 320 px'te 10 sayfanın tamamı tarandı.
  - 375, 390 ve 430 px'te sayfalar dönüşümlü alt kümeler halinde tarandı: Genel Bakış, Kart, Takvim, Katılımcılar, Finans, Çalışma alanı, Oluştur, Siparişler, Profil.
- **Mobil takvim:** ajanda görünümü. Ay gezinme düğmeleri 44 px.
- **Gerçek cihaz testi yapılmadı.** Bu sonuçlar emülasyon sonuçlarıdır.

## 7. Masaüstü Preview

- **Taşma taraması:**
  - 768 ve 1024 px: Takvim, Katılımcılar, Finans, Oluştur.
  - 1280 ve 1920 px: Genel Bakış, Takvim, Katılımcılar, Finans.
  - 1440 px: 11 ekranın hepsi (ekran görüntüsü setiyle).
  - Hepsinde taşan öğe 0. Dokuz genişliğin tamamı ölçüldü, ancak her genişlikte her sayfa ölçülmedi.
- **Bağlantı taraması:** 6 panel sayfasındaki 35 iç bağlantı tarandı; 4xx/5xx veya ana sayfaya düşen bağlantı 0. Giriş logosundaki kırık bağlantı bu taramayla bulunup düzeltildi.

## 8. Koyu tema

- Koyu tema masaüstünde 11 ekranın hepsinde görsel olarak kontrol edildi (ekran görüntüleri 01–11).
- Mobil koyu tema yalnız ara sette var: Genel Bakış, bilet türleri, menü.
- QR tarayıcı her iki temada da bilerek koyu (terminal odak modu).

## 9. Açık tema

- Açık tema mobilde 11 ekranın hepsinde görsel olarak kontrol edildi.
- Masaüstü açık tema yalnız ara set Genel Bakış'ta var.
- Tema, `bf_theme` çerezi ile değiştirildi.

## 10. Test / build

- `npx tsc --noEmit`: temiz.
- `npm test` (vitest): **690 geçti, 59 atlandı** (103 dosya geçti, 6 dosya atlandı).
  - Atlananlar DB isteyen entegrasyon testleridir. **Bunlar çalıştırılmadı.** Yerel PostgreSQL (`DB_INTEGRATION_URL`) bu makinede yok.
- `SKIP_MIGRATE=true npx next build`: başarılı, hata yok.
  - Son commit 7feb93e üzerinde yeniden çalıştırıldı.
- Vercel staging build'leri READY:
  - 7b7a3a4
  - d33ea08
  - 037db84 (son; tüm FAZ 2 commit'lerini içeriyor)
- Yeni birim testleri:
  - yönlendirme (4)
  - site URL (7)
  - katılımcı sorgusu ve izolasyon kombinasyonları
  - CSV güvenliği
  - finans sorgusu (4)
  - takvim (5)
  - sihirbaz adım doğrulamaları
- Lighthouse ölçümü yapılmadı.

## 11. Güvenlik

**A/B izolasyonu (staging'de, gerçek oturumla doğrulandı)**
- B = FAZ2 Test Organizasyon, A = STAGING TEST Organizatör.
- Okuma: B, A'nın etkinliğini açtığında:
  - çalışma alanı 404
  - API GET 404
  - katılımcılar sayfasında A'nın etkinliği yok sayılıyor
  - finans sayfasında A'nın etkinliği yok sayılıyor
  - A'nın etkinliği için CSV dışa aktarımı yalnız başlık satırı döndürüyor
- Yazma: B → A etkinliğine `PATCH {title}` → 400 "Etkinlik bulunamadı". Staging DB'de A'nın başlığı ve `updated_at` değeri değişmedi.
- Yazma: B → var olmayan veya başkasına ait bilet için manuel giriş → 400 "Bilet bulunamadı".

**Diğer kontroller**
- **Giriş yönlendirmesi:**
  - `?redirect=/organizator-panel/biletler` → aynı sayfaya dönüldü.
  - `?redirect=https://evil.example/x` → panel başlangıcına gidildi (açık yönlendirme yok).
- **Girdi sağlamlığı:** bozuk `durum`, `sirala`, `ay`, `sayfa=999`, ters tarih aralığı, `<script>` araması → 200 döndü, yansıyan betik yok.
- **CSV:** formül önekleri `'` ile etkisizleştiriliyor.
- **Değiştirilmeyenler:**
  - scanner oturumu kabulü
  - çerez alanı
  - Firebase doğrulaması
  - oturum iptali (revocation)
  - admin yetkisi
  - form guard
  - Preview sağlayıcı korumaları
- Yeni API eklenmedi. Finans ve katılımcı sayfaları sunucu bileşeni; her sorgu `organizerId` ile kapsamlanıyor.
- **Not edilen, değiştirilmeyen bulgu:** başka organizatörün biletini QR ile okutunca dönen ret mesajı o organizatörün adını gösteriyor (mevcut davranış, FAZ 2 kapsamı dışı).

## 12. Gerçek veri bağlantıları

- KPI'lar, katılımcılar, finans ve takvim yalnız staging DB'deki gerçek kayıtlardan okunuyor; örnek veya sahte değer yok.
- **Staging'e eklenen sentetik veri:**
  - FAZ2 TEST Taslak Konser için uygulamanın kendi "Baskı bileti" akışıyla 3 baskı bileti (`payment_provider='print'`).
  - Bunlardan 1'i panelin manuel giriş akışıyla "Kullanıldı" yapıldı.
  - Baskı biletleri satış dışıdır: ciroya girmez (finans brüt ₺0 kaldı), e-posta veya ödeme tetiklemez.
  - Etkinlik taslak durumunda ve satışa kapalı.
- Production DB'ye yazma yok. Staging verisi temizlenmedi.
- **Organizatörler listesi** (`/organizatorler`) hâlâ `mockOrganizers` kullanıyor. Bu sayfa FAZ 2'de yalnız kapak bileşeni için değişti; veri kaynağı değiştirilmedi.

## 13. Kalanlar (yapılmadı / doğrulanmadı)

- Gerçek cihaz testi (iOS/Android) ve kamera ile QR okutma. Panel tarayıcısında kamera engelli; QR yalnız manuel giriş ile doğrulandı.
- Masaüstü açık tema ve mobil koyu temanın 11 ekranın hepsi için tam ekran görüntüsü seti. Bu temalar her ekranda görsel olarak denetlenmedi.
- DB entegrasyon testleri (59 atlanan) ve Lighthouse.
- Katılımcı filtrelerinde "İptal" ve "İade" durumları staging'de gerçek kayıtla denenmedi. Gerçek iade/iptal yapılmadığı için bu bilinçli bir tercih; birim testlerle kapsandı.
- "Ertelendi" durumu şemada yok; Takvim ve rozetler bu durumu göstermiyor.
- Etkinlik oluşturma sihirbazı 7 adım (brief 6 adım diyor). Adım sayısı değiştirilmedi, yalnız doğrulama tamamlandı.
- Yaş sınırı yalnız "Etkinlik Kuralları" adımında bir kural olarak var. SSS alanı backend'de `faqs`, ama arayüzde katılımcı soruları olarak tutuluyor; ayrı bir SSS editörü eklenmedi.
- Bilet türü bazında satış başlangıç/bitiş tarihi oluşturma API'sinde yok; yalnız gösteriliyor.
- `lib/payments/config.ts` içindeki `getAppBaseUrl` localhost fallback'ine (ödeme kodu) dokunulmadı.
- Finansal aktivasyon bekliyor: iyzico Sandbox, canlı ödeme, 3DS, Paraşüt, G02, G03, iade ve payout. **Canlı satış NO-GO.**

## 14. PR / release durumu

- **PR #20** (`design/faz2-organizer-studio` → `design/faz1-tasarim-sistemi`), taslak.
  - FAZ 1'e (PR #19) bağımlı; ayrı incelenebilir.
- **Staging:** `staging/launch-03` dalına FAZ 2 merge edildi. Yalnız Preview üretir; prod veritabanı şemasına dokunmaz. Migration sayısı 0.
- **Production merge yapılmadı.** FAZ 1 ve FAZ 2'nin production'a alınması için ayrı ayrı kullanıcı onayı gerekiyor.
- FAZ 3'e geçilmedi.

---

## Ek — FAZ 2 kapanış işlemleri (2026-12-10)

Bu bölüm, yukarıdaki raporun ardından tamamlanan işleri ekler. Yukarıdaki maddelerle çelişen yerlerde bu bölüm geçerlidir.

### Tamamlananlar

| İş | Sonuç | Commit |
|---|---|---|
| `/organizatorler` gerçek veri | `mockOrganizers` kaldırıldı. Onaylı, silinmemiş organizatörler DB'den geliyor; yalnız herkese açık alanlar seçiliyor (iletişim, IBAN/hesap, komisyon, fatura alanları yok). Etkinlik sayısı profil sayfasıyla aynı kural (yayında/tamamlanmış, iç kaynak), yaklaşan etkinlik sayısı ayrı. Sorgu hatası ayrı uyarı, veri yoksa boş durum. Gerçek marka adları içeren örnek dizi silindi. | 1f41b41 |
| QR bilgi sızıntısı | Yetkisiz bilette organizatör adı artık sorgulanmıyor ve dönmüyor. Ayrıca yetki kontrolü etkinlik eşleşmesinden önceye alındı: önceden yanlış etkinlik yanıtı yetki kontrolünden önce bilet özetini (etkinlik adı, bilet sahibi) döndürüyordu. Yeni mesaj: "Bu bilet seçili etkinlik için geçerli değil." Token, eşzamanlı okutma ve giriş işaretleme değişmedi. | 09f3368 |
| Finans terimi | Kodda iki ekranda da "Ödeme incelemesine uygun" zaten kullanılıyordu; testle kilitlendi, rapordaki eski ifade düzeltildi. `classifyPayout` değişmedi. | 004ef7a |
| Mükerrer etkinlik | Çift tıklama (ref kilidi), yanıtı kaybolan istek (yeniden denemeden önce sunucuda aynı başlık + başlangıç + istekten sonra oluşturulma ile arama) ve istek sürerken sayfa yenileme (oturum depolamasında 10 dk'lık işaret) senaryoları kapatıldı. Sunucu oluşturma mantığı değişmedi. | f281494 |
| Yaş sınırı | Kural kataloğu üzerinden kaydediliyor ve etkinlik sayfasında "Yaş sınırı: 18 yaş ve üzeri" metnine dönüşüyor; dönüşüm birim testiyle kilitlendi. | f281494 |

### Sihirbaz incelemesi — açık geliştirme maddeleri

- **SSS:** `events.faqs` sütunu SSS değil, katılımcı soruları (`{question, required}`) tutuyor; cevap alanı yok ve herkese açık sayfada gösterilmiyor. Ayrı bir SSS editörü bu sütunu yeniden anlamlandırmayı veya yeni bir alan gerektirir. Yapılmadı, açık madde.
- **Bilet türü satış tarihleri:** `ticket_types.sale_start_date/sale_end_date` modelde var, ama oluşturma API'si bunları otomatik atıyor (şimdi → etkinlik başlangıcı). Organizatörün düzenleyebilmesi satış kuralı değişikliği olduğu için yapılmadı, açık madde. Migration gerekmez.
- **Ertelendi durumu:** `EventStatus` enum'unda yok. Eklemek migration gerektirir. Onaysız yapılmadı, açık madde.
- **Sihirbaz adım sayısı:** 7 adım korundu.

### Testler

- **DB entegrasyon testleri: 59/59 geçti** (6 dosya). Bu makinede scratchpad içinde geçici bir PostgreSQL 16 kümesi açıldı, `prisma db push` ile şema uygulandı, `npm run test:integration` çalıştırıldı. Uzak/production veritabanına bağlanılmadı.
- Birim testleri: yeni testler eklendi (organizatör dizini, QR izolasyonu, terim, yaş sınırı, kayıp yanıt eşleştirme).

### Ekran görüntüleri — tamamlandı

- Masaüstü açık (1440): 01–09 ve 11 (`*-masaustu-acik.png`).
- Mobil koyu (375): 01–09 ve 11 (`*-mobil-koyu.jpg`).
- QR terminali (10) her temada bilerek koyu; ayrı açık tema görüntüsü yok.
- Önceki ara set dosyalarından tekrara düşenler kaldırıldı; menü çekmecesi ve doğrulama hatası (`ara-*`) kaldı.

### Lighthouse (staging Preview, mobil profil, Lighthouse 13.8)

| Sayfa | Performans | Erişilebilirlik | En iyi uygulamalar | SEO |
|---|---|---|---|---|
| `/` | 90 | 100 | 85 | 69 |
| `/organizatorler` | 99 | 100 | 88 | 69 |
| `/organizator-panel/giris` | 84 | 100 | 92 | 58 |

- SEO düşüklüğünün tek nedeni `is-crawlable`: Preview bilerek `noindex`. Production'da ölçülmedi.
- En iyi uygulamalar puanını düşürenler:
  - Vercel Preview araç çubuğunun CSP ihlali ve 401 istekleri (Preview'a özgü).
  - **`geolocation-on-start`:** site ilk ziyarette şehir algılamak için izinsiz konum istiyor (`components/providers/city-provider.tsx`). Mevcut ürün kararı; FAZ 2 kapsamı dışında olduğu için değiştirilmedi, açık bulgu.
- Taslak etkinlik sayfası oturumsuz 404 döndüğü için ölçülemedi (beklenen).
- Panel sayfaları oturum gerektirdiği için Lighthouse ile ölçülemedi; oturum çerezini araca vermek gizli bilgi taşıyacağı için yapılmadı.

### Hâlâ açık gerçek engeller

- Fiziksel cihaz yok: iOS/Android ve kamerayla QR testi yapılmadı.
- Staging'de başka organizatöre ait bilet yok; yabancı bilet okutma canlı denenemedi (birim + entegrasyon testleriyle kapsanıyor).
- Staging'de etkinlik kural kataloğu boş; yaş sınırı uçtan uca staging'de seçilemedi (doldurmak admin/cron yetkisi istiyor).
- Finansal aktivasyon bekliyor; canlı satış NO-GO.
