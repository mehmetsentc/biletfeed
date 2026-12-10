# FAZ 4 — Profesyonel Kullanıcı Deneyimi ve Dijital Bilet Cüzdanı · Nihai Rapor

Tarih: 2026-12-10 · Dal: `design/faz4-user-experience` · PR #22 (taslak, taban `design/faz3-admin-control-center`)
Son commit: `508254b` · Staging: `staging/launch-03` ← `0d1c0b8` (migration farkı 0)

## 1. Özet
Kullanıcı hesabı tek bir gruplu kabukta (ETKİNLİKLERİM / HESABIM / GÜVENLİK / YARDIM) toplandı. Biletlerim, sekmeli bir
dijital cüzdan oldu. Bilet detayında güvenli bir QR ekranı, çevrimdışı indirme ve onaylı aktarım var. Sipariş geçmişi,
favoriler (FAZ 1 EventCard), takip ettiklerim, bildirimler, profil, güvenlik ve destek sayfaları gerçek veriye bağlandı.
Gerçek olmayan işlevler (sahte e-posta değiştirme, sahte hesap silme, gönderilmeden "başarılı" gösteren destek formu,
yalnız tarayıcıya yazılan değerlendirmeler ve profil alanları, kaydetmeyen "Kaydet" düğmesi) kaldırıldı veya dürüst
metinle değiştirildi. Migration yok. Ödeme, finans, fatura ve Wallet kodu değişmedi.

## 2. Yapılan işler (commit'ler)
| Commit | Konu |
|---|---|
| 17bc4e8 | Hesap ve bilet altyapısı envanteri (`ALTYAPI-ENVANTERI.md`) |
| 818dffe | `/siparislerim`: salt okunur, sahibine kapsamlı, sayfalı sipariş geçmişi |
| 5c62b3b | Biletlerim cüzdanı: Yaklaşan / Geçmiş / Aktarım bekleyen / İptal-iade sekmeleri, arama, sıradaki etkinlik |
| 08ed08b | QR giriş ekranı, çevrimdışı PDF/görsel, onaylı aktarım |
| 6bb4a68 | QR ve bilet görseli paylaşımlı önbelleğe yazılmaz |
| 600ada3 | Gruplu hesap navigasyonu, tek AccountShell, mobil chip menü |
| 4cec98e | `/profil` kişisel merkez, Kişisel Bilgiler, Takip Ettiklerim |
| f477f27 | Güvenlik ve oturumlar sayfası; sahte formlar kaldırıldı |
| 686b15a | Bildirimler: kategori sekmeleri, güvenli iç bağlantılar, doğru okundu durumu |
| 45e0728 | Favoriler: EventCard ile Yaklaşan / Geçmiş |
| 3bca19b | Destek: yalnız gerçek kayıtta başarı, çift gönderim engeli, sipariş referansı |
| ee3d15b | Değerlendirmeler: yalnız tarayıcıya yazılan sahte kayıt kaldırıldı |
| 1a92239 | Kullanılmayan yerel profil depolama kodu kaldırıldı |
| 2fb386c | İlgi alanları formu kaydediyormuş gibi davranmıyor |
| 4edb70e | `/profil/*` altında sunucu tarafı oturum kapısı |
| 74a12bb | Kullanılamayan bilete QR'lı giriş belgesi üretilmez |
| 508254b | A/B veri izolasyonu betiği (`scripts/faz4-ab/`, yalnız yerel) |

## 3. Hesap kabuğu ve navigasyon
- Masaüstü: 260 px yan menü, grup başlıkları ve `aria-current`. Mobil: sabit olmayan, yatay kayan chip menü; aktif chip
  görünür alana kaydırılır. Üst üste binen sabit çubuk yok (alt site navigasyonu tek sabit öğe).
- Eski `AccountProfileTabs` 6 sayfadan kaldırıldı. Ana içerik `main#hesap-icerik`.

## 4. /profil kişisel merkez
Sunucuda yalnız gerçek veriyle oluşturulur: sıradaki bilet (token ve QR çıkarılmış), aktif bilet, favori, takip ve
okunmamış bildirim sayıları, son 3 sipariş. Bir kaynak hata verirse uydurma sayı yerine "— · yüklenemedi" gösterilir.

## 5. Biletlerim (dijital cüzdan)
Sekmeler, sayaçlar, arama ve etkinliğe göre gruplama. Liste HTML'inde hiçbir `validationToken` yok (A/B ile doğrulandı).

