# FAZ 7 — Finansal bütünlük ve ticari kabul hazırlığı (2026-12-11)

## Kapsam ve sınırlar

- Production'a yazma yapılmadı: veri, migration, env değeri ve sağlayıcı anahtarı değişmedi.
- Hiçbir ödeme sağlayıcısına (iyzico, Tosla, Paraşüt) istek gönderilmedi.
- `PAID_CHECKOUT_ENABLED` ve `WALLET_ENABLED` kapalı.
- Production'da yalnız şu salt okunur işlemler yapıldı:
  - Neon `SELECT` sorguları;
  - Vercel env **adları**;
  - oturumsuz ve gövdesiz HTTP yoklamaları.
- Kaynak türleri: **Kod** = kod okuma, **Yerel PG** = izole PostgreSQL 18.7 + sahte sağlayıcı, **Production (salt okunur)**.
- Bu belgedeki hiçbir sonuç gerçek sağlayıcı testi değildir. **Sandbox testi: 0. Gerçek sağlayıcı testi: 0.**

## 1. Güncel production

| | |
|---|---|
| main | `9d712b8` (#30 merge). Öncekiler: `07aea5a` (#29), `bdb144b` (FAZ 1–6, #27) |
| Dağıtım | Vercel production READY; duman testi 200 |
| Ödeme bilgi bankası tabanı | `40a2747`. Risk tablosundaki satır numaraları eski; aşağıdaki kanıtlar `9d712b8`'e göre |

## 2. G02 / G03 / G03.1 gerçek durumu

| İş | Dal / commit | main'de mi? | Durum |
|---|---|---|---|
| **G03.1** — iyzico V1 iadesi `itemTransactions`'tan kalem seçimi, sağlayıcı iade geçmişi kontrolü (kilit altında), kart iadesi bayrağı | `454a798`, `f2cd70f` | **Evet** | Production'da |
| **G02 + G03** — `payment_captures` tahsilat defteri, `payment_refunds` iade defteri, kuruş hesabı, üç değerli iyzico iade sonucu, iptalden önce PSP mutabakatı, finansal inceleme kuyruğu | `origin/release/g02-main-sync` (`c124e8a`, main'e göre 17 commit önde, 142 geride). Eşi: `origin/claude/gorev-02-finansal-butunluk` (`1b17bde`) | **Hayır** | Birleştirilmedi |
| Migration `20261208000000_payment_captures_and_refunds` | sha256 `af9f5851…aa90a2c` | Production'da **yok** | Production kopyası `g02-prova-20261210` (2026-12-10) üzerinde aynı checksum ile **uygulanmış**. Yalnız `CREATE`/`ALTER ADD`; yıkıcı ifade yok |

**G02 + güncel main birleşimi** (yalnız yerel scratch worktree, push edilmedi):
- İki küçük çakışma: `package.json` test listesi ve `app/admin/iade-islemleri/page.tsx` başlığı.
- tsc yeşil; birim testleri 848 geçti, 0 başarısız.
- İzole PG 18.7, main şeması + G02 migration: `migrate diff` → G02 `schema.prisma` ile **fark yok**.
- Entegrasyon 124/124 (UTC).
  - İlk koşuda 1 test başarısız oldu: `markStaleRefunds` (DB saat dilimi Europe/Istanbul).
  - Neden: testteki ham SQL saat dilimine duyarlı. Production Neon UTC'de çalışıyor; kod hatası değil, test ortamı farkı.
- Birleştirme notları:
  - G02'de satış kilidi (#29/#30) yok; birleşimde main'inki kalmalı.
  - G02'deki `app/api/admin/bank-refunds/route.ts` main'deki IBAN maskelemesini içermiyor; main sürümü korunmalı.
  - main'deki `order-refund.test.ts` G02'ye uyarlanmalı.

**PR #16** (`cursor/odeme-econnreset-6551`, açık, main'in 311 commit gerisinde) **bütünüyle merge edilmemeli.**
- `withDbRetry` sipariş oluşturma transaction'ını ve oturum güncellemesini yeniden deniyor. iyzico init'ini de 2 kez yeniden deniyor. Commit veya init sonucu belirsizken bu, çift sipariş veya çift ödeme oturumu üretebilir. `docs/DECISIONS.md`'deki "DB yazmaları yeniden denenmez" kuralını ihlal ediyor.
- Alınabilecek iki parça:
  - ham hata metnini maskeleyen `lib/http/public-error.ts`;
  - oturumsuz bekleyen siparişin aynı ID ile yeniden kullanılması (yeniden deneme olmadan).

## 3. R1–R14 karşılaştırma matrisi

| # | Risk | Durum | Kanıt | Kaynak |
|---|---|---|---|---|
| R1 | Eşzamanlı callback → çift bilet | **Production'da düzeltildi** | `orders.ts` `FOR UPDATE` + `byPayment`. G02 ayrıca `UNIQUE(provider, provider_payment_id)` ekliyor. `orders.payment_id` hâlâ unique değil | Kod + Yerel PG (6 eşzamanlı callback → 1 set) |
| R2 | Webhook / PSP mutabakatı yok | **Mevcut branch'te düzeltildi (G02)**; main'de açık | main: süresi dolan sipariş PSP'ye sorulmadan iptal ediliyor; `accounting/reconcilePayment` her zaman "reconciled". G02: `retrieveCheckoutStatus` + `payments/reconciliation.ts` (ödenmiş sipariş iptal edilmiyor, PSP'ye ulaşılamazsa 48 saat bekleniyor). İki dalda da iyzico webhook kodu yok | Kod + Yerel PG (sahte PSP). **Sağlayıcı testi gerekiyor** |
| R3 | Ödendi ama bilet yok (kapasite, koltuk, tutar, geç ödeme) | **Mevcut branch'te düzeltildi (G02)**; main'de açık | main: tahsilat kaydı yok, sipariş `pending`→iptal; geç ödeme başka siparişin ID'sine bağlanıyor. G02: tahsilat biletten önce kalıcı kaydediliyor → `refund_required` / `manual_review` kuyruğu | Kod + Yerel PG |
| R4 | Çift iade yarışı | **Production'da düzeltildi** (para yolu) / **Kısmen** (`cancelOnly`) | main: sipariş kilidi + `VALID→REFUNDED` sahiplenme PSP çağrısından önce; sağlayıcı iade geçmişi kontrolü. `cancelOnly` yolu kilitsiz, status filtresi yok. Banka iade talebi güncellemesi atomik değil | Kod + birim testi |
| R5 | Ardışık kısmi iade fazla ödeme | **Kısmen** (main) / **Mevcut branch'te düzeltildi (G02)** | main ikinci kart iadesini reddederek tavanı koruyor; hesap Float. G02: kuruş hesabı + sipariş/tahsilat/kırılım tavanı. **Kupon/BOGO/farklı fiyatlı biletlerde dağıtım iki dalda da açık:** fiyata göre değil, bilet sayısına göre | Kod + Yerel PG |
| R6 | Çok kalemli iyzico sepeti | **Production'da düzeltildi** (güvenli ret) / **Sağlayıcı testi gerekiyor** | main: çok kalemde kart iadesi gönderilmiyor, banka yoluna düşüyor. G02'de `MULTI_ITEM` bayrağı açılırsa kırılımlar siparişe göre süzülmüyor (başka organizatörün kalemi) | Kod |
| R7 | Organizatörün parasız iptali | **Açık** | `cancelOnly` admin onayı istemiyor; hakediş ve muhasebe düzeltilmiyor. Kısmi iadede hakediş ayarı yok; ödenmiş hakediş geri alınmıyor | Kod |
| R8 | Tosla imza doğrulaması | **Production'da düzeltildi** (imza) / **Kullanılmayan sağlayıcıya ait** | Zorunlu alanlar + `timingSafeEqual`. Açık kalan: callback sağlayıcısı `order.paymentProvider` ile eşleştirilmiyor (`fulfillPaidOrder` alanı callback'ten gelenle ezerek yazıyor). Production'da TOSLA_* env tanımlı | Kod + Production env adları |
| R9 | Mock callback yetkisi | **Production'da düzeltildi** | Production'da `/api/payments/callback/mock` ve `/mock/complete` → 403. Secret yokken yalnız yerelde açık | Production yoklaması + Kod |
| R10 | Kupon `maxUses` yarışı | **Açık** | Kontrol okumada; artırma ödeme sonrası `after()` içinde, koşulsuz ve hatası yutuluyor | Kod |
| R11 | Misafir → kayıtlı hesap | **Açık (kısmen)** | Sipariş, e-postası girilen kayıtlı hesaba bağlanıyor. Misafir o hesabın verisini **göremiyor**, ama o hesabın **fatura profilinin üzerine yazıyor** (KVKK ve fatura doğruluğu) | Kod |
| R12 | Init sonrası oturumsuz bekleyen sipariş | **Açık** (main + G02) | PR #16 düzeltiyor ama güvensiz yeniden deneme getiriyor (§2). G02 mutabakatı oturumsuz siparişi 15–30 dk içinde iptal ediyor | Kod |
| R13 | `assertProductionPaymentConfig` ölü kod | **Açık (düşük)** | Hâlâ çağrılmıyor. `isConfigured` kontrolü sipariş oluşturulduktan sonra; ödeme başlamıyor, bekleyen sipariş cron ile temizleniyor | Kod |
| R14 | `Transaction.amount` = subtotal | **Kısmen** | Tahsilat, fatura, mutabakat ve hakediş `Order.total` kullanıyor; `Transaction.amount` yalnız admin listesinde. %2,89 kesinti `estimated` / `providerVerified:false` | Kod |

