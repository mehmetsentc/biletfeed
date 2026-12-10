# FAZ 3 — Admin yetki matrisi

Kaynak: `lib/auth/admin-permissions.ts` (`ADMIN_NAV_PERMISSIONS`), `app/admin/**/page.tsx` (`enforceAdminPageAccess`), `app/api/admin/**/route.ts` (`guardAdminRead` / `guardAdminMutation` / `requireAdminPermission` / `requireSuperAdminSession`). Süper admin her yetkiye sahiptir. Sunucu tarafı denetimi tek doğruluk kaynağıdır; ekrandaki gizleme yalnız kullanıcı deneyimidir.

Bu çalışmada **hiçbir mevcut kullanıcının yetkisi genişletilmedi.** Tüm değişiklikler ya ekranı API'nin zaten istediği yetkiye indirdi ya da API yanıtından fazla veriyi çıkardı.

## Matris

| Ekran | Sayfayı açma | API okuma | API yazma | Dışa aktarma | Hassas veri (tam) | İşlem |
|---|---|---|---|---|---|---|
| Kontrol Merkezi `/admin` | `dashboard` | kart başına modül yetkisi | — | — | — | — |
| İşlem Merkezi | `dashboard` | kuyruk başına modül yetkisi | — | — | — | yalnız bağlantı |
| Sistem Durumu | `settings.manage` | — | — | — | gizli değer gösterilmez | — |
| Kullanıcılar | `users.view` | sayfa sunucuda okur | uç yok | — | e-posta: süper admin; **e-postayla arama: süper admin veya `users.manage`** | — |
| Yöneticiler | süper admin | süper admin | süper admin | — | süper admin | atama / yetki |
| Organizatörler + detay | `organizers.view` | sayfa sunucuda okur | `organizers.manage` (PATCH) | — | iletişim, vergi no, adres: `organizers.manage`; IBAN her zaman maskeli; finansal özet `accounting.view`; destek kaydı süper admin | onay / askı / doğrulama / hizmet bedeli: `organizers.manage` |
| Etkinlikler | `events.view` | `events.view` | `events.manage` | — | — | iptal / düzenleme: `events.manage` |
| Onay Bekleyenler | `events.approve` | — | `events.approve` | — | — | onay / ret |
| Kategoriler | `categories.manage` | sayfa | `categories.manage` | — | — | ekle / düzenle (slug kilitli) |
| Şehirler | `cities.manage` | sayfa | `cities.manage` | — | — | ekle / düzenle (slug kilitli) |
| Mekânlar | `venues.manage` | sayfa | uç yok (salt okunur) | — | — | — |
| Siparişler (+ Ödeme işlemleri sekmesi) | `orders.view` | `orders.view` | — | — | müşteri e-postası: süper admin | iade: `orders.refund` |
| `/admin/islemler` (eski adres) | `transactions.view` | — | — | — | — | Siparişler › Ödeme işlemleri'ne yönlenir (`orders.view` ister) |
| İade İncelemeleri | `orders.refund` | `orders.refund` | `orders.refund` | — | iade operasyonu için tam IBAN ve müşteri adı görünür | talep / EFT durumu |
| Biletler | `tickets.view` | `tickets.view` | `tickets.manage` | — | e-posta: süper admin; **e-posta / QR anahtarıyla arama: süper admin veya `tickets.manage`**; QR anahtarı hiç gönderilmez | elle giriş / QR yenile / iptal: `tickets.manage` |
| Muhasebe (+ alt sayfalar) | `accounting.view` | sayfa sunucuda okur; belge/fatura uçları `accounting.manage` | `accounting.manage` | `accounting.manage` | e-posta: süper admin | fatura / hakediş / gider: `accounting.manage` |
| Feed (+ yeni, düzenle) | `feed.view` | `feed.view` | `feed.manage` | — | — | yayın / düzenleme: `feed.manage` |
| Feed kaynakları | `feed.view` | `feed.view` | `feed.manage` | — | — | — |
| Bannerlar | `banners.manage` | `banners.manage` | `banners.manage` | — | — | — |
| Analitik | `analytics.view` | — | — | — | — | — |
| Ayarlar | `settings.manage` | `settings.manage` | `settings.manage` | — | gizli değer gösterilmez | — |
| Destek Talepleri | süper admin | sayfa | admin ucu yok | — | süper admin | yok (salt okunur) |

## Bu çalışmada giderilen uyumsuzluklar