## 6. QR güvenliği
- QR yalnız bilet detayında, istemcide canvas'a çizilir. Liste, merkez, bildirim ve analitik çıktılarında token yok.
- Detay, PDF ve görsel yanıtları `private, no-store`; detay `noindex`.
- İade, iptal, kullanılmış ve bitmiş etkinlik biletlerinde QR gösterilmez ("Bu bilet girişte kullanılamaz").
- **Yeni (74a12bb):** Bu biletler için PDF, görsel ve e-postadaki token'lı PDF bağlantısı artık 409 döner, yani QR'lı
  giriş belgesi üretilmez. Önceden bu belgeler hâlâ indirilebiliyordu (kapı yine de reddederdi).
- Ekran görüntülerinde QR maskelendi.
- Bilinen risk: Yazdırma bağlantısı token'ı sorgu dizesinde taşır (mevcut davranış, değiştirilmedi).

## 7. Çevrimdışı erişim
PDF ve SVG görsel sunucuda, sahiplik kontrolüyle üretilir ve `private, no-store` döner. localStorage, sessionStorage veya
service worker önbelleğine ham token yazılmaz. Kullanıcıya "kaydedilen dosya geçerliliği garanti etmez" uyarısı gösterilir.

## 8. Aktarım
Alıcı e-postası girildikten sonra onay penceresi açılır; geri alma olmadığı açıkça yazılır. A/B ile doğrulananlar:
gönderen kendi aktarımını kabul edemez; kabul öncesinde bilet A'da kalır ve "Aktarım bekliyor" görünür; B kabul eder;
sonrasında A ne sayfayı ne PDF'i açabilir (404).
Bilinen riskler (değiştirilmedi, ayrı karar gerektirir):
- Kabulde `validationToken` döndürülmüyor ve bilet durumu yeniden kontrol edilmiyor.
- Bekleyen aktarımı iptal eden bir API yok.

## 9. Sipariş geçmişi
`/siparislerim` salt okunurdur ve yalnız oturum sahibinin siparişlerini gösterir. Sayfalıdır ve `noindex`'tir. Süresi
dolmuş bekleyen sipariş satış gibi görünmez. İade ve fatura talebi bu sayfadan yapılmaz, destek sayfasına yönlendirilir.
Yeni fatura akışı eklenmedi.

## 10. Favoriler, takip, bildirimler
- **Favoriler:** FAZ 1 EventCard kullanılır; Yaklaşan ve Geçmiş sekmeleri var. Kart, sunucu onayından sonra listeden düşer.
- **Takip Ettiklerim:** Organizatörler ve mekânlar listelenir. "Takibi bırak" işlemi `POST /api/follows` ile yapılır.
- **Bildirimler:** Tümü / Okunmamış / Bilet / Etkinlik / Güvenlik sekmeleri var.
  - Bağlantılar yalnız UUID'den kurulan sabit iç yollardır.
  - Okundu durumu sunucu başarısından sonra değişir.
  - Otomatik izin istemi yok.

## 11. Profil, güvenlik, destek
- **Kişisel Bilgiler:** Yalnız görünen ad ve avatar düzenlenir. Doğrulama Zod ile yapılır ve form `SAFE_FORM_PROPS`
  kullanır; kaydedilmemiş değişiklikte uyarı verilir. E-posta salt okunurdur.
- **Güvenlik ve Oturumlar:** E-posta ve doğrulama durumu, giriş sağlayıcıları ve şifre değiştirme (yalnız şifre
  sağlayıcısında) burada.
  - "Bu cihazdan çıkış" düğmesi var.
  - "Tüm cihazlardan çıkış" onay penceresinden sonra `revoke-all-sessions` çağırır.
  - Sahte cihaz listesi yok. Hesap kapatma için destek yolu gösterilir.
- **Destek:** Kategori ve isteğe bağlı sipariş referansı seçilir. Gönderim sürerken çift gönderim engellenir. Başarı
  yalnız sunucu kayıt numarası döndüğünde gösterilir.
- **Değerlendirmeler ve İlgi Alanları:** Yalnız tarayıcıya yazılan sahte veriler kaldırıldı. İlgi alanlarının sunucu
  tarafı yok, sayfada bu dürüstçe belirtiliyor.

## 12. Veri izolasyonu (A/B) — 56/56 PASS
Yerel izole PostgreSQL üzerinde, iki sentetik kullanıcıyla (Ayşe ve Berk Sentetik) ve gerçek üretim derlemesine karşı
(`next start`) çalıştırıldı. Production, staging, Firebase, e-posta ve ödeme sağlayıcısına dokunulmadı.
Betik: `scripts/faz4-ab/`.

