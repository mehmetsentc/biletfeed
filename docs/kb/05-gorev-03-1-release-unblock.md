# GÖREV 03.1 — Finansal release engelleri, hotfix ve kurulum rehberi (2026-12-08)

> Bu belge bir *durum + yapılacaklar* kaydıdır. "BLOCKED" yazan hiçbir adım tamamlanmış sayılmaz.

## 1. Branch ve commit ilişkisi (doğrulandı 2026-12-08)

| Branch | Taban | Commit'ler | Migration |
|---|---|---|---|
| `main` (production) | — | `83f6044` = `dpl_DsJFRuDgxmx2PvQ8Hnap7Z4NiPsE` (READY, target production) | 38 (son: `20260916150000_invitation_only_ticket_type`) |
| `fix/iyzico-v1-refund-item-transactions` | `83f6044` | `454a798` | **yok** |
| `claude/gorev-02-finansal-butunluk` | `83f6044` | 13 commit, son `f20fa9a` | `20261208000000_payment_captures_and_refunds` |
| `claude/dazzling-gates-ob9pb1` (GÖREV 03) | `f20fa9a` (GÖREV 02'yi **içerir**) | `7735b9c` → `23dc0e6` → `d4a4803` → `b7ba152` → 03.1 doküman commit'leri | + `20261209000000_provider_reconciliation` |

- GÖREV 03 branch'i GÖREV 02'nin üstündedir: **GÖREV 03 branch'ini merge etmek GÖREV 02'yi de getirir.** GÖREV 02 release'i yalnızca `claude/gorev-02-finansal-butunluk` (f20fa9a) ile yapılmalı; GÖREV 03 ayrı, sonraki release'tir.
- Hotfix ve GÖREV 02 aynı iki dosyayı değiştirir (`lib/payments/providers/iyzico.ts`, `lib/services/order-refund.ts`). Hotfix main'e girerse GÖREV 02 merge'ünde çakışma çıkar; çözüm: **GÖREV 02 sürümü esas alınır** (kalem bazlı defter ve tahsilat tavanı hotfix korumalarını kapsar), hotfix testleri GÖREV 02 davranışına göre güncellenir.

## 2. P1 hotfix — iyzico Refund V1 (`fix/iyzico-v1-refund-item-transactions`, `454a798`)

**Hata:** production `checkoutForm.retrieve` sonucunda `paymentItems` okuyor; resmi alan `itemTransactions[]` (docs.iyzico.com → Ödeme Sorgulama). `paymentTransactionId` hiç bulunamıyor, V1 iade `paymentId` ile gidiyor; V1 iade resmi dokümana göre `paymentTransactionId` ister → iadeler başarısız olabiliyor.

**Gizli ikinci risk (hotfix'in açığa çıkaracağı):** `amountShare = total × (iade edilen / kalan aktif bilet)`. Kısmi iadeden sonra payda küçülür; 2 biletlik 100 TL siparişte 1. iade 50, 2. iade **100** TL hesaplanır (toplam 150). Bugün iyzico çağrısı başarısız olduğu için para çıkmıyordu; düzeltmeden sonra çıkabilirdi.

**Değişiklik (migration yok, yeni tablo yok, V2/otomatik/çok kalemli iade yok):**

| Durum | Davranış |
|---|---|
| Tek kalem, `paymentStatus=SUCCESS`, aynı `paymentId`, `TRY`, kalem `paidPrice` = ödeme `paidPrice`, tutar ≤ kalem | V1 iade `paymentTransactionId` ile, fiyat kuruştan metne |
| Birden fazla kalem | İstek gönderilmez; kesin ret → mevcut banka iadesi akışı kullanılabilir |
| `itemTransactions` yok / `paymentTransactionId` yok veya sayısal değil | İstek gönderilmez; banka iadesine otomatik düşülmez |
| Ödeme kimliği, para birimi veya tutar tutarsızlığı | İstek gönderilmez; banka iadesine otomatik düşülmez (manuel inceleme) |
| Tutar > kalem tutarı | İstek gönderilmez |
| Siparişte önceki iade/iptal (silinmiş/REFUNDED/CANCELLED bilet) veya banka iade talebi | Para iadesi hiç denenmez; manuel inceleme |
| Ağ hatası/zaman aşımı, çözümlenemeyen yanıt, `success` ama kalem/tutar farklı | **Belirsiz:** biletler REFUNDED-sahiplenmede kalır (tekrar gönderilemez), banka iadesine düşülmez, `accounting_audit_logs` `refund.uncertain` |
| Açık `failure` | Kesin başarısız; sahiplenme bırakılır (mevcut davranış) |

- `paymentId` ile V1 iade yedeği kaldırıldı.
- Yetki (`orders.refund`, organizatör talep onayı) ve audit değişmedi.
- **Belirsiz iade runbook'u:** iyzico Merchant Panel → İşlemler → ilgili ödeme → iade görünüyor mu? Görünüyorsa sipariş GÖREV 02 sonrası kanıtla kapatılır. Görünmüyorsa biletlerin VALID'e dönmesi şu an veritabanı müdahalesi gerektirir; onay olmadan yapılmaz.
- **Kalan sınırlama:** idempotency anahtarı yok (iyzico belgelemiyor). Çift gönderim koruması bilet sahiplenmesi ile sağlanıyor.

**Testler:**
- `iyzico-refund-v1.test.ts` (21) ve `order-refund.test.ts` (10).
- Tüm unit testleri: 288/288.
- `tsc` main şemasıyla hatasız, `next build` hatasız.

**Production'a alma:** merge ile `main` (ayrı onay). Main'de yeni migration olmadığından `migrate deploy` bir şey uygulamaz. Bunu build log'unda "No pending migrations" satırıyla doğrulayın.

## 3. GÖREV 02 migration'ı — kesinleşmiş içerik

| Migration | sha256 (= Prisma `_prisma_migrations.checksum`) | Satır | Son değiştiren commit |
|---|---|---|---|
| `20261208000000_payment_captures_and_refunds` | `af9f58518d6e14a895366755e4be57c199e122651982f7ee2ad324718aa90a2c` | 133 | `f20fa9a` |
| `20261209000000_provider_reconciliation` (GÖREV 03, ayrı onay) | `e166ea0cdd3724da68a91584418aa550d32eb5ce7a3d6a41c9bc47ed7822c59f` | 184 | `7735b9c` |

**20261208000000 nesneleri:**
- Enum: `PaymentCaptureStatus` (captured, fulfilled, refund_required, manual_review, refunded, resolved), `PaymentRefundStatus` (pending, processing, succeeded, failed, unknown, manual_review).
- Tablo: `payment_captures`, `payment_refunds`, `payment_refund_items`.
- Index:
  - `payment_captures`: `order_id`, `status`, UNIQUE(`provider`, `provider_payment_id`);
  - `payment_refunds`: `order_id`, `status`, `capture_id`;
  - `payment_refund_items`: `payment_transaction_id`, UNIQUE(`refund_id`, `payment_transaction_id`).
- FK ve silme davranışı (yerel PostgreSQL'de `pg_constraint` ile doğrulandı):

| FK | ON DELETE |
|---|---|
| `payment_captures.order_id → orders` | RESTRICT |
| `payment_refunds.order_id → orders` | RESTRICT |
| `payment_refund_items.refund_id → payment_refunds` | RESTRICT |
| `payment_refunds.capture_id → payment_captures` | SET NULL (kod tahsilat silmez; iade kaydı korunur) |

- Cascade ile finansal kayıt kaybı yolu yok:
  - Siparişler soft-delete (`deleted_at`).
  - `Order.user` ilişkisi varsayılan RESTRICT; kullanıcı silinince sipariş silinmez.
  - **Bulgu (mevcut):** `app/api/admin/purge-all` → `purgeScrapedEvents` scraped etkinliklerin siparişlerini, transaction ve fatura satırlarıyla birlikte **hard-delete** ediyor. GÖREV 02 sonrası tahsilat kaydı olan bir siparişte RESTRICT bu silmeyi tümüyle geri alır (finansal kayıt korunur, purge hata verir). Scraped etkinliklerde gerçek ödeme beklenmez; yine de ayrı inceleme önerilir.
- `amount_minor INTEGER` (en fazla 2.147.483.647 kuruş ≈ 21,47 milyon TL/kayıt):
  - `toMinor` güvenli tam sayı dışını reddediyor.
  - int32 üstünü Prisma yazma anında hata ile reddeder; sessiz kırpma yok.
  - Float → kuruş dönüşümü ondalık metinden yapılır: `toFixed(6)` + 3. hane yuvarlama, `0.29` → 29.
  - Toplama yalnızca tam sayıda.
- `lock_timeout 5s` + `statement_timeout 60s`, tek `BEGIN…COMMIT`.

**Yerel doğrulama (2026-12-08):** production şeması (`origin/main` `schema.prisma`) ile boş, izole PostgreSQL 16 kullanıldı.
1. Başka oturum `orders` üzerinde ACCESS EXCLUSIVE kilit tutarken migration → 5071 ms'de `lock timeout`. Ardından yeni tablo 0 (yalnızca mevcut `payment_reconciliations`), yeni enum 0 → **kısmi şema yok**.
2. Kilit kalkınca uygulandı. `prisma migrate diff` (DB ↔ f20fa9a şeması) → **fark yok**.
3. İkinci uygulama → "type already exists" ile atomik ret.
4. Üstüne 20261209000000 → uygulandı. HEAD şemasıyla **fark yok**. FK: `provider_recon_checkpoints.run_id` RESTRICT; mevcut tablolara FK yok.

Bu doğrulamalar **production DB'de yapılmadı**. Production migration geçmişi ve drift, Bölüm 4'teki C maddeleriyle doğrulanmalı.

### Production'da migration'ı otomatik çalıştırabilecek yollar

`npm run build` = `tsx scripts/migrate-deploy.ts && prisma generate && next build`. `migrate deploy` yalnızca `VERCEL_ENV=production` iken çalışır. Bu ortamda build tetikleyen her yol bekleyen migration'ı uygular:

1. `main`'e merge veya push (Git entegrasyonu).
2. Vercel'de bir **Preview deployment'ını "Promote to Production"** yapmak. Vercel dokümanına göre preview promosyonunda production ortamıyla **yeniden build** alınır, dolayısıyla migration çalışır. **GÖREV 02/03 Preview'larını promote etmeyin.**
3. Vercel'de production deployment'ını "Redeploy" etmek / `vercel deploy --prod`.

Güvenli olan: **Instant Rollback** (83f6044'e dönüş). Build almaz, migration çalıştırmaz.

## 4. Neon doğrulaması — sizin yapabilecekleriniz

Neon MCP bu oturumda yetkisiz (claude.ai → Settings → Connectors → Neon → Connect). MCP tek yol değil; aşağıdakilerden biri yeterli.

**A. Console ekran görüntüsü** (en düşük yetki, önerilen) — https://console.neon.tech

| Doğrulanacak | Ekran |
|---|---|
| Gerçek production projesi | Projects listesi → proje adı + Region (Vercel `DATABASE_URL` host'undaki `ep-…` uç noktası Branches → Compute'ta görünür; host'u sohbete yazmayın, yalnızca eşleştiğini söyleyin) |
| Production branch | Project → Branches → "default/primary" etiketli branch adı |
| PostgreSQL sürümü | Project → Settings → General (Postgres version) |
| History window / PITR süresi | Project → Settings → **Instant restore** (veya "History retention") — gün/saat değeri |
| Geri yüklenebilir aralık | Branches → production branch → **Restore** sekmesi → zaman seçicinin en erken tarihi (Restore'a BASMAYIN) |
| Backup & Restore durumu | Aynı Restore sekmesi + Settings → Backups (varsa) |
| Plan / faturalandırma (maliyet için) | Organization → Billing → Plan adı |

**B. Salt okunur API/CLI** (isteğe bağlı): Neon API anahtarları kapsam bazlıdır, salt okunur türü yoktur. Kullanılacaksa yalnızca proje kapsamlı bir anahtar ve yalnızca GET çağrıları:
- `GET /api/v2/projects/{id}` (pg_version, history_retention_seconds);
- `GET /api/v2/projects/{id}/branches`.

Anahtar sohbete yazılmaz.

**C. Sınırlı PostgreSQL denetim yetkisi** (migration geçmişi, şema, bağlantı ayarları):
- Neon'da SELECT yetkili ayrı bir rol açın (Roles → New role; ardından SQL Editor'da `GRANT USAGE ON SCHEMA public` + `GRANT SELECT ON ALL TABLES IN SCHEMA public`).
- `scripts/audit/prod-finance-readonly.sql` dosyasını SQL Editor'da veya `psql` ile çalıştırın. Dosya READ ONLY transaction açar ve ROLLBACK ile biter. İlk bölüm `_prisma_migrations` sayısını (beklenen 38), bitmemiş ve geri alınmış kayıtları, GÖREV 02/03 tablolarının yokluğunu gösterir.
- Drift için **schema-only branch** (Bölüm 5) üzerinde `prisma migrate diff --from-url <branch> --to-migrations prisma/migrations` çalıştırılır. Bu, prod şemasını veri kopyalamadan karşılaştırır.

**D. Yönetici onayı gerektirenler:**
- History window'u uzatmak (plan sınırına bağlı, ücret etkisi olabilir).
- Yeni branch/proje açmak.
- Restore denemesi (yalnızca izole bir branch'e, maliyet onayıyla; production'a asla).
- Rol oluşturmak.

Kaynak: https://neon.com/docs/postgres/backup-restore/history-window, https://neon.com/docs/postgres/backup-restore/branch-restore. Yerel simülasyon production geri yükleme kanıtı **değildir**.

## 5. İzole Preview veritabanı

Mevcut durum: Preview, production DB'ye bağlı ve uygulama düzeyinde salt okunur (`isDatabaseWriteBlocked`; `PREVIEW_DB_ISOLATED=true` olmadıkça). Bu geçici bir korumadır.

**Önerilen:** Neon **schema-only branch**. Production şemasını kopyalar, veri (kişisel veri dahil) kopyalamaz.
- Neon Console → Branches → Create branch → kaynak production branch → "Schema only".
- Doküman: https://neon.com/docs/guides/branching-schema-only

Normal (veri kopyalayan) child branch **kullanılmaz**.

**Maliyet:** Neon'da ek branch ve compute süresi plana göre ücretlendirilebilir (Billing ekranı / https://neon.com/pricing). **Oluşturmadan önce onayınız gerekir.** Ayrı ücretsiz bir Neon projesi de seçenek; plan sınırlarına bağlı.

**Kurulum sırası** (sıra önemli: önce URL, sonra yazma izni):
1. Branch'i oluşturun, bağlantı adresini kopyalayın.
2. Vercel → Project biletfeed → Settings → Environment Variables:
   - `DATABASE_URL` → **yalnızca Preview** işaretli yeni değer (pooler adresi).
   - `DIRECT_DATABASE_URL` → yalnızca Preview (pooler'sız adres).
   - Production değerine dokunulmaz.
3. Bir Preview'da `/api/health/ready` yeşil olduktan ve DB host'unun production olmadığı doğrulandıktan sonra (Neon → branch → Monitoring'de bağlantı görünür) `PREVIEW_DB_ISOLATED=true` → yalnızca Preview.
4. Schema-only branch'te `_prisma_migrations` satırları **boş gelir** (veri yok):
   - `prisma migrate resolve --applied <ad>` ile 38 migration işaretlenir.
   - Ardından `prisma migrate deploy` GÖREV 02 (+ ayrı onayla 03) migration'ını yalnızca bu branch'e uygular.
   - Preview build'i migration çalıştırmaz; bu adım elle yapılır, bağlantı adresi yalnızca Preview branch'inin adresidir.
5. Sentetik veri: kullanıcı, organizatör, etkinlik, bilet türü. Gerçek veri kopyalanmaz.
6. Firebase Auth: Preview'da giriş için Firebase Console → Authentication → Settings → Authorized domains'e Preview alan adını ekleyin (gerekiyorsa).

## 6. iyzico Sandbox — Vercel değişkenleri (repo'dan çıkarıldı)

Değerleri sohbete yazmayın. Vercel → Settings → Environment Variables → her biri için ortam kutucuklarını aşağıdaki gibi işaretleyin. **Production satırlarına dokunmayın.**

| Değişken | Production | Preview | Development | Kaynak | Gizlilik | Zorunlu |
|---|---|---|---|---|---|---|
| `IYZICO_API_KEY` | mevcut canlı (dokunma) | **sandbox anahtarı** | sandbox | sandbox-merchant.iyzipay.com → Ayarlar → API Anahtarları | Sır | Evet |
| `IYZICO_SECRET_KEY` | mevcut canlı (dokunma) | **sandbox güvenlik anahtarı** | sandbox | aynı ekran | Sır | Evet |
| `IYZICO_BASE_URL` | tanımsız → `https://api.iyzipay.com` | `https://sandbox-api.iyzipay.com` | aynı | resmi sandbox dokümanı | Açık | Preview'da evet |
| `PAYMENT_PROVIDER` | `iyzico` (mevcut) | `iyzico` | `mock` veya `iyzico` | — | Açık | Opsiyonel |
| `DATABASE_URL` / `DIRECT_DATABASE_URL` | mevcut (dokunma) | izole Neon branch | yerel | Bölüm 5 | Sır | Evet |
| `PREVIEW_DB_ISOLATED` | — | `true` (yalnızca izole DB'den sonra) | — | — | Açık | Sandbox E2E için evet |
| `PREVIEW_OUTBOUND_MESSAGES` | — | tanımsız (e-posta/push kapalı) | — | — | Açık | Hayır |
| `IYZICO_SIGNATURE_MODE` | tanımsız (= log) | `enforce` (sandbox testi) | `enforce` | — | Açık | Test için |
| `IYZICO_REFUND_API` | tanımsız (= v1) | `v2` yalnızca V2 testinde | — | — | Açık | Hayır |
| `IYZICO_REFUND_V2_VERIFIED` | tanımsız | `true` yalnızca V2 testinde | — | — | Açık | Hayır |
| `IYZICO_MULTI_ITEM_REFUND_ENABLED` | tanımsız | `true` yalnızca çok kalem testinde | — | — | Açık | Hayır |
| `CAPTURE_REFUND_ENABLED` / `AUTO_REFUND_ENABLED` | tanımsız (kapalı) | tanımsız | — | — | Açık | Hayır |
| `IYZICO_CARD_REFUND_DISABLED` | tanımsız (kill switch) | tanımsız | — | — | Açık | Hayır |
| `RECON_CRON_MODE` | tanımsız (= dry_run) | `dry_run` | — | — | Açık | Hayır |
| `RECONCILIATION_REPAIR_ENABLED` | tanımsız (kapalı) | tanımsız | — | — | Açık | Hayır |
| `RECON_MIN_INTERVAL_MS` | tanımsız (300) | tanımsız | — | — | Açık | Hayır |
| `CRON_SECRET` | mevcut | mevcut/ayrı | — | — | Sır | Evet |

- **Kod korumaları:**
  - `assertPaymentCallAllowed`: production dışında yalnızca sandbox URL'sine çağrı izni var; canlı anahtarlar Preview'dan ağa çıkamaz.
  - `IYZICO_BASE_URL` Preview'da sandbox değilse ödeme çağrısı reddedilir.
- **Kayıt ve test kartları:**
  - Kayıt: https://sandbox-merchant.iyzipay.com/auth/register.
  - Test kartları: https://docs.iyzico.com/en/add-ons/test-cards.

## 7. Callback kimlik doğrulaması ve katı imza modu

- **Mevcut doğrulama:** callback gövdesindeki ödeme durumuna güvenilmez.
  - Callback yalnızca `token` getirir.
  - Sunucu, API anahtarıyla imzalı HTTPS isteğiyle `checkoutForm.retrieve` yapar; durum, tutar ve paymentId iyzico'nun yanıtından alınır.
  - Sipariş, checkout'ta saklanan `payment_session_id` (token) ile eşlenir; tutar siparişle karşılaştırılır.
- Yanıt imzası (HMAC-SHA256) ek bütünlük katmanıdır; şu an `log` modunda.
- **Katı moda geçiş planı:**
  1. Sandbox'ta `enforce` ile başarılı, başarısız ve 3DS ödemelerde, V1/V2 iade yanıtlarında `signatureValid=true` görülür.
  2. Production'da `log` modunda en az 7 gün `[iyzico] response_signature_mismatch` sayısı 0 olmalı (Vercel Logs sorgusu).
  3. Onayla `IYZICO_SIGNATURE_MODE=enforce` yalnızca Production.
  4. 24 saat callback 4xx/5xx ve `manual_review` artışı izlenir.
  5. Geri dönüş: değişkeni silmek (redeploy gerekir).

  **Onay olmadan production'da `enforce` açılmaz.**

## 8. Sandbox uçtan uca test matrisi (durum: BLOCKED — izole DB + sandbox anahtarı yok)

| Alan | Senaryolar | Sandbox desteği / not |
|---|---|---|
| Ödeme | tek/çok bilet, başarısız, 3DS, callback, tekrarlanan callback, tutar/para birimi, stok yetersizliği, bilet üretimi, gecikmiş bildirim | 3DS test kartlarıyla. "Gecikmiş bildirim" sandbox'ta kendiliğinden üretilemez; callback elle tekrar oynatılır. |
| Refund V1 | tek kalem tam/kısmi, çok kalem, eksik paymentTransactionId, tekrar gönderim, önceki kısmi iade, tutar aşımı | Eksik paymentTransactionId sağlayıcıdan üretilemez; yalnızca birim testinde. |
| Refund V2 | tam, kısmi, çok kalem, yanıt doğrulama, sonuç sorgulama | Production'da kapalı kalır. |
| Mutabakat | günlük liste, detay, itemTransactions, sayfalama, geç işlem, saat dilimi, hata kodları, retry, kesinti, gerçek yanıt yapısı | Sandbox raporlama verisi ve saat dilimi production ile aynı olmayabilir; rate limit ve kesinti sandbox'ta üretilemez → birim testi + gözlem. |

Sandbox sonuçları production davranışının garantisi değildir.

## 9. Cron saati ve gün sınırı

- Vercel Cron ifadeleri **UTC**'dir (Vercel dokümanı). `40 3 * * *` = 03:40 UTC = **06:40 Europe/Istanbul**.
- `daily` kapsamı İstanbul'a göre **dünü** (ve varsayılan geriye bakış günlerini) işler; bugünü işlemez. Geç gelen işlemler sonraki günlerin geriye bakışında tekrar görülür.
- iyzico raporlamasının gün sınırının saat dilimi resmi dokümanda **belirtilmemiş**. Sandbox'ta doğrulanana kadar varsayım (İstanbul) olarak işaretli.
- Sayfa eksikse çalıştırma `partial`/`failed` kalır, başarılı sayılmaz.

## 10. GÖREV 01 gözlemi (Vercel runtime, 2026-12-07 23:30 → 2026-12-08 01:05 UTC)

- Runtime error kümesi: **0**.
- P2024 / P1017 / 5xx: **yok**.
- Log'lar: yalnızca 4 `warn` (`/api/health/ready` ve `/api/cron/expire-orders`, "Upstash Redis url/token missing").
- Fonksiyon bölgesi `iad1` (DB fra1; ROADMAP'teki bölge maddesi).
- Pencere ~1,5 saat ve trafik düşük. Bu bir anlık kontroldür, sürekli izleme değildir. Gözlem 2026-12-14'e kadar açık.
