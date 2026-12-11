# Sağlayıcı ön koşulları — iyzico Sandbox ve Paraşüt

> Durum: **HAZIRLIK.** Bu belgedeki hiçbir çağrı yapılmadı. iyzico Sandbox ödeme testi ve Paraşüt API testi **ayrı onay** gerektirir.
> Sırlar bu belgeye, sohbete ya da git'e yazılmaz; yalnız env değişkeni **adları** yer alır.
> Tarih: 2026-12-11 · Kapsam: FAZ 7.1 §15–16

## 1. iyzico Sandbox

### Koddan okunan env adları
`IYZICO_API_KEY`, `IYZICO_SECRET_KEY`, `IYZICO_BASE_URL` (varsayılan `https://api.iyzipay.com`, yani **canlı**), `PAYMENT_PROVIDER`, `PAID_CHECKOUT_ENABLED`, pilot için `PAID_PILOT_*` (RC'de).

### Mevcut durum
- `staging/launch-03` Preview: `IYZICO_BASE_URL` sandbox adresine ayarlı. **Sandbox API anahtarı ve gizli anahtarı yok.**
- Production: canlı anahtarlar tanımlı. **Değiştirilmeyecek.**
- Preview'da canlı ödeme/iade kod düzeyinde engelli (`VERCEL_ENV` koruması). Preview DB yazma koruması artık gerçek Neon hedefini doğruluyor (PR #33).

### Gerekenler (sahibin yapması gerekir)
1. iyzico **sandbox** hesabı: sandbox-merchant.iyzipay.com. Sahibin girişi gerekir; 2FA olabilir.
2. Sandbox API anahtarı ve gizli anahtar. Bunları **yalnız** Vercel'de `staging/launch-03` dal kapsamlı Preview env'ine girer. Production ve genel Preview'a girilmez.
3. Callback URL'si: staging Preview alan adı. Preview koruması açıksa iyzico callback'i bypass gerektirebilir; ayrı karar.
4. Test kartları: yalnız iyzico'nun yayımladığı sandbox test kartları. **Gerçek kart yok.**

### Onaydan sonra çalıştırılacak senaryolar (sandbox, staging DB)
Tek GA bilet ödemesi → capture kaydı → bilet. İptal edilen ödeme. 3DS başarısız. Aynı callback iki kez. Kısmi iade (yalnız sandbox). `retrieveCheckoutStatus` ile bilinmeyen durumun doğrulanması.

## 2. Paraşüt

### Koddan okunan env adları
`EINVOICE_ENABLED`, `EINVOICE_PROVIDER` (`parasut` | `gib` | `http` | `mock` | `none`), `EINVOICE_SANDBOX`, `EINVOICE_FAIL_SOFT`, `PARASUT_CLIENT_ID`, `PARASUT_CLIENT_SECRET`, `PARASUT_USERNAME`, `PARASUT_PASSWORD`, `PARASUT_COMPANY_ID`, `PARASUT_REDIRECT_URI`, `PARASUT_API_BASE_URL`, `PARASUT_OAUTH_BASE_URL`, `PARASUT_DEFAULT_PRODUCT_ID`, `PARASUT_PRODUCT_CODE`, `PARASUT_PAYMENT_ACCOUNT_ID`, `PARASUT_JOB_TIMEOUT_MS`, `PARASUT_JOB_POLL_MS`, `PARASUT_SKIP_RESEND_INVOICE`.

### Mevcut durum
- Production'da `PARASUT_*` tanımlı, ama **`EINVOICE_PROVIDER` tanımlı değil.**
- Kod davranışı (`lib/accounting/einvoice/provider.ts`): production'da sağlayıcı tanımsız veya geçersizse **mock kullanılmaz, fatura kesilmez** (`null`, hata logu). Mock yalnız açıkça `EINVOICE_PROVIDER=mock` yazılırsa çalışır. RC'de mock fatura ayrıca "gerçek değil" olarak etiketleniyor.
- Production'da 20 kesilmiş fatura (son: 2026-10-01) ve 10 iptal var. **Bunlara dokunulmayacak.**
- Staging'de `EINVOICE_ENABLED=false`.

### Karar gerektirenler (sahip + mali müşavir)
1. **Test şirketi:** Paraşüt'te ayrı bir test/demo şirketi (`PARASUT_COMPANY_ID` farklı) mı, yoksa canlı şirkette test mi? Öneri: **ayrı test şirketi.** Canlı şirkette kesilen e-Arşiv faturası GİB'e gider ve geri alınamaz.
2. `EINVOICE_PROVIDER=parasut` production'da ne zaman açılır? Ticari lansman kararına bağlı; şu an kapalı kalmalı.
3. **Tahsilat hesabı** (`PARASUT_PAYMENT_ACCOUNT_ID`): Paraşüt panelinde Kasa/Banka listesinde bu kimliğin iyzico tahsilat hesabına karşılık geldiği sahip tarafından doğrulanmalı. Adımlar: Paraşüt → Kasa ve Bankalar → hesabı aç → URL'deki kimliği env adıyla eşleştir (değeri sohbete yazmadan "eşleşiyor / eşleşmiyor" bildirilir).
4. Ürün/hizmet kartı (`PARASUT_DEFAULT_PRODUCT_ID` / `PARASUT_PRODUCT_CODE`): KDV oranı ve hizmet adı mali müşavirle teyit edilmeli.

### Gerekenler (sahibin yapması gerekir)
- Paraşüt hesap sahibi girişi (2FA olabilir) ve API uygulaması (client id/secret) **test şirketi** için.
- Test şirketi env'leri yalnız `staging/launch-03` Preview kapsamına girilir.

## 3. Lansmanda tek sağlayıcı (§16)

- Ücretli checkout yalnız **iyzico** ile. Tosla, PayTR, Stripe ve mock production ücretli checkout'ta çalışmamalı. RC (`fix/checkout-guards-pilot`) bunu backend'de zorlar.
- Tarihsel Tosla kayıtları korunur, silinmez.
- Kullanılmayan sağlayıcı callback'leri 4xx döner, kontrolsüz 500 vermez. Production yoklamasında paytr/stripe callback'i 500 veriyordu; RC'de düzeltiliyor.
- Mock callback production'da 403 (doğrulandı). İnternete açık dev/Preview ortamında da gizli anahtar olmadan çalışmamalı.

## 4. Onay paketi (birlikte sunulur)

| # | İşlem | Hedef | Geri alınabilir mi |
|---|---|---|---|
| A1 | iyzico sandbox anahtarlarını girme | Vercel `staging/launch-03` Preview env | Evet (env silinir) |
| A2 | iyzico Sandbox ödeme testleri | Sandbox + staging DB | Sandbox işlemleri gerçek para değildir |
| P1 | Paraşüt test şirketi env'lerini girme | Vercel `staging/launch-03` Preview env | Evet |
| P2 | Paraşüt API testi (test şirketi) | Paraşüt test şirketi | Test şirketinde kesilen belge; canlı GİB'e gitmemesi test şirketi ayarına bağlı, önce doğrulanmalı |
