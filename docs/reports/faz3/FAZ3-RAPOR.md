# FAZ 3 — Admin ve Süper Admin Kontrol Merkezi

- **Dal:** `design/faz3-admin-control-center`, FAZ 2 (`design/faz2-organizer-studio`, PR #20) üzerine kurulu. FAZ 2 de FAZ 1'e (PR #19) bağlı.
- **Tarih:** 10 Aralık 2026
- **Production:** dokunulmadı. Merge yok, migration yok, ödeme/fatura/iade işlemi yok.

## 1. Bulunan sorunlar

Mevcut admin panelinin kaynak taraması (rotalar, yetkiler, menü, API'ler, veri kaynakları):

| # | Sorun | Etki |
|---|---|---|
| 1 | `/admin/feed/kaynaklar`, `/admin/feed/yeni`, `/admin/feed/[id]` sayfa yetkisi kontrolüne takılmıyordu (yol eşlemesi `null`). | `feed.view` yetkisi olmayan herhangi bir admin bu sayfaları açabiliyordu. API'ler korumalı olduğu için yazma yoktu. |
| 2 | Menü 18 öğelik düz bir listeydi; grup, daraltma, breadcrumb ve arama yoktu. | Modül arttıkça gezinme zorlaşıyordu. |
| 3 | Mobil menü elle yazılmıştı: odak tuzağı yoktu, Esc ile kapanmıyordu, sayfa değişince kapanmıyordu. | Klavye ve ekran okuyucu erişilebilirliği zayıftı. |
| 4 | Kenar çubuğu açık temada da siyahtı, içerik alanı ise yalnız kısmen temaya uyuyordu. Tema düğmesi yalnız profil menüsünün içindeydi. | Tutarsız görünüm. |
| 5 | Dashboard'daki "Toplam Gelir" davetiye ve baskı siparişlerini ayırmıyordu; aynı sayfadaki etkinlik tablosu ayırıyordu. | Aynı ekranda iki farklı gelir tanımı vardı. |
| 6 | Dashboard geliri, ödenmiş siparişlerin tümünü belleğe yükleyip JS'te topluyordu. | Sipariş sayısı arttıkça yavaşlar. |
| 7 | Sorgu hatası ile gerçek sıfır ayrılmıyordu. | Hata "0" gibi görünebiliyordu. |
| 8 | Listeler sabit sınırlıydı (kullanıcılar 100, etkinlikler 500, mekânlar 200, siparişler 200 + istatistik için 1000), sayfalama yoktu. | Sınırın ötesindeki kayıtlar görünmüyordu. |
| 9 | Etkinlik listesi yalnız yayında/iptal iç etkinlikleri gösteriyordu; taslak, onay bekleyen ve harici etkinlikler için ortak bir görünüm yoktu. Durum, kaynak ve satış filtresi yoktu. | |
| 10 | Destek talepleri (kullanıcı + organizatör) için hiçbir admin ekranı veya API'si yoktu. | Talepler yalnız veritabanında görülebiliyordu. |
| 11 | Sistem/entegrasyon durumu için tek ekran yoktu; ayarlar sayfasındaki ortam kontrolü "ayarlı" ile "çalışıyor"u ayırmıyordu. | |
| 12 | Kullanıcı listesinde e-posta, `users.view` yetkili her admine tam görünüyordu. | Gereğinden fazla kişisel veri. |
| 13 | `/admin/islemler` sayfası `transactions.view` istiyor ama API'si `orders.view` istiyor. Muhasebe sayfaları `accounting.view` ile açılıyor ama tüm muhasebe API'leri `accounting.manage` istiyor. | Yetkisi eksik admin boş/hatalı ekran görür. **Değiştirilmedi** (yetki modeli değişikliği; aşağıda açık madde). |
| 14 | `/admin/islemler` ile `/admin/siparisler` aynı siparişleri listeliyor. | Tekrar. **Birleştirilmedi**: işlem ekranı iade akışına bağlı, finans kapsamı bekleme modunda. |

Kırık menü bağlantısı yoktu (18/18 sayfa mevcuttu).

## 2. Geliştirmeler

### Kabuk ve bilgi mimarisi
- 9 grup: Kontrol Merkezi, Etkinlik Yönetimi, Organizatörler, Kullanıcılar ve Güvenlik, Biletleme, Finans ve Muhasebe, İçerik Yönetimi, Platform Yönetimi (Büyüme ve Pazarlama grubu, gerçek backend'i olan modülü bulunmadığı için menüde yok; bannerlar İçerik Yönetimi'nde).
- Yalnız var olan sayfalar ve yetkili olunan öğeler görünür. Her menü öğesinin bir sayfası olduğu ve menü yetkisinin sayfa korumasıyla aynı olduğu testle kilitli.
- Organizer Studio ile aynı aile: koyu kenar çubuğu, aktif öğede neon şerit, daraltma (tercih tarayıcıda saklanır), odak tuzaklı mobil çekmece (Esc, dış tıklama, sayfa değişimi), "İçeriğe geç" bağlantısı.
- Üst çubuk: breadcrumb (Grup › Sayfa › Detay), ⌘K/Ctrl+K merkezi arama (yalnız yetkili sayfalar; ok tuşları + Enter), tema düğmesi, İşlem Merkezi rozeti (yalnız sayım; hata olursa rozet gizlenir, "0" yazılmaz).

### Kontrol Merkezi (dashboard)
- 12 operasyon göstergesi ayrı `count` sorgularıyla. Her gösterge "Kayıtlı veri / Hesaplanmış / Doğrulanmış" etiketi taşır, hata durumunda "Veri alınamadı" yazar, trend/yüzde uydurmaz.
- Satış göstergeleri davetiye ve baskıyı dışarıda bırakır.
- Finans özeti yalnız `accounting.view` yetkisiyle görünür. Brüt satış ve komisyon "kayıtlı/hesaplanmış" olarak etiketlenir. Hakedişler mevcut `classifyPayout` sınıflarından gelir: "Doğrulanmış ödeme" yalnız banka referanslı kayıtlardır. "Ödeme incelemesine uygun" tutarı onay sayılmaz.
- Etkinlik bazında satış tablosu korundu, artık `orders.view` ister.

### İşlem Merkezi
- Kuyruklar: onay bekleyen etkinlikler, organizatör başvuruları, iade talepleri, Feed incelemesi, kullanıcı ve organizatör destek talepleri, inceleme gerektiren hakedişler.
- Her kuyruk yalnız yetkili admine görünür. Her kayıt türü, durumu, oluşturulma zamanı, ilgili kaydı ve detay bağlantısını gösterir; en eski önce.
- Yeni onay akışı yok: işlem kaydın mevcut ekranında, o ekranın yetki kontrolüyle yapılır. Toplu veya otomatik onay yok. Hakediş kuyruğu salt okunur.

### Etkinlik Yönetim Merkezi
- Sunucu taraflı sayfalama (25'lik), filtreler: durum, kaynak (iç/harici), satış durumu, zaman, şehir, kategori, organizatör, tarih aralığı (İstanbul günü), metin araması. Filtreler URL'de.
- İç etkinlik neon "BiletFeed", harici etkinlik "Harici · platform" etiketiyle ayrılır; harici etkinlikte "Satış dış sitede" yazar.
- Masaüstünde tablo, mobilde kart. İptal düğmesi yalnız `events.manage` + yayındaki iç etkinlikte.
- Detay: mevcut düzenleme ekranı (`/admin/etkinlikler/[id]`) korunur.

### Kullanıcılar
- 100 kayıt sınırı kalktı: ad/e-posta araması, rol filtresi, sayfalama, mobil kart.
- Normal admin e-postayı maskeli görür (`a•••@alan.com`); süper admin tam görür. Rol değişikliği bu ekrandan yapılamaz.

### Sistem Durumu
- Yalnız uygulamanın kendi veritabanına `SELECT 1` atılır ve süre gösterilir. iyzico, Paraşüt, Resend, Firebase sayfa açılışında **çağrılmaz**.
- Durumlar: Test edildi · çalışıyor / Yapılandırıldı · test edilmedi / Bilerek kapalı / Eksik / Bilinmiyor. Yalnız test edilen satır yeşil.
- Preview korumaları görünür: canlı iyzico anahtarı engelli, e-posta gönderimi kapalı, canlı fatura yalnız production'da, Feed otomatik yayın kapalı.
- Zamanlanmış işler `vercel.json`'dan (testle eşitlenmiş); son çalışma yalnız kayıt tutan iş (etkinlik toplama) için gösterilir, diğerleri "Kayıt yok".
- Gizli değer döndürülmez (testle kilitli); yalnız değişken adları.

### Destek Talepleri
- Yalnız süper admin, salt okunur. Kullanıcı/organizatör sekmeleri, durum filtresi (varsayılan: kapanmamış), arama, sayfalama. İletişim bilgisi gösterilmez. Yanıt akışı eklenmedi.

### Ortak tablo altyapısı
- `lib/admin/list-params.ts`: sayfa/arama/enum ayrıştırma (beyaz liste), sayfa penceresi, filtreleri koruyan adres üretimi, aralık metni.
- Araç çubuğu `SAFE_FORM_PROPS` taşır: sayfa etkileşimli olmadan gönderilirse değerler adres çubuğuna düşmez.
- Ortak boş/hata durumu: "okunamadı" ile "kayıt yok" ayrı.

## 3. Yeni dosyalar

- `lib/admin/admin-nav.ts` (+ test), `lib/admin/list-params.ts` (+ test), `lib/admin/pii.ts` (+ test)
- `lib/services/admin-control-center.ts`
- `lib/services/admin-event-center.ts` (+ test)
- `lib/services/admin-system-status.ts` (+ test)
- `lib/services/admin-access-roles.test.ts`
- `components/admin/control-center/admin-sidebar.tsx`, `admin-command-search.tsx`, `admin-list-toolbar.tsx`, `list-toolbar.tsx`, `ui.tsx`
- `app/admin/islem-merkezi/page.tsx`, `app/admin/sistem-durumu/page.tsx`, `app/admin/destek/page.tsx`

## 4. Değiştirilen dosyalar

- `app/admin/admin-shell.tsx` (yeniden yazıldı), `app/admin/layout.tsx` (rozet sayımı)
- `app/admin/page.tsx` (Kontrol Merkezi), `app/admin/etkinlikler/page.tsx`, `app/admin/kullanicilar/page.tsx`
- `lib/auth/admin-permissions.ts`: iki yeni yol eşlemesi ve `/admin/feed/*` önek kuralı. Yeni yetki anahtarı **yok**.
- `app/admin/islemler/page.tsx`: yalnız çift kenar boşluğu kaldırıldı.
- `components/admin/feed-review-center.tsx`: yalnız sınıf değişikliği (dar ekranda grup seçicisi taşmıyor). Dry-run, yayın ve kurtarma mantığına dokunulmadı.

Ödeme, iade, fatura, muhasebe hesaplama, iyzico, Paraşüt, Firebase oturum ve migration dosyalarında değişiklik yok (bkz. §11).

## 5. Route'lar

| Route | Yetki | Durum |
|---|---|---|
| `/admin` | dashboard | Yenilendi |
| `/admin/islem-merkezi` | dashboard (kuyruklar ayrıca kendi yetkisiyle) | Yeni |
| `/admin/sistem-durumu` | settings.manage | Yeni |
| `/admin/destek` | yalnız süper admin | Yeni |
| `/admin/etkinlikler` | events.view (iptal: events.manage) | Yenilendi |
| `/admin/kullanicilar` | users.view | Yenilendi |
| `/admin/feed/*` | feed.view | Yetki açığı kapatıldı |
| Diğer 16 admin sayfası | değişmedi | Yeni kabuk içinde |

## 6. Önce / sonra

`screenshots/00-once-*` eski hâl; `screenshots/*` yeni hâl. Bkz. §7–§10.

## 7. Mobil Preview

Staging (izole Neon dalı, Preview ortamı): https://biletfeed-git-staging-launch-03-shenteam1.vercel.app/admin (Vercel SSO korumalı, süper admin hesabıyla). Son dağıtım: `dpl_2jeewPUJ9FXkXjVMe57JcS284Dch` (staging commit `9c1d7fe`).

375×812, koyu tema: `screenshots/01…11-*-mobil-koyu.jpg` (11 ekran).

Mobil davranış:
- Hamburger menü Radix Sheet: odak çekmecenin içine alınıyor, **Esc ile kapanıyor** (gerçek tuşla doğrulandı), sayfa değişince kapanıyor.
- Yeni FAZ 3 ekranları (dashboard, İşlem Merkezi, etkinlikler, kullanıcılar, sistem durumu, destek) mobilde tablo yerine kart listesi kullanıyor.
- Yatay sayfa taşması (`scrollWidth > innerWidth`) ölçümü:

| Genişlik | Sonuç |
|---|---|
| 320 | 6 yeni ekranın hepsi taşmasız |
| 375 | 11 ekranın hepsi taşmasız (feed seçicisi düzeltildikten sonra) |
| 768 | taşmasız; kenar çubuğu gizli, çekmece aktif |
| 1024 | taşmasız (sr-only başlık taşması düzeltildikten sonra); kenar çubuğu görünür |
| 1280 / 1440 / 1920 | taşmasız |

390 ve 430 px 375 ile aynı kırılım noktasında; ayrı görüntü alınmadı, taşma ölçümü 375 ve 768 arasında yapılandırma değişmediği için aynı sonuçtadır. **Bu bir emülasyondur** (masaüstü tarayıcıda görünüm boyutu); gerçek iOS/Android cihazda test edilmedi.

Eski ekranlar (organizatörler, siparişler, muhasebe) mobilde tabloyu kendi kapsayıcısında yatay kaydırıyor; sayfa taşmıyor ama kart görünümüne çevrilmedi (bkz. §13).

## 8. Masaüstü Preview

1440×900: `screenshots/01…11-*-masaustu-acik.png` (11 ekran) ve `01/02/03/11-*-masaustu-koyu.png`.

- Kenar çubuğu 8 grup, aktif öğe neon çizgi; daraltma durumu tarayıcıda saklanıyor.
- Breadcrumb: grup › sayfa (grup adı sayfa adıyla aynıysa tekrarlanmıyor).
- ⌘K / Ctrl+K: arama penceresi açılıyor, "sistem" yazınca 2 sonuç, ilk sonuç seçili, Enter `/admin/sistem-durumu`'na götürdü (gerçek tuşlarla doğrulandı).
- Üst çubuktaki gelen kutusu rozeti İşlem Merkezi'ne gider; yalnız sayı sorgusu (hakediş kuyruğu sayılmaz).

## 9. Dark (koyu tema)

Koyu tema: dashboard, İşlem Merkezi, etkinlikler, sistem durumu (masaüstü) + 11 mobil ekran. Durum etiketleri `--bf-success/warning/danger` belirteçleriyle; marka rengi #D9F61A yalnız birincil eylem ve aktif öğede.

## 10. Light (açık tema)

11 masaüstü ekranın tamamı açık temada. Kenar çubuğu iki temada da koyu (organizatör paneliyle aynı karar, FAZ 1 belirteçleri `bg-organizer-sidebar`); içerik alanı temaya uyuyor.

## 11. Test / build

| Kontrol | Sonuç |
|---|---|
| `npx tsc --noEmit` | temiz |
| `npm test` (birim) | 117 dosya geçti, 6 atlandı · **761 test geçti, 0 başarısız, 59 atlandı** |
| Atlanan 59 test | DB entegrasyon testleri; birim koşusunda bilerek atlanır (başarılı sayılmaz) |
| DB entegrasyon (izole yerel PostgreSQL 16, `localhost:55432/biletfeed_test`, şema `prisma db push` ile güncel koddan) | **6 dosya, 59/59 geçti, 0 atlandı.** Production veya paylaşılan staging verisi kullanılmadı |
| `SKIP_MIGRATE=true npx next build` | EXIT=0, admin route'larının tamamı derlendi |
| Staging dağıtımları | 8 dağıtımın hepsi READY; her birinde `prisma/migrations` farkı **0** |
| Staging runtime hataları (son 1 saat, admin route'ları) | yok |
| Yeni FAZ 3 testleri | `list-params`, `pii`, `admin-nav` (15), `admin-event-center` (4), `admin-system-status` (8), `admin-access-roles` (7) |
| Finans/migration farkı | `git diff 6a77dbf HEAD -- prisma lib/payments lib/accounting …` **boş** |
| iCloud kopyaları (`* 2.*`, `* 3.*`) | değişen 28 dosyanın hiçbiri değil; çalışma ağacındaki kopyalar commit edilmedi |

Erişilebilirlik (1920 px, dashboard; otomatik DOM kontrolü, axe kurulu değil):
`lang="tr"`, tek `h1`, tek `main`, başlık sırası H1→H2, "İçeriğe geç" bağlantısı ilk Tab'da odaklanıyor ve odak halkası görünüyor, alt metni olmayan görsel 0, adsız düğme/bağlantı 0, etiketsiz form alanı 0.

Lighthouse: admin sayfaları oturum gerektirdiği ve Lighthouse CLI oturumu taşıyamadığı için **çalıştırılmadı**. Oturumsuz çalıştırma yalnız giriş sayfasını ölçerdi; sonuç olarak raporlanmadı.

## 12. Güvenlik / yetki

Staging, oturumsuz istek (Vercel paylaşım çerezi var, uygulama oturumu yok):

| İstek | Sonuç |
|---|---|
| `/admin`, `/admin/islem-merkezi`, `/admin/sistem-durumu`, `/admin/destek`, `/admin/kullanicilar`, `/admin/feed/kaynaklar` | 307 → `/giris?redirect=…` |
| `GET /api/admin/access` | 403 `Bu işlem için yetkiniz yok` |
| `GET /api/admin/accounting/export?type=orders` (CSV dışa aktarma) | 403 |
| `GET /api/admin/tickets?q=a` | 403 |
| `GET /api/admin/events`, `POST /api/admin/access`, `PATCH /api/admin/organizers/…` | 308 (sondaki eğik çizgi yönlendirmesi) → takip edilince 403 |

- FAZ 3 **yeni API eklemedi**; yeni ekranların hepsi sunucu bileşeni ve sayfa korumasıyla (`enforceAdminPageAccess` / `enforceSuperAdminPageAccess`).
- Menü görünürlüğü ile sayfa koruması aynı yetki tablosundan okunuyor; `admin-nav.test.ts` her menü öğesinin sayfa korumasıyla eşleştiğini doğruluyor.
- Rol kilitleri (`admin-access-roles.test.ts`): admin atama yalnız `ROLE_ADMIN` verir; süper admin ve bootstrap e-postası geri alınamaz; admin kendini düşüremez; süper adminin yetkileri düzenlenemez; erişim API'leri süper admin oturumu + aynı köken ister; serviste `SUPER_ADMIN` yazımı yok.
- Normal admin süper admin olamaz; son süper admin korunur (süper admin yalnız `SUPER_ADMIN_EMAILS` ile).
- Kullanıcı listesinde e-posta süper admin dışındakilere maskeli (`a•••@alan`).
- Destek ekranı yalnız süper admin; iletişim bilgisi göstermez.
- Liste araç çubuğu `SAFE_FORM_PROPS` kullanıyor (hidrasyon öncesi gönderim GET'e düşmez).
- Sistem durumu: sırların yalnız **adı** gösterilir; sayfa açılışında dış servis çağrısı yok; yalnız `SELECT 1` "test edildi" olabilir; bilinmeyen durum yeşil değil.
- Session revocation, Firebase token doğrulama, scanner oturum ayrımı, Preview korumaları, payout review sınıflandırması: dokunulmadı.

### Kısmi yetkili admin ile staging denemesi

Sentetik hesap `faz3-admin@example.com` (kullanıcı tarafından açıldı; parolayı ben girmedim) süper admin oturumuyla **uygulamanın kendi Yöneticiler ekranından** admin yapıldı. Yetkiler: `dashboard`, `events.view`, `organizers.view`, `users.view`. Finans, sipariş, bilet, feed, ayarlar ve hiçbir `*.manage` yetkisi yok. Veritabanında `ROLE_ADMIN` (süper admin değil) doğrulandı.

| Deneme | Sonuç |
|---|---|
| Menü | yalnız Genel Bakış, İşlem Merkezi, Tüm Etkinlikler, Organizatörler, Kullanıcılar |
| 16 yetkisiz sayfa doğrudan URL (sistem durumu, destek, yöneticiler, muhasebe, siparişler, biletler, iade, işlemler, feed, feed/kaynaklar, ayarlar, analitik, etkinlik onay, kategoriler, bannerlar, mekânlar) | hepsi `/admin?error=forbidden`'a yönlendi |
| `GET /api/admin/access`, `/orders`, `/feed`, `/tickets` | 403 |
| CSV dışa aktarma `GET /api/admin/accounting/export` | 403 |
| Yazma: `POST /api/admin/access`, `PATCH /organizers/:id`, `PATCH /events/:id`, `POST /events/:id/cancel` | 403 |
| `GET /api/admin/events` | 200 (`events.view` ile beklenen) |
| İşlem Merkezi | "Görebileceğiniz bir kuyruk yok"; rozet 0 |
| Etkinlikler | liste + "Görüntüle"; iptal düğmesi yok |
| Kullanıcılar | e-postaların hepsi maskeli |

**Bu denemede bulunan ve düzeltilen sorunlar:**

1. **Organizatörler ekranı** (eski) `organizers.view` yetkisine sahiplerin tam e-postasını ve telefonunu gösteriyor; Onayla / Beklet / Askıya Al / komisyon düzenleme düğmelerini sunuyordu. API 403 döndüğü için yazma olmuyordu, ama ekran yetkiyle tutarsızdı. Artık `organizers.manage` yoksa e-posta **sunucuda** maskeleniyor, telefon istemciye gönderilmiyor, eylemler "Yetki yok" olarak gösteriliyor.
2. **Görünen ad sızıntısı:** ad girilmeden açılan hesaplarda görünen ad e-postanın yerel kısmı; maskeli e-postayı ele veriyordu. `maskDisplayName` eklendi (testli), kullanıcı ve organizatör listelerinde süper admin dışına uygulanıyor.
3. **Kontrol Merkezi kartları:** satış/sipariş sayıları `orders.view`, kapı okutması `tickets.view`, kullanıcı sayıları `users.view`, destek sayısı yalnız süper admin ile gösteriliyor; "Onay bekleyen" bağlantısı `events.approve` istiyor.

Ekran görüntüleri: `screenshots/12-kismi-admin-dashboard-*`, `13-kismi-admin-organizatorler-*`, `14-kismi-admin-kullanicilar-*`, `organizatorler-liste-saltokunur-dark-1440.png`, `organizator-detay-saltokunur-dark-1440.png`, `organizatorler-mobil-320.jpg`.

Not: e-postayla kullanıcı araması final turda `users.manage` / süper admin ile sınırlandı (§13).

## 13. FAZ 3 final tamamlama turu

### Yapılanlar
- **Ortak tablo altyapısı** (`components/admin/control-center/data-table.tsx`): tablo, mobil kart listesi, hata/yükleme durumu, sekmeler. Sayfa başına ayrı tablo yazılmadı.
- **Organizatörler**: sunucu taraflı liste (arama, durum, doğrulama, sıralama, sayfalama); logo, ad, doğrulama, hesap durumu, etkinlik / aktif etkinlik sayısı, başvuru tarihi, şirket bilgisi. **Detay**: Genel Bakış, Profil, Etkinlikler, Şirket Bilgileri, Ekip ve Yetkiler (kapı kodları; kod değeri gösterilmez), Finansal Özet (`accounting.view`), İşlem Geçmişi. PII yalnız `organizers.manage` ile; IBAN her zaman maskeli.
- **Siparişler + İşlemler**: tek Sipariş Merkezi; "Ödeme işlemleri" sekmesi. `/admin/islemler` korunuyor ve sekmeye yönleniyor. İade düğmesi yalnız `orders.refund`.
- **Biletler**: güvenli DTO; QR doğrulama anahtarı artık hiç gönderilmiyor; e-posta / QR ile arama yalnız `tickets.manage` veya süper admin.
- **Kullanıcılar**: e-postayla hesap varlığı sorgusu yalnız `users.manage` veya süper admin.
- **Muhasebe**: salt okunur görünüm (`accounting.view`), eylem ve dışa aktarma yalnız `accounting.manage`; sayfa açılışındaki arşivleme yazması yalnız yönetim yetkisiyle. Terimler: Planlı hakediş, İptal edilmiş işlem, Ödendi işaretli. Hesaplama mantığına dokunulmadı.
- **Kategoriler / Şehirler / Mekânlar**: yeni tasarım; slug mevcut kayıtta düzenlenemiyor. Mekân düzenleme API'si olmadığı için mekânlar salt okunur.
- **Kalan ekranlar**: bannerlar, ayarlar, iade incelemeleri, feed (liste, yeni, düzenle, kaynaklar), yöneticiler, analitik, muhasebe alt sayfaları, etkinlik onayı ortak başlıkta; onay ekranı tablo + mobil kart. 14 bileşende 150 sabit palet sınıfı merkezi renk değişkenlerine taşındı.
- **Feed**: işlevler aynı; otomatik yayın durumu artık mevcut politikadan okunuyor (`resolveAutoPublishPolicy`). Koruma kaldırılmadı, toplu yayın / yayından kaldırma eklenmedi.
- **Yetki matrisi**: [`YETKI-MATRISI.md`](YETKI-MATRISI.md).

### Rol bazlı staging denemesi (dağıtım `dpl_jMmmu7Uy3vVEYoEgPHV4byW8rVdb`, READY, migration farkı 0)

Aynı sentetik hesap (`faz3-admin@example.com`) yalnız staging Neon dalında rolü değiştirilerek denendi; parola girilmedi, hesaba hiçbir aşamada `*.manage` veya süper admin verilmedi.

| Profil | Sayfa (doğrudan URL) | API okuma | Yazma / CSV | Hassas veri |
|---|---|---|---|---|
| Oturumsuz | 401 | 401 | 401 | — |
| Normal kullanıcı (`ROLE_USER`) | `/giris?error=admin_required` | 403 | 403 | — |
| Organizatör (`ROLE_ORGANIZER`) | `/giris?error=admin_required` | 403 | 403 | — |
| Kısmi admin (dashboard, users/organizers/events.view) | 9 yetkisiz ekran `/admin?error=forbidden`; organizatör listesi + 7 detay sekmesi açılıyor, eylem yok | tickets/orders 403 | organizers PATCH, categories/cities POST, CSV 403 | tam e-posta 0; e-posta araması "yetkiniz yok" |
| Salt okunur finans/satış admini (dashboard, orders/tickets/accounting/transactions.view) | muhasebe 5 sekme salt okunur; siparişler + ödeme sekmesi; islemler → siparişler; organizatör/kullanıcı forbidden | orders 200 (e-posta maskeli, sağlayıcı ref. yok); tickets 200 (`scope: basic`, QR anahtarı yok, e-posta araması 0 sonuç) | export, gider, hakediş ödendi, iade, bilet işlemi, iade talepleri **403** | tam e-posta 0 |
| Süper admin | **bu turda denenmedi**: test hesabına süper admin vermek yetki genişletmesi olur. Süper admin davranışı birim testleri ve önceki turlarla sınırlı | | | |

Mobil: organizatör listesi ve detayı 320 px'te yatay sayfa taşması yok (`scrollWidth = 320`). Bulunan tek görsel sorun (organizatör adının tabloda birkaç harfe kesilmesi) düzeltildi.

### Test hesabı kapatma
`faz3-admin@example.com` (yalnız staging): `sessions_valid_after = now()` ile tüm oturumları iptal edildi (doğrulama: `/api/auth/me` → 401); rol `ROLE_USER`, admin yetkileri boş. "Kalsın" talimatı gereği silinmedi; kanıt ve sentetik kayıtlar duruyor. Production hesaplarına dokunulmadı.

### Ölçülemeyenler (gerçek neden)
- **Lighthouse (oturumlu)**: ölçülmedi. Admin sayfaları uygulama oturum çerezi ister; Lighthouse'a çerez vermek oturum değerini komut satırına/rapora taşımak demek ve yasak. Test hesabı da kapatıldı. Admin sayfaları herkese açılmadı.
- **Süper admin pozitif yolu ve `*.manage` yazma yolu**: yetki genişletmesi gerektirdiği için staging'de denenmedi.
- **Tam genişlik taraması (375–1920, açık tema)**: bu turda yalnız 320 ve 1440 (koyu) yeniden alındı; önceki turların 375/768/1024/1280/1440/1920 görüntüleri `screenshots/` altında. Test oturumu kapatıldığı için yeni ekranların açık tema görüntüsü eksik.
- **Gerçek cihaz**: yalnız emülasyon.

## 13b. Kalan karar maddeleri
1. `transactions.view` yetkisinin geleceği (bkz. yetki matrisi, karar 1).
2. Muhasebe için ayrı dışa aktarma yetkisi (karar 2).
3. İade kuyruğunda tam IBAN (karar 3).
4. Büyüme ve Pazarlama: gerçek arka ucu olan modül olmadığı için menü eklenmedi.
5. Destek: admin için yanıt / durum değiştirme ucu yok; ekran salt okunur kaldı, sahte düğme eklenmedi.

## 14. PR / release

- Ayrı **taslak PR**: `design/faz3-admin-control-center` → `design/faz2-organizer-studio`. FAZ 1 (PR #19) ve FAZ 2 (PR #20) birleşmeden birleştirilmemeli.
- Sıra: PR #19 → PR #20 → FAZ 3 PR. `main`'e merge production dağıtımıdır; **onayınız olmadan yapılmaz**.
- Yeni migration yok, yeni env değişkeni yok, yeni ücretli servis yok.
- Staging'e her itiş `staging/launch-03` dalına merge ile yapıldı; production'a dokunulmadı.