| Alan | Kontrol sayısı | Sonuç |
|---|---|---|
| Anonim sayfa / API erişimi | 13 | PASS |
| Bilet sahipliği (URL, PDF, görsel), önbellek, noindex | 8 | PASS |
| Liste / iade / kullanılmış bilette token ve QR sızıntısı | 4 | PASS |
| Kullanılamayan bilette giriş belgesi (yeni) | 4 | PASS |
| Siparişler | 4 | PASS |
| Bildirimler, favoriler, takip | 6 | PASS |
| Profil merkezi, hesap değiştirme | 4 | PASS |
| Destek kaydının sahibi | 1 | PASS |
| Aktarım | 6 | PASS |
| Oturum iptali (revoke-all), B'nin etkilenmemesi | 5 | PASS |

İlk koşuda 3 kontrol başarısız oldu: `/profil` ve `/profil/destek` anonim ve iptal edilmiş oturumda 200 döndü. Veri
sızıntısı yoktu; yönlendirme yalnız istemci tarafındaydı. Bu, sunucu tarafı kapıyla (4edb70e) düzeltildi.

## 13. Hesap değiştirme ve oturum iptali temizliği
Aynı istemcide A'dan B'ye geçişte B, A'nın verisini görmez. Tüm sayfalar dinamik, sunucu verisi oturuma bağlı ve
paylaşımlı önbellek kapalı. `revoke-all` sonrasında A'nın eski çerezi sayfa açamaz, API'de 401 alır ve PDF indiremez;
B'nin oturumu etkilenmez. Yerelde kalmış eski profil ve değerlendirme anahtarları `clearLegacy*` ile temizlenir.

## 14. Doğrulama ve sınırlamalar
| Kontrol | Sonuç |
|---|---|
| `npx tsc --noEmit` | Temiz |
| `npm test` | 774 geçti, 59 atlandı (DB gerektiren testler; ayrı koşuldu) |
| `npm run test:integration` (yerel izole PG) | 59/59 |
| `SKIP_MIGRATE=true next build` | EXIT 0; hesap sayfaları dinamik |
| A/B izolasyon | 56/56 |
| Staging deploy | `dpl_6amv7QkBJuPfuK3SDqgwLUoHwx1h` READY (`0d1c0b8`, migration farkı 0). Anonim kontrol: `/api/notifications` 401, bilet PDF 401, `/profil/destek` → `/giris` yönlendirmesi |
| Ekran görüntüleri | 15 adet (aşağıda) |
| Lighthouse | **Çalıştırılmadı.** Ortamda Lighthouse/Chrome DevTools denetim aracı yok; staging Vercel koruması arkasında. Atlanan test başarılı sayılmadı. |
| Otomatik a11y denetimi (axe vb.) | **Çalıştırılmadı.** Elle: `aria-current`, `role=tab`, `role=alert`, odak halkaları, ≥16 px giriş, ≥44 px dokunma hedefi kodda kontrol edildi. |

Ekran görüntüleri (`screenshots/`, sentetik veri, QR maskeli):
- Mobil açık tema (375 px): biletlerim, siparişler, favoriler, takip, bildirimler, QR, aktarım, aktarım onayı.
- Masaüstü koyu tema (1440 px): biletlerim, siparişler, favoriler, takip, bildirimler, QR, iade bilet.

Eksikler:
- **`/profil`, Kişisel Bilgiler, Güvenlik, Destek görüntüleri alınamadı.** Bu sayfalar istemcide Firebase oturumu
  bekliyor ve yerel izole ortamda Firebase istemcisi yapılandırılmadı. Staging'de bir test hesabıyla girişi kullanıcının
  yapması gerekir; Claude parola girmez.
- Mobil koyu ve masaüstü açık kombinasyonları kapanışta emulator ile çekildi (aşağıda).
- Yerel görüntülerde başlıktaki ad "Misafir Kullanıcı" görünüyor (istemci Firebase yok); sunucu verisi doğru kullanıcıya ait.