**Ek bulgular (matris dışı):**

| Konu | Durum | Kanıt |
|---|---|---|
| Koltuksuz biletlerde stok `pending`'de ayrılmıyor | **Açık** (iki dal) | Son bilete iki ödeme alınabilir. main'de ikinci para kayıtsız; G02'de `refund_required`. Fazla satış (oversell) yok: atomik `sold` artışı var |
| Checkout'ta organizatör kontrolü | **Açık** | Satışa hazırlık yalnız etkinlik onayında. Askıya alınan organizatörün yayındaki etkinliğinde ücretli checkout başlayabilir (bugün yalnız satış kilidi engelliyor) |
| İptal edilmiş etkinliğe geç başarılı callback | **Açık** | `fulfillPaidOrder` / G02 `captures.ts` etkinlik durumuna bakmıyor → `VALID` bilet üretilir. Kapı doğrulaması etkinlik iptalini kontrol etmiyor. Para kaybolmuyor |
| Muhasebe `after()` hatası | **Açık** | Yalnız log. Eksik kayıt tespiti veya yeniden işleme yok. `invoices.order_id` unique değil; fatura numarası `findFirst` ile üretiliyor (yarış) |
| Kart iadesi kapalıyken EFT | **Açık** | Banka yoluna sağlayıcı iade geçmişi kontrol edilmeden geçiliyor; panelden yapılmış kart iadesi + EFT = çift ödeme |
| Banka talebi ≠ tamamlanmış EFT | **Kısmen** | Talep açılınca bilet, sipariş ve muhasebe "iade edildi" sayılıyor; durum makinesi yok |
| Gün bazlı combo okutma ve iade yarışı | **Kısmen** | Combo yolunda `VALID` filtresi yok |
| Checkout API ham hata metni | **Açık** | `checkout/route.ts` `err.message`'ı 400 gövdesine koyuyor (PR #16'da maskeleme var) |
| PayTR/Stripe callback | **Kullanılmayan sağlayıcıya ait** | Production'da POST → 500 (taslak `verifyCallback` hata atıyor). Para hareketi yok |
| Kapı kodu | **Kısmen** | 72 saat geçerli, organizatör başına 10 aktif kod, oturum ≤24 saat. Kod sınırsız cihazda kullanılabiliyor; süresi dolmamış kod tek tek iptal edilemiyor; silinse de oturumlar sürüyor |