| # | Sorun | Önce | Sonra |
|---|---|---|---|
| 1 | Muhasebe ekranı `accounting.view` ile açılıyor; dışa aktarma, fatura belgesi ve yazma uçları `accounting.manage` istiyordu | Düğmeler görünüyor, tıklayınca 403 | Yönetim yetkisi yoksa eylem bileşenleri gönderilmiyor, salt okunur tablo çıkıyor |
| 2 | Muhasebe › Faturalar sekmesi sayfa açılınca eski kayıtları arşivliyordu (yazma) | Salt okunur admin açınca da çalışıyordu | Yalnız `accounting.manage` ile çalışıyor |
| 3 | İşlemler ekranı `transactions.view` ile açılıyor, verisi `orders.view` isteyen API'den geliyordu | Sayfa açılıyor, veri 403 | Adres korunuyor, Siparişler › Ödeme işlemleri'ne yönleniyor |
| 4 | Siparişler ekranı iade düğmesini her `orders.view` sahibine gösteriyordu | Düğme görünüyor, uç 403 | Düğme yalnız `orders.refund` ile |
| 5 | Bilet ekranı eylem düğmelerini her `tickets.view` sahibine gösteriyordu | Düğme görünüyor, uç 403 | Düğmeler yalnız `tickets.manage` ile |
| 6 | **`GET /api/admin/tickets` ham kaydı döndürüyordu: QR doğrulama anahtarı (`validationToken`) ve tam e-postalar** | `tickets.view` sahibi QR anahtarını görebiliyordu | Güvenli DTO; anahtar gönderilmez; e-posta maskeli |
| 7 | `GET /api/admin/orders` müşteri e-postasını ve sağlayıcı referansını döndürüyordu | Tam veri | E-posta süper admin dışına maskeli; sağlayıcı referansı yok |
| 8 | Kullanıcı aramasında e-postayla hesap varlığı sorgulanabiliyordu | Her `users.view` sahibi | Yalnız süper admin veya `users.manage`; diğerleri görünen adla arar |
| 9 | Organizatör ekranı iletişim bilgisini `organizers.view` sahibine gösteriyordu (önceki tur) | Tam e-posta / telefon | `organizers.manage` olmadan maskeli |

## Ayrı karar bekleyen maddeler (erişim genişletilmedi)

1. **`transactions.view` yetkisinin anlamı.** Yetki tanımlı ama arkasında ayrı bir işlem/transaction ekranı veya API yok; eski İşlemler ekranı sipariş verisini gösteriyordu. Yalnız `transactions.view` sahibi bir admin artık sipariş verisini göremez (önce de API 403 dönüyordu). Bu yetki kaldırılsın mı, yoksa `orders.view` altında salt okunur ödeme görünümüne mi bağlansın? İşletme kararı.
2. **Muhasebe dışa aktarma için ayrı yetki.** Bugün dışa aktarma `accounting.manage` istiyor. Yalnız rapor indirmesi gereken bir mali müşavir rolü için `accounting.export` gibi ayrı bir yetki gerekirse yetki modeline eklenmeli. Eklenmedi.
3. **İade operasyonunda tam IBAN.** `orders.refund` sahibi banka EFT kuyruğunda tam IBAN görüyor; EFT'yi göndermek için gerekli. Dört göz onayı istenirse ayrı karar.
4. **Görünen ad aramasında kalan risk.** Yalnız `users.view` sahibi, e-postanın yerel kısmıyla aynı olan bir görünen adı arayarak bir kaydın varlığını görebilir (sonuç maskeli, alan adı görünmez). Tamamen kapatmak, görünen ad aramasını da kapatmak demek.

## FAZ 4 kapanışında verilen kararlar (2026-12-10)

Hiçbir mevcut kullanıcının yetkisi genişletilmedi; belirsiz durumda erişim kısıtlandı.

1. **`transactions.view`**: Kullanımdan kalktı. Atanabilir yetkiler listesinden çıkarıldı; kayıtlı değerler okunabilsin diye anahtar korunuyor ama hiçbir sayfayı açmıyor. Eski `/admin/islemler` adresi artık `orders.view` istiyor ve yalnız bu yetkiye sahip olana Siparişler › Ödeme işlemleri'ni açıyor.
2. **Muhasebe dışa aktarma**: Ayrı bir yetki eklenmedi. Bütün CSV dışa aktarmaları (KDV, BA/BS, hakediş) `accounting.manage` istiyor. `accounting.view` salt okunur kaldı; dışa aktarma düğmesi gösterilmiyor ve API 403 dönüyor. CSV yanıtları `private, no-store`.
3. **Tam IBAN**: Yeni yetki `finance.iban.view` ("Tam IBAN görüntüle"). Süper admin bu yetkiye otomatik sahip; diğer adminlere açıkça verilmesi gerekiyor. `orders.refund` ve `accounting.manage` artık tek başına tam IBAN göstermiyor. Kural (`ibanForViewer`) her yerde aynı:
   - Banka iade talepleri API'si ve paneli.
   - Muhasebe hakediş listesi.
   - Etkinlik muhasebe detayı.
   - Organizatör detayı.
   - Hakediş CSV'si.