## Değişmeyenler
- **Wallet:** `WALLET_ENABLED` kapalı; Apple/Google Wallet kodu değişmedi.
- **Finans:** iyzico, Paraşüt, Tosla, ödeme algoritmaları, finansal hesaplama, iade, fatura, payout kodu değişmedi
  (diff'te bu alanlara ait dosya yok). iyzico/Paraşüt testi yapılmadı; gerçek tahsilat/fatura/iade yok.
- **Migration yok:** `prisma/` değişmedi; G02/G03 dahil edilmedi; production DB'ye yazılmadı.
- **Kimlik doğrulama:** Firebase token doğrulaması, oturum çerezleri, session revocation, scanner kapsamı, admin/organizatör
  yetkileri değişmedi; yalnız `/profil` layout'una mevcut `verifySessionCookie` kapısı eklendi.
- iCloud kaynaklı "X 2 / X 3" kopyaları dahil edilmedi.

## Açık riskler / karar bekleyenler
Önceki sürümdeki beş açık risk aşağıdaki "Güvenlik kapanışı" bölümünde kapatıldı. Kalanlar:
1. Lighthouse / axe çalıştırılamadı: yerelde kurulu değil ve yeni paket indirmek onay gerektiriyor.
   Yerleşik tarayıcı taraması yapıldı (aşağıda).
2. İlgi alanlarının kalıcı depolaması için migration gerekiyor. Ayrı iş olarak bekliyor; form kaldırıldı.
3. Bekleyen aktarımın son kullanma süresi (7 gün) `createdAt`'ten hesaplanıyor; ayrı bir kolon yok.
   Ayrı kolon migration gerektirir.

---

## FAZ 4 güvenlik kapanışı (2026-12-10)

### Bilet aktarımı (`4b6574f`, `c118270`)
Önce durum: kabulde token ve kod yenilenmiyordu. Kapıda manuel BF kodu ile eski sahip içeri girebiliyordu. Bilet ve etkinlik durumu yeniden kontrol edilmiyordu, satır kilidi de yoktu. Yapılanlar:

- **Kabul tek transaction'da.** Aktarım ve bilet satırları `FOR UPDATE` ile kilitlenir. Ardından şunlar yeniden kontrol edilir:
  - aktarım durumu ve süresi;
  - alıcı e-postası ve kendine aktarım;
  - biletin hâlâ gönderende olması;
  - bilet VALID, girişi yok, davetiye değil, silinmemiş;
  - etkinlik iptal edilmemiş, tamamlanmamış, bitmemiş.
- **Kabulde yalnız o biletin** doğrulama token'ı (yeni nonce) ve bilet kodu yenilenir. İmza anahtarı değişmez, toplu rotasyon yok.
- Güncelleme eski token'a koşullu yazılır; eşzamanlı okutma ya da ikinci kabul `count≠1` ile reddedilir.
- **Kapı tarafı:** giriş talebi token koşullu. Aktarım okutmayla yarışırsa yalnız biri başarılı olur.
- **Sipariş, kapasite ve aktarım geçmişi** değişmez.
- **İptal:** `POST /api/tickets/transfers/{id}/cancel`.
  - Yalnız gönderen ve hâlâ sahip olan iptal edebilir; alıcı 403 alır.
  - Tamamlanmış aktarım geri alınamaz (409). İptal edilmiş aktarım kabul edilemez.
  - Tekrarlanan iptal no-op'tur.
  - Bilet detayında onay diyaloğuyla sunulur.
- **Testler:** gerçek PostgreSQL'de 13 entegrasyon testi, 15 senaryonun tamamını kapsar. Sonuç gerçek `validateTicketInput` okutma sonucundan okunur:
  - eski QR, PDF ve manuel kod reddedilir; yeni QR kabul edilir;
  - çift kabulde 1 başarı;
  - kabul + iptal yarışında 1 başarı;
  - okutma + kabul yarışı;
  - bitmiş etkinlik;
  - süresi dolmuş aktarım.

### QR token ve yazdırma (`c84656d`, `6eb41b7`)
- Yazdırma `/biletlerim/{id}/yazdir` adresine taşındı. Adreste token yok; sayfa oturum ve sahiplik ister, başkasına 404 döner.
  - `noindex`, `referrer: no-referrer`, dinamik.
  - QR sunucuda çizilir. A/B testi ham QR metninin istemci yüküne düştüğünü gösterdi; bu da kaldırıldı.
- Eski e-posta bağlantıları (`/bilet/{kod}?token=`) çalışmaya devam ediyor. Kontrolsüz geçersiz kılma yapılmadı.
- **Analitik:** `/bilet/`, `/davetiye/`, `/biletlerim/` ve `/eventjoy/` yolları site izleyicisine ve GA'ya gitmez. GA `page_location` alanından `token`, `id`, `code`, `inviteToken`, `oobCode` ve `apiKey` temizlenir.
- `/bilet` ve yazdırma düzenlerinde `referrer: no-referrer` var.

### Diğer kapanışlar
- **Favoriler (`a65ffcb`):** sorgu hatası artık boş liste gibi görünmüyor. "Yüklenemedi" uyarısı (`role=alert`) ve güvenli "Tekrar dene" gösteriliyor.
- **İlgi alanları (`6f14204`):** kalıcı depolaması yoktu.
  - Çalışıyormuş gibi görünen form kaldırıldı.
  - `/ilgi-alanlari` adresi `/profil`'e yönlenir. `/profil/ilgi-alanlari` dürüst bir bilgi sayfası oldu.
  - Migration ihtiyacı ayrı iş olarak kaydedildi.
- **FAZ 3 yetkileri (`7855ef5`):** ayrıntılar `docs/reports/faz3/YETKI-MATRISI.md` içinde.
  - `transactions.view` kullanımdan kalktı; `/admin/islemler` artık `orders.view` istiyor.
  - CSV dışa aktarma `accounting.manage` istiyor ve yanıtlar `no-store`.
  - Tam IBAN yalnız yeni `finance.iban.view` yetkisiyle görünüyor; aynı kural API, panel, liste, detay ve CSV'de geçerli.
  - Hiçbir kullanıcının erişimi genişlemedi.
- **Oturum iptali saat dilimi hatası (`2c39bd0`):** emulator testinde bulundu.
  - "Tüm cihazlardan çıkış" kesmesi ham SQL'de veritabanı oturumunun saat dilimine göre yazılıyordu. Europe/Istanbul oturumlu yerel PG'de kesme 3 saat ileri kaydı ve kullanıcı giriş yapamadı.
  - Production Neon UTC olduğundan orada beklenmez; yine de değer açıkça UTC'ye çevriliyor.
  - Üç saat diliminde entegrasyon testi eklendi.
- **Erişilebilirlik (`73f0549`):** hesap kabuğundaki ikinci `<main>` landmark'ı kaldırıldı.

### A/B regresyonu — 65/65 PASS
Önceki 56 kontrole 9 yeni kontrol eklendi:
- yazdırma: sahip açar, başkası 404 alır, anonim girişe yönlenir;
- detayda token taşıyan bağlantı yok;
- iade edilmiş bilette belge yok;
- alıcı iptal edemez;
- kabulde token ve kod yenilenir;
- tamamlanmış aktarım geri alınamaz;
- ikinci kabul 409 döner.

Çıktı `docs/reports/faz4/ab-sonuc-kapanis.txt` dosyasında. İlk çalıştırmada 7 kontrol FAIL verdi:
- **6 kontrol:** yerel ortamda `TICKET_SECRET_KEY` tanımlı değildi; kabul kapalı-güvenli olarak 500 döndü. README güncellendi.
- **1 kontrol:** ham QR metni istemci yüküne düşüyordu (gerçek bulgu, düzeltildi).

### Ekran görüntüleri (izole Firebase Auth Emulator)
Kurulum:
- Ortam: `demo-biletfeed-auth` projesi (bulut bağlantısı yok), yerel PostgreSQL, port 3201.
- Emulator bağlantı kodu GÖREV 08.2 dalından yalnız geçici bir scratch worktree'de uygulandı; bu dala commit edilmedi.
- Bu oturumda üretilmiş sentetik hesapla giriş yapıldı.

Eklenen görüntüler (`screenshots/`):
- `mobil-koyu-{profil,bilgilerim,guvenlik,destek}.jpg`
- `masaustu-acik-{profil,bilgilerim,guvenlik,destek}.jpg`

Bu görüntüler, daha önce "Misafir Kullanıcı" görünen başlığı istemci Firebase oturumuyla gerçek adla gösteriyor.

### Erişilebilirlik ve performans
- Lighthouse ve axe-core yerelde yok. Kurulum yeni paket indirmeyi gerektirdiği için yapılmadı; **ölçüm yok, puan iddia edilmiyor.**
- Yerleşik DOM taraması `/profil`, `/bilgilerim`, `/guvenlik` ve `/destek` sayfalarında 1280 px genişlikte çalıştırıldı. Hepsinde:
  - tek `h1`, `lang=tr`;
  - adsız buton veya bağlantı yok, etiketsiz form alanı yok, `alt`'sız görsel yok;
  - başlık seviyesi atlaması yok, yatay taşma yok.
- Tek bulgu iç içe `main` landmark'ıydı; düzeltildi.