## 4. Gerçekten açık finansal riskler (öncelik sırası)

Ticari satış açılmadan kapanması gerekenler:
1. **Tahsilat kaydı ve mutabakat (R2, R3):** main'de callback kaybolursa veya fulfil başarısız olursa para alınır ama kayıt oluşmaz. Çözüm hazır (G02), ama birleştirilmedi, production migration'ı yapılmadı ve sağlayıcı testinden geçmedi.
2. **İptal edilmiş etkinliğe geç ödeme** geçerli bilet üretiyor.
3. **Checkout'ta organizatör onay ve askı kontrolü yok.**
4. **R11:** Misafir checkout, kayıtlı hesabın fatura profilinin üzerine yazıyor.
5. **R7:** Parasız iptal ve kısmi iadede hakediş düzeltmesi yok.
6. **Kart iadesi kapalıyken EFT'ye geçiş:** sağlayıcı geçmişi kontrolü yok.
7. **R10:** Kupon limiti yarışı.
8. **Muhasebe:** eksik kayıt tespiti yok; fatura tekilliği DB'de garanti değil.
9. Kupon/BOGO iade dağıtımı fiyat ağırlıklı değil.

Düşük öncelik:
- R12 / ham hata metni;
- R13;
- sağlayıcı eşleşmesi (R8c);
- kapı kodu iptali;
- PayTR/Stripe 500.

## 5. İzole test sonuçları (ayrı ayrı)

