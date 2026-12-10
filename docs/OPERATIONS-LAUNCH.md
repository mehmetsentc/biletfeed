# Kontrollü lansman operasyon rehberi (kapı, iptal/erteleme, manuel iade)

Kapsam: 15.12.2026 kontrollü ticari lansman. Bu rehber kodda var olan akışları anlatır;
otomatik toplu iade, kartla otomatik iade ve gerçek müşteri bildirimi otomasyonu **kapalıdır**.

## 0. Ücretli satış kilidi (2026-12-11)

- Ücretli ödeme yalnız production env'de `PAID_CHECKOUT_ENABLED=true` iken başlar (`lib/payments/sales-lock.ts`). Tanımsız = kapalı.
- Bugün production'da tanımlı değil: ticari satış **NO-GO**.
- Kilit kapalıyken ücretsiz etkinlikler, harici etkinlik yönlendirmesi, mevcut biletler, QR girişi, transfer, iade ve ödeme callback'leri çalışmaya devam eder.
- Açmak için ticari kabul (iyzico, Paraşüt, G02/G03) tamamlanmalı ve proje sahibi açıkça onaylamalı. Ardından değişken eklenir ve yeniden dağıtım yapılır.

## 1. Satış ön koşulu (organizatör)

Ücretli bilet içeren etkinlik ancak organizatör **satışa hazır** ise onaylanır
(`lib/services/organizer-sales-readiness.ts`):

- Organizatör durumu `approved`
- Admin → Organizatörler → **İşletme doğrulandı** (belgeler elle kontrol edildikten sonra)
- Fatura profili: IBAN, yasal unvan, vergi dairesi, 10–11 haneli VKN/TCKN, adres

Yayındaki ücretsiz bir etkinliğe sonradan ücretli bilet eklemek de aynı kontrole tabidir.
Mevcut doğrulanmamış organizatörlerin ücretli etkinlikleri yeniden onaylanmadan önce doğrulanmalıdır.

## 2. Kapı (QR) operasyonu

### İnternet zorunluluğu
Tarayıcı **çevrimiçi doğrulama** yapar; çevrimdışı kuyruk kodda vardır ama tarama
akışına bağlı değildir. Bağlantı yokken:

- Bilet **kabul edilmez**, giriş kaydı yazılmaz; ekranda “Bağlantı hatası” görünür.
- Bağlantı geri gelince kamera aynı QR'ı tekrar okur ve normal doğrulanır
  (yerel E2E: kesinti sırasında 0 kayıt, geri gelişte tek giriş, `entry_count = 1`).
- Tarayıcı sayfası kamera bileşeni yüklenmeden çevrimdışı kalırsa hata ekranı açılır;
  “Tekrar Dene” bağlantı gelince çalışır.

### Zorunlu hazırlık (her kapı için)
1. Birincil bağlantı (mekân Wi-Fi'si) **ve yedek bağlantı** (farklı operatörden mobil veri /
   taşınabilir modem). Kapı başına en az bir yedek hat.
2. Kapı açılmadan **en az 15 dk önce**: `giris.biletfeed.com` → kapı kodu → kamera açık,
   bir test bileti okutulmuş olmalı (sayfa ve kamera bileşeni önbelleğe alınır).
3. Telefon dikey; QR ekranın ortasındaki kutuya tam sığmalı.
4. Kapı kodu yalnızca kendi etkinliğine yetkilidir; başka etkinliğin bileti “Geçersiz bilet”
   döner. Kod en fazla 10 kişiyle paylaşılır, süresi dolunca yenisi panelden alınır.
5. Bağlantı tamamen kesilirse: bilet kodları organizatör panelinden (Biletler → CSV indir) önceden indirilen liste
   ile **elle kontrol edilir**, isim + bilet kodu kâğıda yazılır; bağlantı gelince
   **Manuel** sekmesinden bilet kodu girilerek sisteme işlenir (çift girişi sistem engeller).

### Tarama sonuçları
| Ekran | Anlamı | Kapı ekibi |
|---|---|---|
| Giriş yapıldı | Geçerli, giriş kaydedildi | İçeri al |
| Daha önce kullanıldı | Aynı bilet ikinci kez | Alma; sorumluya yönlendir |
| İade edilmiş | Bilet iade edildi | Alma |
| Geçersiz bilet — bulunamadı | İptal edilmiş/silinmiş bilet | Alma |
| Geçersiz bilet — yalnızca tanımlı etkinlik | Yanlış etkinlik / yetkisiz kapı | Alma; doğru kapıya yönlendir |

İki terminal aynı bileti aynı anda okursa yalnızca biri “Giriş yapıldı” alır (E2E doğrulandı).

## 3. Etkinlik iptali

1. Organizatör panelinde etkinlik durumu **İptal** yapılır (seri etkinlikte her seans).
2. Etki: satış **anında durur** (sipariş yalnızca `published` etkinlikte açılır); siparişler ve
   biletler **silinmez**; denetim kaydı `event.cancelled` (ücretli sipariş ve aktif bilet sayısıyla).
3. Etkinlik sayfasında kırmızı uyarı: satış durdu, iade talebi Profil → Destek üzerinden.
4. Etkilenen müşteriler: Admin → Siparişler (etkinlik filtresi) veya organizatör paneli
   sipariş listesi. **Toplu bildirim otomatik gönderilmez**; ekip, onaylı metinle e-posta/SMS'i
   elle gönderir ve gönderimi destek kaydına not eder.

## 4. Erteleme / tarih değişikliği

1. Etkinlik düzenleme ekranından yeni tarih girilir.
2. Ücretli siparişi veya aktif bileti olan etkinlikte eski→yeni tarih `scheduleHistory`'ye
   yazılır (son 10) ve `event.rescheduled` denetim kaydı oluşur.
3. Etkinlik sayfasında eski tarih üstü çizili, yeni tarih vurgulu gösterilir
   (Europe/Istanbul). Biletler **geçerli kalır**.
4. Yeni tarihe katılamayan müşteri iade talebini Destek üzerinden açar (bölüm 5).

## 5. Manuel iade kuyruğu

- Müşteri: Profil → Destek talebi (sipariş numarasıyla).
- Organizatör: panel → Siparişler → iade talebi → `order_refund_requests` (pending).
  Aynı sipariş için ikinci bekleyen talep **reddedilir**.
- Admin → **İade işlemleri**: talebi inceler, onaylar/reddeder; kart iadesi yapılamıyorsa
  banka EFT kuyruğu kullanılır.
- Çift iade koruması: iade edilecek biletler PSP çağrısından önce atomik olarak sahiplenilir;
  zaten iade/iptal edilmiş bilet tekrar iade edilemez.
- Otomatik toplu iade **yoktur**; her iade tek tek, insan onayıyla yapılır.

## 6. Muhasebe notu

Admin muhasebe ekranındaki PSP komisyonu **tahminidir** (iyzico %2,89 sabit oran;
`feeSource: estimated`, `providerVerified: false`). Gerçek kesinti iyzico mutabakatıyla
doğrulanana kadar “Tahmini net tahsilat” olarak okunmalıdır.