| Tür | Sonuç |
|---|---|
| Birim (main `9d712b8`) | 850 geçti / 92 atlandı (#30 dalında, CI yeşil) |
| Birim (G02 + main, yerel birleşim) | 848 geçti / 0 başarısız |
| Gerçek PostgreSQL entegrasyon (main) | 92/92, PG 18.7. Satış kilidi 7/7 dahil |
| Gerçek PostgreSQL entegrasyon (G02 + main) | 124/124 (UTC). Finansal senaryolar: eşzamanlı ve tekrar callback, son bilete eşzamanlı ödeme, koltuk satılmış, yanlış tutar, geç ödeme, tahsilat sonrası DB kesintisi, 5 eşzamanlı iade, iade zaman aşımı → unknown, 2+2 kısmi iade, çok kırılım → manual_review, geçmiş doğrulanamazsa banka yolu yok |
| Mock ödeme | Entegrasyon testleri sahte sağlayıcı kullanıyor; iyzico SDK davranışı test edilmedi |
| Sağlayıcı Sandbox | **0** — anahtar yok |
| Gerçek production sağlayıcı | **0** — yapılmadı |

Bu turda yeniden çalıştırılmayan kabul senaryoları:
- BOGO ödeme;
- combo/masa bileti ödemesi;
- muhasebe başarısızlığı;
- mükerrer fatura önleme;
- iade ve QR okutma yarışı;
- iptal edilmiş etkinliğe geç ödeme.

Bunlar kod incelemesiyle değerlendirildi (§3). Son ikisinde açık bulundu.

## 6. Ücretli satış kilidi kapsamı

Production'da (`9d712b8`), `PAID_CHECKOUT_ENABLED` tanımsız:
- **Kilitli yollar:**
  - tek etkinlik checkout;
  - çok etkinlikli sepet;
  - bekleyen siparişin yeniden kullanımı;
  - `startPaymentCheckout` (bütün sağlayıcılar);
  - iyzico ödeme sayfası `/odeme/guvenli`;
  - Tosla kart sayfası `/odeme/kart`.
- **Diğer giriş noktaları:**
  - `/odeme/[slug]` yalnız `/etkinlik/[slug]/bilet`'e yönlendiriyor; ayrı bir eski checkout API'si yok.
  - Mobil uygulama aynı web sunucusunu kullanıyor.
- **Kilit dışı:**
  - callback doğrulaması (bilinçli);
  - ücretsiz etkinlik, harici yönlendirme, mevcut biletler, QR ve transfer.

**Önceden açılmış sağlayıcı oturumları:**
- Kilit, iyzico'da önceden oluşturulmuş bir ödeme formunu iptal **etmez**.
- Kullanıcı iyzico'nun kendi barındırdığı sayfa URL'sini elinde tutuyorsa ödemeyi orada tamamlayabilir. Ödeme sonucu callback ile gelir ve işlenir.
- Riski sınırlayanlar: production'da bekleyen sipariş 0 (2026-12-11), kilit 2026-12-10'dan beri aktif, iyzico form token'ının süresi sınırlı. Bu süre sağlayıcı testiyle doğrulanmalı.

## 7. Operasyon rehberi

`docs/OPERATIONS-LAUNCH.md` §2 güncellendi:
- Bağlantı kesilince varsayılan karar: girişler durdurulur.
- Çevrimdışı tarama hiçbir koşulda başarılı giriş sayılmaz.
- Manuel istisna tek yetkili kontrol noktasında ve merkezi kayıtla yapılır.
- Birden fazla kapıda bağımsız CSV kontrolünün çift giriş riski açıkça yazıldı.
- Manuel kayıtlar raporlarda ayrıca belirtilir.
- Kapı kodu ve CSV gerçekleri kodla düzeltildi: "10 kişi" ifadesi yanlıştı; 10 bir aktif kod sınırı. Bilet kodu tek başına giriş sağlıyor.

Fiziksel iOS/Android kamera testi açık kabul maddesi olarak duruyor.

## 8. Migration ve PR durumları

| | Durum |
|---|---|
| G02/G03 migration | Production'da yok. Prova kopyasında aynı checksum ile uygulanmış. Production uygulaması **ayrı onay** ister |
| G02 birleştirme PR'ı | Açılmadı. Hazırlanması gerekenler: main ile birleşim (iki küçük çakışma), IBAN maskeleme ve satış kilidinin korunması, `order-refund.test.ts` uyarlaması |
| PR #16 | Açık; olduğu gibi merge edilmemeli (§2) |
| PR #26 (DB bootstrap) | Finansal migration'dan ayrı; CI yeşil, merge edilmedi |
| PR #28 (belgeler) | Açık, merge edilmedi |

**PITR:**
- Neon history retention 7 gün (604800 sn).
- Production branch'i `protected` değil.
- Geri yükleme kanıtı: 2026-12-10 tarihli prova branch'i. Ayrı bir geri yükleme tatbikatı bu turda yapılmadı.

## 9. iyzico Sandbox önkoşulları

| Önkoşul | Durum |
|---|---|
| Ayrı Sandbox hesap erişimi | **Yok / doğrulanmadı** (hesap sahibinin açması gerekir) |
| Sandbox API anahtarı ve secret | **Yok.** Vercel Preview'da `IYZICO_API_KEY`/`SECRET_KEY` tanımlı değil |
| Sandbox base URL | **Var:** `staging/launch-03` için `IYZICO_BASE_URL=https://sandbox-api.iyzipay.com` |
| İzole Preview ortamı | **Kısmen:** `staging/launch-03` dalına özel `DATABASE_URL` (Neon `staging-launch-03`) var. Genel Preview production DB'sini paylaşıyor. Koddaki koruma: production dışında yalnız sandbox host ve `sandbox-` önekli anahtar |
| Sandbox checkout erişimi | Anahtar olmadığı için **yok** |
| G02 kodu staging'de | **Yok:** Sandbox testleri G02 birleşimi üzerinde yapılmalı |

## 10. Paraşüt test önkoşulları

| Önkoşul | Durum |
|---|---|
| Hesap / API bağlantısı | Production'da `PARASUT_*` kimlik **adları** tanımlı. Bağlantı test edilmedi (gerçek çağrı yapılmadı) |
| Production fatura kanalı | `EINVOICE_PROVIDER` production'da **tanımlı değil** → kod varsayılanı `mock`. Paraşüt production'da aktif değil |
| Test şirketi / test ortamı | **Yok / doğrulanmadı.** Preview'da `PARASUT_*` yok, `EINVOICE_SANDBOX` var. Paraşüt'ün ayrı bir test şirketi hesabı hesap sahibinden alınmalı |
| e-Fatura / e-Arşiv altyapısı | Kodda var (`lib/accounting/einvoice`); production dışında canlı fatura `isLiveInvoicingAllowed` ile kapalı |
| Tahsilat hesabı | `PARASUT_PAYMENT_ACCOUNT_ID` production'da tanımlı. Doğruluğu Paraşüt panelinden teyit edilmeli |
| Mevcut kayıtlar | Production `invoices`: 20 `issued`, 10 `cancelled`; sonuncusu 2026-10-01. Hangi kanaldan kesildikleri bu turda doğrulanmadı |

## 11. Production aktivasyonu için güvenli sıra

Her adım ayrı onay gerektirir.
1. **G02 birleşim PR'ı:** main + G02, IBAN maskeleme ve satış kilidi korunur. CI ve izole PG testleri.
2. Açık risklerin kod düzeltmeleri (§4 1–8), küçük ve ayrı PR'lar halinde.
3. iyzico Sandbox anahtarları yalnız `staging/launch-03` Preview'ına eklenir; sandbox kabul senaryoları çalıştırılır (§5 ve brief §16).
4. Paraşüt test şirketiyle e-Arşiv/e-Fatura denemesi (staging).
5. Production DB anlık görüntüsü / PITR noktası kaydı → G02 migration production'a (onaylı) → kod dağıtımı. Satış kilidi kapalı kalır.
6. Production'da satış kilidi kapalıyken salt okunur doğrulama: tahsilat defteri, inceleme kuyruğu, cron'lar.
7. Fiziksel cihaz ve kapı testleri.
8. Kontrollü açılış: tek organizatör, tek etkinlik, düşük kapasite → `PAID_CHECKOUT_ENABLED=true` (onaylı) → ilk gerçek ödeme ve iade gözlemi → genişletme.

## 12. 15 Aralık 2026 ticari lansman kararı

**Karar: NO-GO.** 15 Aralık'ta ücretli satış açılması kanıtlarla desteklenmiyor.

Gerekçe:
- Tahsilat bütünlüğü (R2/R3) için çözüm production'da değil. Birleştirme, production migration ve sağlayıcı testi bekliyor.
- iyzico Sandbox anahtarı yok; sandbox testi 0. Paraşüt test ortamı yok ve production'da Paraşüt aktif değil.
- Açık bulgular var: iptal edilmiş etkinliğe geç ödeme, organizatör kontrolü, R11 fatura profili, R7 hakediş, EFT çift ödeme riski.
- Fiziksel cihaz ve kapı testleri yapılmadı.

15 Aralık'ta mümkün olan:
- Ücretsiz etkinlikler ve harici yönlendirmeli keşif (bugünkü durum).
- Ücretli satış, §11 1–7 tamamlanıp her adım onaylandıktan sonra açılabilir.
