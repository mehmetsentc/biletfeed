# 03 — Muhasebe ve Fatura (e-Arşiv / e-Fatura) Sistemi

> BiletFeed (Next.js 15 + Prisma) — yeni mühendis için bilgi bankası.
> Kaynak: depo kodunun salt-okunur incelemesi (2026-12-06). Tüm referanslar `dosya:satır` biçimindedir ve depo köküne göredir.
> Paraşüt / GİB / Resend'e hiçbir çağrı yapılmamıştır. Hukuki/vergisel notlar **gözlemdir, hukuki tavsiye değildir** — mali müşavir onayı gerekir.

---

## 0. Bir bakışta (TL;DR)

- **Satıcı her zaman platformdur**: tüm bilet bedeli (`order.total`, KDV dahil) BiletFeed'in tüzel kişiliği **KSD ORGANİZASYON SAN. VE TİC. LTD. ŞTİ. (VKN 5901381024)** adına alıcıya faturalanır (`lib/config/company.ts:4-21`, `lib/accounting/invoice.ts:191-198`). Organizatöre ayrıca **komisyon faturası kesilmez**, organizatörden de platforma fatura alınmaz; organizatör yalnızca bir `OrganizerPayout` (hakediş) kaydı ile netini alır.
- Ödeme sonrası tek giriş noktası: `processOrderAccounting(orderId)` (`lib/accounting/fulfillment.ts:17`). Sıra: iç fatura → e-belge gönderimi → mutabakat → hakediş → gelir erteleme → e-posta.
- Belge tipi: 10 haneli VKN → `e_fatura`, diğer her şey → `e_arsiv` (nihai tüketici, GİB'e `11111111111`) (`lib/accounting/invoice.ts:39-44`, `lib/accounting/einvoice/nihai-tuketici.ts:12,34-40`).
- e-belge kanalı `EINVOICE_PROVIDER` ile seçilir: `parasut` (önerilen canlı), `gib` (GİB e-Arşiv Portal, SMS imzalı), `gib-efatura` / BiletFeed e-Fatura iskeleti, `http`, `mock`, `none` (`lib/accounting/einvoice/config.ts`). Config varsayılanı `mock`tur ama **`NODE_ENV=production`'da mock yalnızca açıkça `EINVOICE_PROVIDER=mock` ise kullanılır**; tanımsız/geçersiz değerde sağlayıcı `null` döner ve e-belge gönderilmez (`provider.ts` `selectEInvoiceProvider`). Mock belgeler UI/e-postada "Mali belge değil (test)" olarak gösterilir (§0.1.1–0.1.2).
- **RC (2026-12):** muhasebe kalıcı iş olarak izlenir ve cron yeniden dener; çift kayıt DB'de engellenir; fatura numarası kilitli sayaçla verilir (§0.1).
- Admin paneli: `/admin/muhasebe` (6 sekme), API'ler `app/api/admin/accounting/**`, izin anahtarı `accounting.manage` / sayfa için `accounting.view` (`lib/auth/admin-permissions.ts:28,159,239`).
- Para alanları her yerde `Float` (Prisma) — kuruş hassasiyeti `Math.round(x*100)/100` ile sağlanmaya çalışılıyor.
- Testler yalnızca `lib/accounting/einvoice/**` için var: 8 dosya / 44 test, hepsi geçiyor. Fulfillment, komisyon, iade, export, KDV için test **yok**.

---

## 0.1 RC muhasebe dayanıklılığı (2026-12, `rc/accounting-durability`)

Bu bölüm aşağıdaki eski açıklamaların (§3.1, §3.3, §4, §5, §6, §11) **önüne geçer**; eski metin tarihsel bağlam için bırakıldı.

### 0.1.1 `EINVOICE_PROVIDER` / `EINVOICE_ENABLED` davranışı ve production varsayılanı

Kaynak: `lib/accounting/einvoice/config.ts` (`getEInvoiceConfig`), `lib/accounting/einvoice/provider.ts`.

| Ayar | Sonuç |
|---|---|
| `EINVOICE_PROVIDER` **tanımsız / boş / tanınmayan** | `getEInvoiceConfig` değeri `mock`a çevirir, ancak `selectEInvoiceProvider`: **`NODE_ENV=production` ise mock KULLANILMAZ → `null`** (hata logu "production'da mock yok, fatura atlandı"); e-belge `skipped`, fatura yalnızca iç kayıt ("Mali belge değil (iç kayıt)"). `NODE_ENV≠production` (yerel/test) ise mock. |
| `EINVOICE_PROVIDER=mock` (açıkça) | Her ortamda mock: yerel simülasyon, GİB/Paraşüt'e hiçbir şey gitmez; sonuç `accepted`, `providerRef='mock-…'`, `metadata.einvoice.mock=true` → "Mali belge değil (test)". |
| `EINVOICE_ENABLED='false'` | Kanal kapalı → `provider='none'`; e-belge `skipped`, fatura yalnızca iç kayıt. |
| `EINVOICE_ENABLED='true'` veya tanımsız | `provider≠none` ise açık. |
| `parasut` + eksik `PARASUT_*` | development: mock; `NODE_ENV=production`: `null` → `skipped` (sessiz mock yok). |
| `gib` + kullanıcı/şifre yok | development: mock; production: `null` → `skipped`. |
| Gerçek kanal (parasut/gib/http) ve `VERCEL_ENV≠production` | `guardLiveInvoicing` → `null` (Preview/yerel ortam gerçek fatura kesmez). Mock bu korumadan etkilenmez. |
| `EINVOICE_FAIL_SOFT` | Varsayılan `true`: kanal hatası fırlatılmaz, `metadata.einvoice.status='failed'` yazılır. |

**Production durumu (bu çalışmada env okunmadı):** production'da `EINVOICE_PROVIDER` tanımlı değilse **mock kullanılmaz**: sağlayıcı `null`, e-belge gönderilmez (`skipped`), fatura yalnızca iç kayıttır ve "Mali belge değil (iç kayıt)" olarak gösterilir. Mock yalnızca `EINVOICE_PROVIDER=mock` açıkça ayarlanırsa çalışır (o zaman "Mali belge değil (test)"). Not: `NODE_ENV` Preview'da da `production`dır; gerçek kanallar ayrıca `guardLiveInvoicing` ile yalnızca `VERCEL_ENV=production`'da döner. Her iki durumda da production faturaları yasal e-Arşiv/e-Fatura **değildir**; gerçek faturalama için `EINVOICE_PROVIDER=parasut` + `PARASUT_*` (Vercel dashboard'dan, kullanıcı onayıyla) gerekir.

### 0.1.2 Mali belge niteliği (mock dürüstlüğü)

- Yeni kolon `invoices.einvoice_provider` (nullable): `submitInvoiceToGib` sonucu üreten sağlayıcıyı yazar (`mock`, `parasut`, `gib`, `gib-efatura`, `http`; kanal kapalıysa `none`). Yalnızca bu sürümden sonraki gönderimlerde dolar.
- `lib/accounting/einvoice/legal-status.ts` → `resolveInvoiceLegalStatus`:
  - mock işareti (kolon `mock`, `metadata.einvoice.mock=true`, provider/channel `mock`, `providerRef` `mock-…`) → **"Mali belge değil (test)"**
  - kolon NULL ve mock işareti yok (eski kayıt) → **"Doğrulanmadı"** (metadata sonradan değişebildiği için kesin hüküm verilmez)
  - `none` / bilinmeyen sağlayıcı / gerçek sağlayıcıda hata → "Mali belge değil (iç kayıt)"
  - gerçek sağlayıcı + `submitted|pending` → "Mali belge bekleniyor"; `accepted` (veya kanalda iptal edilmiş gerçek belge) → "Mali belge"
- Gösterildiği yerler: admin fatura tablosu (rozet) ve detay çekmecesi, `GET /api/admin/accounting/invoices/[id]` (`legalStatus`, `legalLabel`, `isFiscalDocument`, `einvoiceProvider`), yerel PDF (kırmızı uyarı satırı), müşteri e-postası (konu "Sipariş belgeniz — … (mali belge değil)", şablon `invoice_not_fiscal`).
- Production'daki mevcut faturalar **değiştirilmedi**; etiket okuma anında hesaplanır.

### 0.1.3 Kalıcı muhasebe işleri (`accounting_jobs`, `lib/accounting/jobs.ts`)

- Ödeme (`fulfillPaidOrder`, `fulfillFreeOrder`; sepet kardeşleri dahil) ve kart iadesi (`finalizeSucceeded`) **aynı DB transaction'ı içinde** bir iş satırı açar. Banka (EFT) iadesine devirde iş **açılmaz**; para gerçekten iade edildiğinde — admin EFT'yi `completed` yaptığında (`bank-refund.ts` → `runRefundAccounting`, iade satırına `resolutionNote='bank_completed:…'`) — açılır ve çalıştırılır. İade satırı olmayan bağımsız EFT talebinde iş yoktur: iade tutarı kadar iade faturası (DB) ve tam iadede ters kayıtlar doğrudan yapılır, e-belgesi admin'den gönderilir. Hakediş düzeltmesi `recordPayoutRefundAdjustment` ile inceleme kuyruğuna yazılır: `dedupe_key = 'sale:<orderId>' | 'refund:<refundId>'` (tekil). Tahsilat başarısı (`payment_captures`) ile muhasebe başarısı (`accounting_jobs.status`) ayrı ayrı görünür.
- `after()` işi hemen çalıştırmayı dener (`runSaleAccountingNow` / `runRefundAccountingNow`); başarısız olursa iş `failed` + üstel geri çekilme (5 dk·2^(n-1), en fazla 6 sa), 8 denemeden sonra `manual_review`.
- Adımlar `steps` JSON'unda tek tek işaretlenir (satış: invoice → einvoice → reconciliation → payout → revenue → email; iade: creditNote → creditNoteEinvoice → [tam iadede] cancelOriginal → payoutCancel → revenueReverse → reconciliationRefund). Yeniden denemede tamamlanan adımlar atlanır; iç adımlar DB düzeyinde idempotenttir.
- **Dış sağlayıcı kuralı:** e-belge gönderimi/iptali öncesi adım `started` yazılır. Sonuç bilinmiyorsa (istisna, zaman aşımı, süreç çökmesi → `started` kalmış) sağlayıcı **asla yeniden çağrılmaz**; iş `manual_review` (`einvoice_unknown…`, `einvoice_result_unknown`). Açık `failed` sonucu da otomatik tekrar gönderilmez (manual_review); admin mevcut "Tekrar gönder" akışını bilinçli kullanır.
- Cron `GET|POST /api/cron/accounting` (`isCronAuthorized` korunur, takvim değişmedi: günde bir `0 2 * * *`): `recognizeDueRevenue` + `runAccountingSweep` (son 3 gün içinde işi olmayan ve fatura/hakediş/gelir/mutabakatı eksik ödenmiş siparişler ile iade faturası eksik iadeler için iş açar; vadesi gelen işleri sırayla çalıştırır, en fazla 25). Daha eski açıklar yalnızca sayılır (`olderPaidWithoutInvoice`). Yanıt `{ ok, recognized, jobs, errors }`.
- Admin: `/admin/iade-islemleri` finans kuyruğu paneli "Muhasebe hatası (fatura)", "Muhasebe manuel inceleme" sayaçları ve "Muhasebe / fatura işleri" tablosu.
- İade faturası: iade başına tek belge (`invoices.refund_id` tekil); kısmi iadede yalnızca iade tutarı kadar tek satırlı belge; tam iadede ek olarak orijinal kanalda iptal, hakediş iptal, gelir ters kayıt. Kısmi iade hakedişi düzeltmez (önceden de böyleydi).

### 0.1.4 Çift kayıt koruması (DB düzeyi)

Migration `prisma/migrations/20261212000200_accounting_durability` kısmi tekil indeksler oluşturur (Prisma şeması kısmi indeksi ifade edemediği için yalnızca SQL'de; `prisma db push` bunları **oluşturmaz**):

| İndeks | Kural |
|---|---|
| `invoices_one_active_sale_per_order` | sipariş başına tek aktif satış faturası (`type<>'credit_note' AND status<>'cancelled'`) |
| `invoices_refund_id_key` | iade başına tek iade faturası |
| `organizer_payouts_one_active_per_order` | sipariş başına tek iptal edilmemiş hakediş |
| `revenue_recognitions_one_active_per_order` | sipariş başına tek ters çevrilmemiş gelir kaydı |
| `payment_reconciliations_one_per_order` | sipariş başına tek mutabakat |

Uygulama kodu ayrıca `SELECT … FROM orders … FOR UPDATE` kilidi + tekil ihlalinde (23505/P2002) kazanan kaydı döndürme ile çalışır.

**Mevcut çift kayıt varsa migration başarısız olmaz:** ilgili tabloda çift grup bulunursa indeks, o gruplardaki tüm mevcut satırları hariç tutan (`id <> ALL(...)`) bir koşulla oluşturulur ve `RAISE WARNING` ile hariç tutulan id'ler listelenir. Mevcut satırlar değiştirilmez/silinmez; yeni kayıtlar yine korunur. Çiftler elle temizlendikten sonra indeks hariç tutma listesi olmadan yeniden oluşturulmalıdır.

**Ön kontrol (migration'dan ÖNCE çalıştırılmalı):** `scripts/accounting-duplicates-precheck.sql` — salt okunur (`BEGIN TRANSACTION READ ONLY … ROLLBACK`). Çift satış faturası, iade faturası, hakediş, gelir, mutabakat ve fatura sayacı başlangıç değerlerini listeler. Production'a karşı yalnızca kullanıcı onayıyla ve salt okunur bağlantıyla çalıştırılır; bu çalışmada production'a karşı **çalıştırılmadı**.

### 0.1.5 Yarışsız fatura numarası

- `invoice_number_counters(prefix PK, last_number)`; `allocateInvoiceNumber(tx, prefix)` tek SQL ile `INSERT … ON CONFLICT DO UPDATE SET last_number = GREATEST(sayaç, mevcut en büyük BF numarası) + 1 RETURNING`. Satır kilidi fatura INSERT'iyle aynı transaction'da tutulur → eşzamanlı çağrılar sıralanır; geri alınan transaction numara tüketmez.
- İlk kullanımda sayaç mevcut en büyük `BF<yıl>NNNNNN` numarasından başlar; **mevcut numaralar değişmez**. Önek hâlâ `BF{UTC yılı}`.

---

## 1. `lib/accounting/*` dosya haritası

### 1.1 Çekirdek

| Dosya | Satır | Amaç |
|---|---|---|
| `lib/accounting/index.ts` | 29 | Barrel export: fulfillment, commission, expenses, exports, tax, `companyLegal`, `submitInvoiceToGib`. |
| `lib/accounting/fulfillment.ts` | 126 | `processOrderAccounting` — ödeme sonrası orkestratör (§3). Ayrıca `createCreditNoteForRefund`, `processOrderRefundAccounting`, `recognizeDueRevenue`, `logAccountingAudit` re-export (`:123-126`). |
| `lib/accounting/invoice.ts` | 353 | İç fatura motoru: `nextInvoiceNumber` (`:21-33`, `BF{YIL}{6 hane}`), `resolveInvoiceType` (`:39-44`), `suggestedDocumentType` (`:47-53`), `updateInvoiceDocumentType` (`:61-141`), `createSaleInvoice` (`:159-227`), `createCreditNoteForRefund` (`:229-287`), `canEditInvoiceIssuedAt` (`:290-302`), `updateInvoiceIssuedAt` (`:308-353`). |
| `lib/accounting/tax.ts` | 39 | `splitGrossAmount(gross, rate)` brütten net+KDV ayrıştırır (`:11-24`); `lineTaxFromNet` (`:26-39`, kullanılmıyor gibi). Oran: `companyLegal.defaultVatRate` = `ACCOUNTING_VAT_RATE` (vars. 20) (`lib/config/company.ts:20`). |
| `lib/accounting/commission.ts` | 207 | Hakediş: `computePayoutAmounts` (`:12-23`), `scheduleOrganizerPayout` (`:25-70`), `markPayoutPaid` (`:72-140`), `cancelPayout` (`:142-184`), `cancelPayoutsForOrder` (`:187-207`). |
| `lib/accounting/reconciliation.ts` | 97 | Ödeme mutabakatı: `PROVIDER_FEE_RATES` sabit tahmini oranlar (`:5-12`), `reconcilePayment` (`:14-59`), `markReconciliationRefunded` (`:62-97`). |
| `lib/accounting/revenue.ts` | 88 | Gelir tanıma: `deferRevenueRecognition` (`:5-34`), `recognizeDueRevenue` (`:37-60`, cron), `reverseRevenueForOrder` (`:63-88`). |
| `lib/accounting/refund.ts` | 51 | `processOrderRefundAccounting` — tam iade ters kayıt zinciri (§4). |
| `lib/accounting/expenses.ts` | 278 | Gider CRUD (`:36-191`) + `getEventProfitAndLoss` etkinlik P&L (`:194-278`). |
| `lib/accounting/exports.ts` | 275 | CSV üreticileri: `buildVatSummaryCsv` (`:43-136`), `buildBaBsCsv` (`:142-214`), `buildPayoutsCsv` (`:217-275`). `;` ayraçlı, UTF-8 BOM, virgüllü ondalık (`:12-23`). |
| `lib/accounting/audit.ts` | 45 | `logAccountingAudit` → `accounting_audit_logs`. `actorId` UUID değilse `null`'a çevrilir (`:15-21,38`). |
| `lib/accounting/email.ts` | 174 | "E-posta kuyruğu": `queueEmail` (`:17-132`) aslında **senkron** Resend gönderimi + `EmailDelivery` satırı (queued→sent/failed); `sendInvoiceEmail` (`:134-174`). |

### 1.2 `lib/accounting/einvoice/*`

| Dosya | Amaç |
|---|---|
| `index.ts` | Barrel (`:1-72`). |
| `config.ts` | `getEInvoiceConfig` (`:80-115`), `getEFaturaChannelConfig` (`:54-78`), `isEFaturaChannelReady` (`:118-127`), `describeEFaturaChannel` (`:129-185`). |
| `provider.ts` | Kanal seçimi: `getEInvoiceProvider` (`:18-60`), `resolveProviderForKind` (`:68-79`), `getEFaturaProvider` (`:82-114`). |
| `submit.ts` | `submitInvoiceToGib` — tek gönderim noktası; uygunluk kontrolü, payload, provider çağrısı, `metadata.einvoice` + `eInvoiceUuid` yazımı, audit (`:33-324`); `persistEInvoiceState` (`:326-349`). |
| `cancel.ts` | `cancelInvoiceOnChannel` — kanalda iptal/taslak silme + `Invoice.status=cancelled` (`:31-137`). |
| `download-pdf.ts` | `downloadInvoicePdf` — önce kanal PDF'i (base64 veya URL redirect), yoksa yerel pdfkit (`:51-155`). |
| `invoice-pdf.ts` | `generateInvoicePdf` (pdfkit, Türkçe font) + dipnot "resmi kopya kanal PDF'idir" (`:56-256`, `:248`). |
| `ubl.ts` | UBL-TR 1.2 XML üretimi, `createEttn` (`:148`), `buildUblTrXml` (`:171`), `buildEInvoicePayload` (`:245`). Profil: e_arsiv→`EARSIVFATURA`, e_fatura & credit_note→`TEMELFATURA`; tip `SATIS`/`IADE` (`:33-41`). |
| `types.ts` | `EInvoiceProvider` arayüzü (`:146-198`), `InvoiceEInvoiceMeta` (`:200-230`), durum tipleri (`:8-43`). |
| `meta.ts` | `readEInvoiceMeta(metadata)` → `metadata.einvoice` (`:10-14`). |
| `lifecycle.ts` | Türetilmiş yaşam döngüsü: taslak/kuyrukta/gönderildi/sms_bekliyor/kabul/red/iptal/atlandı (`:11-75`). DB'de ayrı enum yok. |
| `gib-send-guard.ts` | `evaluateGibSendEligibility` — panel + submit ortak "gönderilebilir mi" kuralı; Paraşüt'te GİB kuralları atlanır (`:85-210`). |
| `gib-errors.ts` | GİB hata sınıflandırma: `gecis_tarih`, `efatura_satici`, `concurrent_session`, `ettn_uuid` (`:171-201`), tarih aralığı ayrıştırma. |
| `gib-lock.ts` | Redis tabanlı tekil GİB portal oturum kilidi (`einvoice:gib:session-lock`, TTL 90 sn, 45 sn bekleme) (`:3-36`). Redis yoksa kilitsiz çalışır (`:11-13`). |
| `nihai-tuketici.ts` | `GIB_NIHAI_TUKETICI_TAX_ID='11111111111'`, `effectiveGibBuyerTaxId`, `resolveBuyerInvoiceKind` (`:12-62`). |
| `taxpayer.ts` | Mükellef sorgusu **heuristic stub** (10 hane→e_fatura adayı, 11→e_arsiv) + 7 gün metadata cache (`:21-152`). |
| `sms.ts` | GİB e-Arşiv SMS imzası: `startInvoiceSmsSign` (`:40-86`), `confirmInvoiceSmsSign` (`:88-172`, başarıda "e-Arşiv onaylandı" e-postası). |
| `legacy-filter.ts` | `isLegacyGibInvoiceAttempt` — Paraşüt panosundan eski GİB/mock/başarısız kayıtları ayıklar (`:11-45`). |
| `providers/parasut` → `parasut/*` | Paraşüt API v4 (§3.4). |
| `providers/gib-earsiv.ts` | GİB e-Arşiv Portal doğrudan entegrasyonu (`earsivportal[test].efatura.gov.tr`) (`:11-12,56-753`). |
| `providers/gib-efatura.ts` | "BiletFeed e-Fatura kanalı" iskeleti: UBL + outbox meta, HTTP POST ya da mock (`:21-428`). GİB özel entegratör lisansı **yoktur** (`:13-20`). |
| `providers/http.ts` | Genel REST entegratör köprüsü (`POST /invoices` vb., yollar env ile) (`:19-272`). |
| `providers/mock.ts` | Simülasyon; `submit` her zaman `accepted` döner (`:14-33`). |

### 1.3 `parasut/*`

| Dosya | Amaç |
|---|---|
| `parasut/config.ts` | `getParasutConfig` (`:28-65`), `isParasutConfigured` (`:67-77`), `describeParasutChannel` (`:79-105`). |
| `parasut/auth.ts` | OAuth2 password grant + refresh; client kimliği **HTTP Basic** ile (`:24-61`); token **process içi bellek** cache'i (`:11,63-89`). |
| `parasut/client.ts` | `parasutRequest` JSON:API istemcisi, `/{companyId}` önekli URL, `page[number]/page[size]` düzeltmesi (`:40-92`). Retry yok. |
| `parasut/contacts.ts` | `findContactByTaxOrEmail` (nihai VKN ile arama yapmaz, `:18-55`), `createContact` (`:57-98`), `ensureContact` (isim/adres günceller, `:100-154`). |
| `parasut/products.ts` | `ensureProductId` — `PARASUT_DEFAULT_PRODUCT_ID` ya da `PARASUT_PRODUCT_CODE` ile bul/yarat (`:8-39`). |
| `parasut/sales-invoices.ts` | `buildSalesInvoiceBody` (`:15-84`, KDV hariç `unit_price`, `TRY→TRL`, `cash_sale`), `createSalesInvoice` (`:86-106`), `showSalesInvoice` (`:108-116`). |
| `parasut/e-documents.ts` | `waitTrackableJob` poll (`:16-39`), `findEInvoiceInboxAddress` (`:44-67`), `createEDocumentFromSalesInvoice` (`:69-121`), PDF URL (`:123-151`), iptal (`:168-219`), `shareSalesInvoiceEmail` (`/sharings`, `:222-256`). |
| `parasut/provider.ts` | `createParasutEInvoiceProvider` — tüm adımları birleştiren provider (`:59-289`). |

### 1.4 Ortam değişkenleri (yalnızca isimler)

- Genel: `EINVOICE_PROVIDER`, `EINVOICE_ENABLED`, `EINVOICE_SANDBOX`, `EINVOICE_FAIL_SOFT`, `EINVOICE_API_BASE_URL`, `EINVOICE_API_KEY`, `EINVOICE_USERNAME`, `EINVOICE_PASSWORD`, `EINVOICE_GECIS_DATE_FROM`, `EINVOICE_GECIS_DATE_TO` (`config.ts:80-115`).
- HTTP köprüsü: `EINVOICE_SUBMIT_PATH`, `EINVOICE_STATUS_PATH`, `EINVOICE_PDF_PATH`, `EINVOICE_CANCEL_PATH` (`providers/http.ts:20-25`).
- e-Fatura kanalı: `EINVOICE_EFATURA_ENABLED`, `EINVOICE_EFATURA_MOCK`, `EINVOICE_EFATURA_BASE_URL`, `EINVOICE_EFATURA_SUBMIT_PATH`, `EINVOICE_EFATURA_STATUS_PATH`, `EINVOICE_EFATURA_CANCEL_PATH`, `EINVOICE_EFATURA_PDF_PATH`, `EINVOICE_EFATURA_API_KEY`, `EINVOICE_EFATURA_USERNAME`, `EINVOICE_EFATURA_PASSWORD` (`config.ts:54-78`).
- Paraşüt: `PARASUT_CLIENT_ID`, `PARASUT_CLIENT_SECRET`, `PARASUT_USERNAME`, `PARASUT_PASSWORD`, `PARASUT_COMPANY_ID`, `PARASUT_PAYMENT_ACCOUNT_ID`, `PARASUT_DEFAULT_PRODUCT_ID`, `PARASUT_PRODUCT_CODE`, `PARASUT_REDIRECT_URI`, `PARASUT_OAUTH_BASE_URL`, `PARASUT_API_BASE_URL`, `PARASUT_SKIP_RESEND_INVOICE`, `PARASUT_JOB_POLL_MS`, `PARASUT_JOB_TIMEOUT_MS` (`parasut/config.ts:28-65`).
- Muhasebe / şirket: `ACCOUNTING_VAT_RATE`, `COMPANY_IBAN`, `COMPANY_MERSIS_NO` (`lib/config/company.ts:9,17,20`); komisyon: `DEFAULT_COMMISSION_RATE` (`lib/services/platform-settings.ts:28`); cron: `CRON_SECRET` (`lib/security/cron-auth.ts:5`); e-posta: `RESEND_API_KEY` vb.

### 1.5 Provider seçim mantığı (karar tablosu)

`getEInvoiceConfig()` (`config.ts:80-115`):
1. `EINVOICE_PROVIDER` küçük harfe çevrilir; tanınmayan/boş değer → config'te **`mock`** (`:81-90`). **Ancak** `selectEInvoiceProvider` `NODE_ENV=production`'da açıkça `mock` yazılmadıkça mock döndürmez → `null` (§0.1.1).
2. `enabled = EINVOICE_ENABLED==='true' || (EINVOICE_ENABLED!=='false' && provider!=='none')` (`:92-95`). Kapalıysa `provider='none'`.
3. `sandbox`: `EINVOICE_SANDBOX` verilmişse `!=='false'`; verilmemişse `provider!=='gib'` (yani `gib` varsayılanı **canlı portal**) (`:105-108`).
4. `failSoft = EINVOICE_FAIL_SOFT!=='false'` (vars. true) (`:109`).

`resolveProviderForKind(kind)` (`provider.ts:68-79`) ve `getEInvoiceProvider` (`:18-60`):

| `EINVOICE_PROVIDER` | e_arsiv / credit_note | e_fatura |
|---|---|---|
| `parasut` + tüm PARASUT_* | Paraşüt | Paraşüt (inbox yoksa e-Arşiv'e düşer) |
| `parasut`, eksik PARASUT_* | dev: mock / **prod: null → skipped** (`:24-33`) | aynı |
| `gib` / `gib-efatura` + kullanıcı/şifre | GİB e-Arşiv portal | `getEFaturaProvider` → gib-efatura iskeleti (enabled/mock ise) yoksa null |
| `gib` kullanıcı/şifre yok | dev: mock / **prod: null → skipped** | aynı mantık |
| `http` + base URL | http köprüsü | http köprüsü |
| `http` base URL yok | sandbox ise mock, değilse null (`:51-55`) | — |
| açıkça `mock` | mock | mock |
| tanınmayan / boş | dev: mock / **prod: null → skipped** | dev: mock / prod: null |
| `none` veya `EINVOICE_ENABLED=false` | null → `skipped` | null → `failed` "kanal yapılandırılmadı" |

Güvenlik bariyeri: Paraşüt dışında e_fatura asla e-Arşiv portalına gitmez (`submit.ts:150-163`, `providers/gib-earsiv.ts:311-318`).

---

## 2. Prisma modelleri (`prisma/schema.prisma`)

| Model | Satır | Önemli alanlar | Durumlar / not |
|---|---|---|---|
| `Invoice` | 886-918 | `orderId` (**unique değil**, yalnızca index `:913`), `userId`, `invoiceNumber @unique` (`:890`), `type` (InvoiceType), `status`, `buyerName/TaxNumber/TaxOffice/Address`, `subtotalNet`, `vatRate`, `vatAmount`, `totalGross` (hepsi `Float`), `currency`, `issuedAt`, `cancelledAt`, `eInvoiceUuid`, `metadata Json` | `InvoiceType`: `e_fatura, e_arsiv, proforma, credit_note` (`:126-131`); `InvoiceStatus`: `draft, issued, cancelled` (`:133-137`). e-belge durumu **`metadata.einvoice`** içinde (`types.ts:200-230`): `provider, status(skipped/pending/submitted/accepted/rejected/failed), ettn, uuid, pdfUrl, providerRef, submittedAt, signedAt, lastError, mock, needsSmsSign, smsOid, channel, dispatchStatus, envelopeUuid, lastPayloadHash, cancelledAt, cancelReason, taxpayerCheck`. Ayrıca `metadata.buyerKind`, `metadata.seller`, kredi notunda `originalInvoiceId/Number`. |
| `InvoiceLine` | 920-934 | `description, quantity Int, unitPriceNet, vatRate, vatAmount, totalGross` (Float) | `onDelete: Cascade`. |
| `Transaction` | 847-868 | `orderId, organizerId, amount Float, status, provider, providerRef` | `TransactionStatus`: pending/completed/failed/refunded (`:86-91`). Muhasebe modülü doğrudan kullanmaz; ödeme fulfillment'ında `completed`, iadede `refunded` yapılır (`lib/services/order-refund.ts:250-253`). |
| `PaymentReconciliation` | 936-958 | `orderId` (unique değil), `provider, providerRef, expectedAmount, receivedAmount, feeAmount, netAmount, status, reconciledAt, metadata` | `ReconciliationStatus`: pending/reconciled/mismatch (`:172-176`). İadede `mismatch` + `metadata.refunded=true`. |
| `OrganizerPayout` | 984-1012 | `organizerId, eventId, orderId` (unique değil), `grossAmount, commissionAmount, netAmount, status, scheduledAt, paidAt, paymentRef, paidBy, ibanSnapshot, metadata` | `PayoutStatus`: pending/scheduled/paid/failed/cancelled (`:148-154`). Kod yalnızca `scheduled`, `paid`, `cancelled` üretir; `pending`/`failed`'e geçiren kod yok. |
| `RevenueRecognition` | 1065-1082 | `orderId, amount, eventDate, recognizedAt, status` | deferred/recognized/reversed (`:178-182`). |
| `AccountingAuditLog` | 1084-1100 | `actorId (Uuid?), actorRole, action, entityType, entityId, before, after, ipAddress` | `ipAddress` hiçbir çağrıda doldurulmuyor. |
| `AccountingExpense` | 1103-1125 | `eventId?, organizerId?, category, description, amount, vatAmount, currency, incurredAt` | Kategori: psp_fee/marketing/venue/staff/software/other (`:184-191`). Hard delete. |
| `EmailDelivery` | 960-982 | `to, subject, template, status, provider (vars. "smtp"), messageId, orderId?, invoiceId?, sentAt, deliveredAt, openedAt, errorMessage` | queued/sent/delivered/bounced/opened/failed (`:139-146`); webhook ile delivered/opened güncellemesi yok. |
| `UserBillingProfile` | 870-884 | `userId @unique, companyName, taxOffice, taxNumber, billingAddress, isCorporate` | Kullanıcı başına **tek** profil; sipariş anına snapshot yok. Bireyselde `taxNumber` null (`lib/services/user-billing.ts:22-24`). |
| `OrganizerBillingProfile` | 376-393 | `organizerId, label, iban, currency, companyLegalName, taxOffice, taxNumber, invoiceAddress, deletedAt` | IBAN düz metin; format kontrolü `^TR\d{24}$` (mod-97 yok) (`lib/services/organizer-billing.ts:17-20`). |
| `PlatformSetting` | 1702-1708 | `key @id, value` | Muhasebede kullanılan anahtar: `default_commission_rate` (`lib/config/commission.ts:4`), fallback `DEFAULT_COMMISSION_RATE` env, sonra `0.06` (`lib/services/platform-settings.ts:23-32`). |

İlgili göçler: `20260624000000_accounting_infrastructure`, `20260701120000_organizer_billing_profiles`, `20260716140000_platform_commission_settings`, `20260723010000_accounting_ops_package`.

---

## 3. Ödenmiş sipariş sonrası uçtan uca akış

### 3.1 Tetikleme

- Ücretli: ödeme callback'i → order fulfillment transaction'ı → `.then` içinde `after()` ile `processOrderAccounting(orderId)` (`lib/services/orders.ts:1223,1246-1247`); `alreadyFulfilled` ise çağrılmaz. Sepet kardeş siparişleri için ayrı ayrı çağrılır (`:1282-1285`).
- Ücretsiz sipariş: `after()` içinde `processOrderAccounting` (`lib/services/orders.ts:823-826`) → **0 TL fatura** da kesilir ve kanala gönderilir.
- `after()` hata yakalar ve sadece `console.error` yazar; tekrar deneme/kuyruk yok.

### 3.2 Komisyon ve tutar modeli

- `subtotal` = bilet satırları toplamı, `commission = round2(subtotal × oran)` (`lib/services/commission.ts:11-13`); oran organizatör override → `PlatformSetting.default_commission_rate` → env → 0.06.
- `total = max(0, subtotal − discount)` (`lib/services/orders.ts:589`) — komisyon alıcıya **eklenmez**, organizatörün payından düşülür.
- Hakediş: `gross = total`, `commission = commission × min(1, total/subtotal)`, `net = gross − commission` (`lib/accounting/commission.ts:12-23`).

### 3.3 `processOrderAccounting` adımları (`lib/accounting/fulfillment.ts`)

1. Siparişi `status='paid'` ile yükle (`:20-29`); yoksa çık.
2. `status='issued'` faturası varsa **tamamen çık** (`:31-34`) — sonraki adımlar da atlanır.
3. Alıcı: `billingProfile.isCorporate && VKN 10 hane` → kurumsal (`:36-39`); ad önceliği (`:41-49`).
4. `createSaleInvoice` (`lib/accounting/invoice.ts:159-227`):
   - Numara `BF{yıl}{000001}` — son numara +1 (`:21-33`), transaction/kilit yok.
   - Başlık KDV'si `splitGrossAmount(order.total)`: `net = round(gross/(1+r))`, `kdv = gross − net` (`tax.ts:11-24`).
   - Satırlar: `item.unitPrice × quantity` (indirim **öncesi**) üzerinden ayrı ayrı split (`invoice.ts:200-213`, `fulfillment.ts:63-67`).
   - Tip `resolveInvoiceType` (VKN→e_fatura, aksi e_arsiv); nihai tüketicide `buyerTaxNumber=null` (`:167-173`).
   - `metadata = { buyerKind, seller: companyLegal… }` (`:191-199`), audit `invoice.issued`.
5. `submitInvoiceToGib({ invoiceId, buyerEmail })` (`fulfillment.ts:71-74`) — §3.4–3.6. failSoft: hata fırlatmaz.
6. `reconcilePayment` (`:76-81`) — `receivedAmount` verilmediği için **her zaman `expected` kabul edilir → `reconciled`**; ücret sabit oran tahmini (`reconciliation.ts:27-34`).
7. `computePayoutAmounts` + `scheduleOrganizerPayout` (`:83-95`) — `status='scheduled'`, `scheduledAt = event.endDate` (`commission.ts:48-60`).
8. `deferRevenueRecognition(amount=order.total, eventDate=event.endDate)` (`:97-101`).
9. E-posta: `provider==='parasut' && PARASUT_SKIP_RESEND_INVOICE!=='false'` (vars. true) ise **Resend faturası atlanır** (Paraşüt `/sharings` maili gönderir); aksi halde `sendInvoiceEmail` (`:103-120`). Gönderim sonucu (başarılı/başarısız) e-posta kararını etkilemez.

### 3.4 `submitInvoiceToGib` (`lib/accounting/einvoice/submit.ts`)

1. Fatura + satırları yükle (`:46-53`).
2. `force` değilse ve `metadata.einvoice.status ∈ {accepted, submitted}` + uuid varsa → `skipped` (idempotens) (`:58-71`).
3. `evaluateGibSendEligibility` (`gib-send-guard.ts:85-210`): Paraşüt'te yalnızca yapılandırma kontrolü; GİB'de e_fatura kanal hazır mı, `efatura_satici` hatası, GEÇİŞ tarih penceresi (env veya son hata metninden). Engelse `status='failed'` + `einvoice.blocked` audit (`submit.ts:82-119`).
4. `resolveProviderForKind`; null ise `skipped` (e-Arşiv) veya `failed` (e-Fatura) (`:121-148`).
5. `buildEInvoicePayload` (UBL XML dahil; alıcı vergi no `effectiveGibBuyerTaxId`, adres yoksa "Türkiye") (`:165-199`); kredi notunda orijinalin UUID'si/numarası eklenir (`:201-222`).
6. GİB portal ise `withGibSessionLock` içinde, aksi doğrudan `provider.submit` (`:224-238`).
7. `metadata.einvoice` güncellenir; `eInvoiceUuid` yalnızca başarıda set, başarısız ve "üretilmiş ETTN" görünüyorsa temizlenir (`:240-291`). Audit `einvoice.submitted|failed` (`:293-305`).
8. `failSoft` ise `ok: true` döner (hata olsa da) (`:317-323`).

### 3.5 Paraşüt API sırası (`parasut/provider.ts:73-193`)

1. **OAuth**: `POST {PARASUT_OAUTH_BASE_URL}/oauth/token` — `grant_type=password` (ilk) / `refresh_token` (sonra), client kimliği Basic header (`auth.ts:28-89`). Bellek içi cache, 60 sn güvenlik payı.
2. **Contact**: `GET /{company}/contacts?filter[tax_number]=` (nihai `11111111111` ise atlanır) → `filter[email]` → bulunursa `PUT /contacts/{id}` (ad/adres/vergi no güncelle), yoksa `POST /contacts` (`contacts.ts:22-154`). Şehir/ilçe **sabit** `İstanbul`/`Merkez` (`:87-89,135-137`).
3. **Product**: `PARASUT_DEFAULT_PRODUCT_ID` ya da `GET /products?filter[code]=` / `POST /products` (`products.ts:8-39`).
4. **Sales invoice**: `POST /sales_invoices?include=details,contact` — `item_type` `invoice` ya da `refund` (kredi notu), `unit_price` = KDV hariç satır net birim fiyatı, `vat_rate`, `currency TRL`, `PARASUT_PAYMENT_ACCOUNT_ID` varsa `cash_sale=true` + tahsilat (`sales-invoices.ts:15-106`).
5. e-Fatura ise **inbox kontrolü**: `GET /e_invoice_inboxes?filter[vkn]=` (`e-documents.ts:44-67`). Inbox yoksa ya da credit_note ise **e-Arşiv'e düşer** (`provider.ts:95-101`).
6. **e-Belge**: `POST /e_archives` (relationship `sales_invoice`) veya `POST /e_invoices` (`scenario: 'basic'`, `to: inbox`) → trackable job (`e-documents.ts:69-121`).
7. **Job polling**: `GET /trackable_jobs/{id}` her `PARASUT_JOB_POLL_MS` (1500) ms, en çok `PARASUT_JOB_TIMEOUT_MS` (45 000) ms (`e-documents.ts:16-39`).
8. e-belge id'si job sonucundan, yoksa `GET /sales_invoices/{id}?include=active_e_document` (`provider.ts:112-124`).
9. **PDF**: `GET /{e_archives|e_invoices}/{id}/pdf` (gerekirse job bekle) ya da `pdf_url` alanı (`provider.ts:126-140`).
10. **Paylaşım e-postası**: `POST /sharings` (hata yutulur) (`provider.ts:142-159`).
11. Sonuç: `status='accepted'`, `uuid = eDocumentId ?? salesInvoiceId`, `providerRef = "sales:{id}|edoc:{type}:{id}"` (`:161-184`).

### 3.6 GİB e-Arşiv Portal sırası (`providers/gib-earsiv.ts`)

1. `POST /earsiv-services/assos-login` (`assoscmd=anologin` canlı / `login` test) → token (`:83-119`). Her işlem için login + `finally logout` (`withToken`, `:135-152`); oturum hatasında bir kez yeniden login.
2. `POST /earsiv-services/dispatch` `cmd=EARSIV_PORTAL_FATURA_OLUSTUR`, `pageName=RG_BASITFATURA`; gövde `faturaUuid=''` (portal atar), `faturaTipi` SATIS/IADE, `vknTckn`, `malHizmetTable` (`:169-260,320-351`).
3. ETTN çözümleme: `EARSIV_PORTAL_TASLAKLARI_GETIR` ile **aynı günün** taslak listesi, alıcı VKN eşleşen ilk kayıt (`:262-303`).
4. Sonuç `status='submitted'`, `needsSmsSign=true`; PDF URL'si portal token'ı içerir (`:360-382`).
5. Admin SMS imza: `EARSIV_PORTAL_TELEFONNO_SORGULA` → `EARSIV_PORTAL_SMSSIFRE_GONDER` (OID) → `0lhozfib5410mp` (kod onayı) (`:448-540` civarı; `sms.ts:40-172`). Onayda `status='accepted'`, "e-Arşiv onaylandı" maili.
6. İptal: imzalıysa `EARSIV_PORTAL_FATURA_IPTAL`, taslaksa `EARSIV_PORTAL_FATURA_SIL` (iki payload denemesi) (`:575-640`).
7. Tüm portal çağrıları Redis kilidi altında serileştirilir (`gib-lock.ts`).

### 3.7 PDF ve e-posta

- Admin `GET /api/admin/accounting/invoices/[id]/pdf` → `downloadInvoicePdf`: kanal base64 → buffer; kanal URL → redirect; aksi yerel pdfkit (`download-pdf.ts:71-154`).
- Alıcıya giden e-posta: `sendInvoiceEmail` → `buildInvoiceEmail` HTML (eki yok), konu `Faturanız — BF…` veya `e-Arşiv onaylandı — …`, gönderici `invoice` (`email.ts:134-174`). Paraşüt modunda resmi mail Paraşüt'ten.

### 3.8 Sıra diyagramı

```mermaid
sequenceDiagram
    autonumber
    participant PSP as Ödeme sağlayıcı (iyzico vb.)
    participant ORD as lib/services/orders.ts
    participant FUL as fulfillment.processOrderAccounting
    participant INV as invoice.createSaleInvoice
    participant SUB as einvoice/submit.submitInvoiceToGib
    participant PAR as Paraşüt API v4
    participant GIB as GİB e-Arşiv Portal
    participant DB as Postgres (Prisma)
    participant MAIL as Resend

    PSP->>ORD: callback (ödeme başarılı)
    ORD->>DB: tx: order=paid, transaction=completed, biletler
    ORD-->>PSP: HTTP 200
    Note over ORD: after() — cevap sonrası
    ORD->>FUL: processOrderAccounting(orderId)
    FUL->>DB: issued fatura var mı? (varsa ÇIK)
    FUL->>INV: createSaleInvoice(total, satırlar, alıcı)
    INV->>DB: Invoice(BFyyyy######, e_arsiv|e_fatura) + InvoiceLine + audit
    FUL->>SUB: submitInvoiceToGib(invoiceId, email)
    SUB->>SUB: eligibility + provider seçimi + UBL payload
    alt EINVOICE_PROVIDER=parasut
        SUB->>PAR: POST /oauth/token (password|refresh)
        SUB->>PAR: GET/POST/PUT /contacts
        SUB->>PAR: GET|POST /products
        SUB->>PAR: POST /sales_invoices
        opt e_fatura
            SUB->>PAR: GET /e_invoice_inboxes?filter[vkn]
        end
        SUB->>PAR: POST /e_archives veya /e_invoices
        loop her 1.5 sn, ≤45 sn
            SUB->>PAR: GET /trackable_jobs/{id}
        end
        SUB->>PAR: GET /{edoc}/{id}/pdf
        SUB->>PAR: POST /sharings (alıcıya e-posta)
    else EINVOICE_PROVIDER=gib
        SUB->>GIB: assos-login (Redis kilidi altında)
        SUB->>GIB: dispatch EARSIV_PORTAL_FATURA_OLUSTUR
        SUB->>GIB: dispatch EARSIV_PORTAL_TASLAKLARI_GETIR (ETTN bul)
        SUB->>GIB: logout
        Note over GIB: Sonra admin: SMS başlat → kod onayı → accepted
    else mock / none
        SUB->>SUB: accepted (mock) / skipped
    end
    SUB->>DB: metadata.einvoice + eInvoiceUuid + audit
    FUL->>DB: PaymentReconciliation (reconciled, tahmini fee)
    FUL->>DB: OrganizerPayout (scheduled @ event.endDate)
    FUL->>DB: RevenueRecognition (deferred)
    alt Paraşüt değil veya PARASUT_SKIP_RESEND_INVOICE=false
        FUL->>MAIL: sendInvoiceEmail → EmailDelivery(sent|failed)
    end
```

---

## 4. İade → kredi notu / iptal

Giriş: `lib/services/order-refund.ts:260-283` (`after()` içinde).

- **Tam iade** (`!partial`) → `processOrderRefundAccounting` (`lib/accounting/refund.ts:12-51`):
  1. Orijinal (credit_note olmayan, issued) faturayı bul.
  2. `createCreditNoteForRefund` (`invoice.ts:229-287`): orijinalin **tamamının** negatifini taşıyan yeni `credit_note` faturası (yeni BF numarası, `status='issued'`, `metadata.originalInvoiceId/Number`), audit `invoice.cancelled`, ardından `submitInvoiceToGib` (Paraşüt'te `item_type=refund` + e-Arşiv; GİB'de `faturaTipi=IADE`).
  3. **Ayrıca** orijinal fatura kanalda iptal edilir: `cancelInvoiceOnChannel(reason='order_refund')` → Paraşüt `DELETE /e_archives/{id}` ya da `PATCH /e_invoices/{id}/cancel`; GİB imzalıysa `FATURA_IPTAL`, değilse taslak sil; başarıda `Invoice.status='cancelled'` (`cancel.ts:31-137`).
  4. `cancelPayoutsForOrder` — yalnızca `pending|scheduled` hakedişler `cancelled` (`commission.ts:187-207`). **Ödenmiş hakediş için geri alma kaydı oluşmaz.**
  5. `reverseRevenueForOrder` — deferred/recognized → reversed (`revenue.ts:63-88`).
  6. `markReconciliationRefunded` — `mismatch` + `metadata.refunded` (`reconciliation.ts:62-97`).
  7. Audit `refund.processed`.
- **Kısmi iade** (`partial`) → yalnızca `createCreditNoteForRefund` (`order-refund.ts:268-276`). Bu fonksiyon tutar parametresi almaz → **orijinalin tamamı için kredi notu** üretir; hakediş/gelir/mutabakat değişmez.
- Yerel iade e-postası `sendRefundNotificationEmail` (`order-refund.ts:278-283`).

---

## 5. Organizatör hakedişleri

- **Hesaplama**: `computePayoutAmounts` (`commission.ts:12-23`) — §3.2.
- **Oluşturma**: her ödenmiş sipariş için bir satır, `status='scheduled'`, `scheduledAt = event.endDate ?? now` (`commission.ts:25-70`); aynı `orderId` için ikinci kayıt `findFirst` ile engellenir (DB unique yok).
- **Ödendi işaretleme**: Admin `POST /api/admin/accounting/payouts/[id]/mark-paid` `{ paymentRef (zorunlu, ≤200), ibanSnapshot? (≤34) }` (`app/api/admin/accounting/payouts/[payoutId]/mark-paid/route.ts:6-48`) → `markPayoutPaid`: yalnızca pending/scheduled; `ibanSnapshot` = gövde → mevcut snapshot → organizatörün **en eski silinmemiş** `OrganizerBillingProfile.iban`'ı (`commission.ts:80-112`); `paidBy` admin userId (bootstrap'ta e-posta/uid; audit'te UUID değilse null olur). `scheduledAt` geçmiş mi kontrolü **yok** — etkinlik bitmeden ödenebilir. Banka transferi sistem dışı (manuel EFT), sadece kayıt.
- **İptal**: `POST .../payouts/[id]/cancel` → `cancelPayout` (paid ise hata) (`commission.ts:142-184`).
- **IBAN depolama**: `OrganizerBillingProfile.iban` düz metin, organizatör `/api/organizer/billing` ile yönetir (zod 15–34 karakter + `^TR\d{24}$`) (`app/api/organizer/billing/route.ts:13`, `lib/services/organizer-billing.ts:17-20,73-75`). Admin'in girdiği `ibanSnapshot` doğrulanmaz.
- Toplu ödeme / otomatik ödeme / organizatör tarafında hakediş ekranı kodda bulunmadı (`organizerPayout` yalnızca `lib/accounting/*`, `lib/services/accounting-admin.ts`, `lib/services/purge-scraped-events.ts` içinde geçiyor).

---

## 6. Gelir tanıma ve muhasebe cron'u

- Satışta `RevenueRecognition{amount=order.total (KDV dahil brüt), eventDate=event.endDate, status=deferred}` (`revenue.ts:5-34`).
- Cron: `vercel.json` → `/api/cron/accounting` her gün `0 2 * * *` (UTC) (`vercel.json:15-17`). Handler `app/api/cron/accounting/route.ts:8-19`: `isCronAuthorized` (prod'da yalnızca `Authorization: Bearer CRON_SECRET`, `x-cron-secret` sadece prod dışı — `lib/security/cron-auth.ts:4-16`) → `recognizeDueRevenue()` → `{ ok, recognized }`. GET ve POST aynı.
- `recognizeDueRevenue`: `deferred && eventDate <= now` olanları tek tek `recognized` yapar + audit (`revenue.ts:37-60`). Toplu/transaction yok; hakediş, e-belge yeniden deneme vb. **başka iş yapmaz**.
- Gelir **brüt** tutardır; komisyon/KDV/organizatör payı ayrılmaz — "platform geliri" değil "tahsilat" tanınıyor (gözlem).

---

## 7. Admin muhasebe UI ve API

### 7.1 Sayfalar

- `app/admin/muhasebe/page.tsx` (756 satır) — sekmeler `components/admin/muhasebe-tabs.tsx:21-44`:
  - `satis` "Satış özeti": `getAccountingSummary`, uyarı sayaçları, organizatör özeti.
  - `faturalar`: **sayfa her açıldığında `archiveLegacyGibInvoices()` çalışır** (`page.tsx:250`) — §11 Risk R3. Sonra `getAccountingInvoices(100, { parasutBoardOnly: true })` → `InvoiceGibTable` (`providerMode="parasut"` sabit, `:450`).
  - `hakedis`: `PayoutActionsTable` + hakediş CSV butonu (`:469-475`).
  - `vergi` "Vergi & raporlar": `getAccountingVatSummary` + KDV / BA-BS CSV (`:489`).
  - `operasyon` "Mutabakat & gider": mutabakat listesi + `AccountingExpensesPanel` (`:552`).
  - `izleme`: e-posta teslimleri + audit log.
- `app/admin/muhasebe/[organizerId]/page.tsx` — `getAccountingOrganizerDetail`.
- `app/admin/muhasebe/[organizerId]/etkinlik/[eventId]/page.tsx` — `getAccountingOrganizerEventDetail` (içinde `getEventProfitAndLoss`, `lib/services/accounting-admin.ts:645`).
- Veri servisi: `lib/services/accounting-admin.ts` (779 satır; `getAccountingSummary :20`, `getAccountingInvoiceAlertCounts :67`, `archiveLegacyGibInvoices :125`, `getAccountingInvoices :187`, `getAccountingVatSummary :214`, …).

### 7.2 Bileşenler

| Bileşen | İşlev |
|---|---|
| `components/admin/muhasebe-tabs.tsx` | Sekme navigasyonu + rozetler. |
| `components/admin/invoice-gib-table.tsx` (1046) | Fatura tablosu: filtre, detay drawer (`GET invoices/[id]`), PDF, belge tipi (`PATCH document-type`, `overrideConfirmed:true`), tarih düzelt (`PATCH issued-at`), **Gönder/Tekrar gönder** (`POST submit-einvoice {force:true,…}` `:697-702`), "İade gönder" (`:717`), mükellef kontrol, SMS başlat/onayla, iptal (`window.confirm` + `POST cancel`). |
| `components/admin/payout-actions-table.tsx` | Hakediş satırları; `mark-paid` (paymentRef girişi) ve `cancel` (`:26-46`). |
| `components/admin/accounting-expenses-panel.tsx` | Gider ekle/sil (`POST/DELETE /api/admin/accounting/expenses`). |
| `components/admin/accounting-export-buttons.tsx` | `<a href="/api/admin/accounting/export?type=…">` linkleri (`:23`); tarih aralığı UI'da yok. |

### 7.3 Admin API (`app/api/admin/accounting/**`, hepsi `accounting.manage`)

| Route | Metod | Ne yapar |
|---|---|---|
| `invoices/[id]` | GET | Detay: satırlar, lifecycle, einvoice meta, önerilen tip. |
| `invoices/[id]/submit-einvoice` | POST | Opsiyonel tip güncelle → eligibility (409) → `submitInvoiceToGib({force})`; hata 502. |
| `invoices/[id]/document-type` | PATCH | `updateInvoiceDocumentType` (gönderilmiş/onaylıda kilitli). |
| `invoices/[id]/issued-at` | PATCH | `updateInvoiceIssuedAt` (GEÇİŞ penceresine taşıma). |
| `invoices/[id]/cancel` | POST | `cancelInvoiceOnChannel`. |
| `invoices/[id]/pdf` | GET | `downloadInvoicePdf` (buffer veya redirect). |
| `invoices/[id]/sms-start` / `sms-confirm` | POST | GİB SMS imza. |
| `invoices/[id]/taxpayer-check` | POST | Heuristic mükellef kontrolü (+ cache). |
| `payouts/[id]/mark-paid` / `cancel` | POST | §5. |
| `expenses` | GET/POST | Liste / oluştur. |
| `expenses/[id]` | PATCH/DELETE | Güncelle / sil. |
| `export` | GET | `type=kdv|ba-bs|payouts|hakedis`, `from`/`to` opsiyonel. |

---

## 8. Raporlar / dışa aktarım ve etkinlik P&L

- **Yalnızca CSV** vardır (Excel/PDF rapor üreticisi yok; `xlsx`/`exceljs` bağımlılığı yok, `pdfkit` sadece fatura/bilet PDF'i için).
  - `kdv-ozeti.csv` (`exports.ts:43-136`): `status='issued'` faturalar (kredi notları dahil) satır satır + TOPLAM SATIŞ / TOPLAM İADE / NET KDV.
  - `ba-bs-ozeti.csv` (`:142-214`): kredi notu hariç, alıcı (VKN veya ad) bazında toplam. Not: resmi Form BA/BS 5.000 TL eşiği ve yalnızca VKN'li karşı taraflar ile ilgilidir; burada eşik/filtre yok (gözlem).
  - `hakedis.csv` (`:217-275`): `createdAt` aralığı.
- **Etkinlik P&L** (`expenses.ts:194-278`): `revenue=Σtotal`, `commission` (hakedişten, yoksa siparişten), `payoutNet/Paid/Pending`, `expenseTotal/Vat`, `platformNet = commission − expenseTotal`, `organizerNet = payoutNet − expenseTotal` (aynı gider iki tarafa da düşülüyor — yorumsal, `:256-259`). KDV, PSP gerçek ücreti ve iadeler P&L'de ayrıca ele alınmaz.

---

## 9. Testler

`npx vitest run lib/accounting` → **8 dosya, 44 test, hepsi geçti** (1.06 sn).

| Dosya | Kapsam |
|---|---|
| `einvoice/gib-efatura.test.ts` | e-Fatura iskeleti: yalnızca e_fatura destekler, mock submit envelope/dispatch, e_arsiv reddi, kapalıyken pending_channel, mock cancel. |
| `einvoice/gib-errors.test.ts` | GEÇİŞ / satıcı e-Fatura / eşzamanlı oturum / ETTN sınıflandırma, tarih parse, `resolveInvoiceType`, `evaluateGibSendEligibility` senaryoları. |
| `einvoice/legacy-filter.test.ts` | Legacy GİB filtresi; Paraşüt hatalarının görünür kalması. |
| `einvoice/lifecycle.test.ts` | Lifecycle eşlemesi, Türkçe etiketler, taxpayer heuristic, mock provider ops. |
| `einvoice/nihai-tuketici.test.ts` | `11111111111` eşlemesi, alıcı türü, varsayılan e_arsiv. |
| `einvoice/parasut/contacts.test.ts` | Nihai VKN ile kontak aranmaması, yeni kontak, isim güncelleme (fetch mock). |
| `einvoice/parasut/sales-invoices.test.ts` | Gövde eşlemesi (TRL, contact/product), cash sale alanları, refund item_type. |
| `einvoice/ubl.test.ts` | UBL ETTN + satır toplamları, kurumsal profil, config varsayılanı (mock/http/none). |

**Test olmayan alanlar**: `fulfillment.ts`, `invoice.ts` (numara/tutar/kredi notu), `tax.ts`, `commission.ts`, `refund.ts`, `revenue.ts`, `reconciliation.ts`, `exports.ts`, `expenses.ts`, `submit.ts`, `cancel.ts`, `providers/gib-earsiv.ts`, `parasut/provider.ts` uçtan uca, admin route'ları.

---

## 10. Dokümantasyon karşılaştırması (`docs/ACCOUNTING.md`, `docs/INVOICING.md`)

| İddia | Gerçek | Durum |
|---|---|---|
| INVOICING "Paraşüt parity map: **BiletFeed Paraşüt API'sine bağlanmaz**" | `parasut/*` tam entegrasyon var ve ACCOUNTING.md canlı kanal olarak önerir | **Eski / çelişkili** |
| INVOICING akış şeması yalnızca gib-earsiv / gib-efatura | Paraşüt dalı ve `PARASUT_SKIP_RESEND_INVOICE` ile e-posta atlama yok | Eksik |
| INVOICING env tablosu `EINVOICE_PROVIDER: gib/mock/http/none` | `parasut` ve `gib-efatura` değerleri de var | Eksik |
| ACCOUNTING "Cron: `Authorization: Bearer` **veya** `x-cron-secret`" | `x-cron-secret` yalnızca production dışında (`cron-auth.ts:11-14`) | Kısmen yanlış |
| ACCOUNTING "Admin iade → credit note + hakediş iptal + …" | Ek olarak orijinal fatura kanalda iptal ediliyor; kısmi iadede yalnızca tam tutarlı kredi notu | Eksik |
| ACCOUNTING mutabakat "iyzico / PayTR / Stripe / mock" | `tosla` da var; tutarlar gerçek PSP verisi değil, tahmin | Yanıltıcı |
| ACCOUNTING Paraşüt env tablosu | `PARASUT_OAUTH_BASE_URL`, `PARASUT_API_BASE_URL`, `PARASUT_REDIRECT_URI`, `PARASUT_JOB_POLL_MS`, `PARASUT_JOB_TIMEOUT_MS`, `EINVOICE_*_PATH`, `EINVOICE_EFATURA_*_PATH/API_KEY/USERNAME/PASSWORD` yok | Eksik |
| Her iki doküman | `archiveLegacyGibInvoices` (Faturalar sekmesi açılınca toplu iptal) hiç anlatılmıyor | Eksik (kritik) |
| ACCOUNTING "ERP köprüsü — Metadata + REST API hazır", "Çoklu para birimi altyapısı hazır" | Kodda ERP entegrasyonu yok; fatura/hakediş TRY varsayımlı | Abartılı |
| ACCOUNTING "Delivery Status Tracker … ileride webhook" | Doğru (webhook yok) | Güncel |
| INVOICING "e-Arşiv canlı: GİB portal" | Kod var; admin UI artık `providerMode="parasut"` sabit, legacy GİB kayıtları arşivleniyor | Yönelim değişmiş |
| ACCOUNTING `EINVOICE_PROVIDER` varsayılanı belirtilmemiş | Config varsayılanı mock (`config.ts:81`); production'da açıkça `mock` yazılmadıkça sağlayıcı `null` (`provider.ts`) — §0.1.1 | Eksik |

---

## 11. Riskler (kod ile doğrulandı)

| # | Risk | Kanıt | Etki |
|---|---|---|---|
| R1 | **[Giderildi: production'da tanımsız/geçersiz değer mock'a düşmez (`provider.ts`); açık mock belgeler "Mali belge değil (test)" etiketli — §0.1.1–0.1.2]** **Varsayılan provider `mock`** (eski durum): env boş/yanlışsa prod'da faturalar "accepted" (mock) görünür; `gib` kullanıcı/şifresi yoksa da prod'da mock döner | `config.ts:81-90`, `provider.ts:37-47,59`, `providers/mock.ts:24-32` | GİB'e hiç gitmemiş fatura "kabul" sanılabilir (Paraşüt dalında bu durum düzeltilmiş: `provider.ts:31-32`). |
| R2 | **[RC: giderildi — kısmi iade tutarı kadar, iade başına tek belge]** **Kısmi iade tam tutarlı kredi notu** üretir; ikinci kısmi iade ikinci tam kredi notu | `order-refund.ts:268-273`, `invoice.ts:229-269` (tutar parametresi yok) | Fazla iade faturası / KDV hatası. |
| R3 | **GET'te yan etki**: Faturalar sekmesi her açılışta `archiveLegacyGibInvoices` en fazla 500 faturayı `status='cancelled'` yapar (mock, failed/rejected, GİB kanalı, hata regex'i) — kanalda iptal yapmadan | `page.tsx:250`, `accounting-admin.ts:125-185`, `legacy-filter.ts:11-45` | Mock/başarısız ama gerçek satışlar KDV raporundan düşer; sessiz veri değişimi. |
| R4 | **Tam iadede çift ters kayıt**: kredi notu (−tutar, issued) + orijinal `cancelled`. KDV CSV yalnızca `issued` alır → orijinal yok, negatif kredi notu var | `refund.ts:20-34`, `exports.ts:47-51,86-133` | NET KDV olması gerekenden düşük raporlanır; Paraşüt'te hem iade faturası hem e-arşiv iptali. |
| R5 | **İndirimde başlık/satır uyuşmazlığı**: başlık `order.total` (indirim sonrası), satırlar `unitPrice×qty` (indirim öncesi). Paraşüt satırlardan hesaplar | `fulfillment.ts:61-67`, `invoice.ts:165,200-213`, `sales-invoices.ts:63-79` | Kuponlu siparişte resmi fatura tahsilattan yüksek. |
| R6 | **[RC: giderildi — §0.1.3 kalıcı iş + cron]** **Retry/kuyruk yok**: `after()` + `console.error`; failSoft ile hata yutulur; cron yalnızca gelir tanır | `orders.ts:1245-1250`, `submit.ts:307-323`, `cron/accounting/route.ts:13` | Başarısız e-belgeler manuel "Tekrar gönder" bekler; Paraşüt modunda Resend maili de atlandığı için müşteri faturasız kalabilir (`fulfillment.ts:103-108`). |
| R7 | **[RC: giderildi — adım bazlı iş, tamamlanan adımlar atlanır]** **Yarım kalan fulfillment kalıcı**: fatura oluştuktan sonra herhangi adım patlarsa tekrar çağrıda `alreadyInvoiced` erken döner; hakediş/gelir/mutabakat hiç oluşmaz | `fulfillment.ts:31-34` | Organizatör hakedişi kaybolabilir. |
| R8 | **[RC: giderildi — §0.1.4 kısmi tekil indeksler]** **Idempotens DB seviyesinde yok**: `Invoice.orderId`, `OrganizerPayout.orderId`, `PaymentReconciliation.orderId`, `RevenueRecognition.orderId` unique değil; kontrol `findFirst` ile | `schema.prisma:913,1009,954,1078`; `invoice.ts:160-163`, `commission.ts:36-39` | Eşzamanlı çağrıda çift kayıt. |
| R9 | **[RC: giderildi — §0.1.5 kilitli sayaç]** **Fatura numarası yarışı**: "son+1", transaction/sequence yok; `invoiceNumber @unique` çakışmada P2002 fırlatır | `invoice.ts:21-33`, `schema.prisma:890` | Eşzamanlı ödemelerde fatura oluşturma hatası → R7 zinciri. Yıl, sunucu (UTC) yılı. |
| R10 | **Float para** | `schema.prisma:897-900,925-928,941-944,989-991` | Yuvarlama sapmaları; satır KDV toplamı ≠ başlık KDV'si olabilir (her satır ayrı split). |
| R11 | **Sahte mutabakat**: `receivedAmount` hiç verilmiyor → her zaman `reconciled`; ücret sabit oran (bilinmeyen sağlayıcı %3) | `fulfillment.ts:76-81`, `reconciliation.ts:5-34` | "Mutabık" rozetleri anlamsız; PSP raporu ile eşleşme yok. |
| R12 | **Paraşüt duplicate**: Gönder butonu kabul edilmiş faturada da aktif ve `force:true` gönderir; `force` idempotens kontrolünü atlar; job timeout'unda (45 sn) satış faturası Paraşüt'te kalmış olsa da sonuç `failed` → yeniden deneme yeni `sales_invoices` yaratır | `invoice-gib-table.tsx:470-477,697-702`, `submit.ts:58-71`, `parasut/provider.ts:80-112` | Paraşüt'te mükerrer fatura/e-arşiv. |
| R13 | **GİB ETTN yanlış eşleşme**: taslak listesinde aynı gün + alıcı vergi no eşleşen **ilk** kayıt alınır; B2C'de herkes `11111111111` | `gib-earsiv.ts:262-303` | Yanlış ETTN'nin SMS ile imzalanması / iptali. |
| R14 | **Saat dilimi**: GİB tarih/saat `getDate()/getHours()` (sunucu = UTC, Vercel fra1), Paraşüt ve UBL `toISOString()` | `gib-earsiv.ts:21-33`, `sales-invoices.ts:10-12`, `ubl.ts:25-31` | TR saatiyle 00:00–03:00 arası satışlarda fatura tarihi bir gün geri. |
| R15 | **Paraşüt token bellek içi**: her soğuk lambda yeni password grant; eşzamanlı lambdalarda paralel token | `parasut/auth.ts:11,63-89` | Rate limit / kimlik kilitlenme riski. |
| R16 | **Hakediş kontrolleri zayıf**: `scheduledAt` kontrolü yok, ödenmiş hakediş iadede geri alınmaz, admin IBAN'ı doğrulanmaz, IBAN mod-97 yok | `commission.ts:72-123,187-195`, `mark-paid/route.ts:8`, `organizer-billing.ts:17-20` | Etkinlik iptalinde zaten ödenmiş paranın izi kaybolur. |
| R17 | **Paraşüt adres sabit**: tüm alıcılar `İstanbul / Merkez` | `contacts.ts:87-89,135-137`, `sales-invoices.ts:55-56` | Fatura üzerinde yanlış adres. |
| R18 | **Bütün işler `after()` içinde**: Paraşüt job polling'i 45 sn'ye kadar sürebilir; ilgili route'larda `maxDuration` tanımı bulunamadı | `orders.ts:1223`, `parasut/config.ts:63` | Platform zaman aşımında yarım işlem (R7). |
| R19 | `confirmInvoiceSmsSign` GİB kilidini kullanmıyor (start kullanıyor) | `sms.ts:62` vs `:115-119` | Portal oturum çakışması. |
| R20 | `EmailDelivery.provider` vars. `"smtp"` ama Resend kullanılıyor; "queue" senkron; webhook yok | `schema.prisma:966`, `email.ts:81-95` | İzleme verisi yanıltıcı. |
| R21 | Audit'te `ipAddress` hiç dolmuyor; `paidBy` e-posta ise `actorId=null` | `audit.ts:38,42`, `mark-paid/route.ts:30-33` | Denetim izi eksik. |
| R22 | Fatura alıcı bilgisi **çağrı anındaki** `UserBillingProfile`'dan okunur (sipariş anı snapshot'ı değil) | `fulfillment.ts:23,36` | Kullanıcı profilini sonradan değiştirirse farklı alıcıya fatura. |

---

## 12. Yasal / vergisel gözlemler (hukuki tavsiye değildir)

1. **Satıcı modeli**: Platform tüm bilet bedelini kendi VKN'si ile faturalıyor ve organizatöre "hakediş" ödüyor (asıl/principal modeli). Organizatör → platform faturası veya platform → organizatör komisyon faturası akışı kodda yok. Aracı (komisyoncu) modeli tercih edilirse KDV matrahı ve belge akışı farklılaşır; mali müşavirle teyit edilmeli.
2. **KDV oranı tek ve env'den**: Tüm biletlere `ACCOUNTING_VAT_RATE` (vars. %20) uygulanıyor (`company.ts:20`, Paraşüt ürünü de aynı oran `products.ts:29`). Etkinlik türüne göre farklı oran/istisna gerekiyorsa desteklenmiyor.
3. **Nihai tüketici `11111111111`**: Yaygın uygulama; ancak tutar bazlı kimlik zorunluluğu gibi kurallar (varsa) kodda kontrol edilmiyor.
4. **e-Fatura mükellef kontrolü**: GİB/Paraşüt dışı kanallarda mükellef sorgusu yalnızca heuristic (`taxpayer.ts:12-66`). e-Fatura mükellefine e-Arşiv kesilmesi/aksi riskli olabilir. Paraşüt'te inbox sorgusu var ama inbox yoksa sessizce e-Arşiv'e düşülüyor (`parasut/provider.ts:95-101`).
5. **İade belgesi**: B2C iadede satıcı tarafından `IADE` tipli e-Arşiv / Paraşüt `refund` faturası düzenleniyor **ve** orijinal belge iptal ediliyor. e-Arşiv iptal süre sınırı (kod yorumunda "7 gün", `gib-earsiv.ts:571-573`) ve tüketici iadelerinde hangi belgenin (iptal / gider pusulası / iade faturası) kullanılacağı müşavirce belirlenmeli. B2B e-Fatura iadesinde genelde alıcının iade faturası düzenlemesi beklenir; kod kredi notunu e-Arşiv'e yönlendiriyor (`parasut/provider.ts:99-101`).
6. **Belge numarası**: İç numara `BF2026000001` (12 karakter); GİB resmi seri-numara formatı (3 harf + yıl + 9 hane) ile uyumlu değil. Resmi numarayı GİB portalı/Paraşüt atıyor (`gib-earsiv.ts:208-209`, `salesInvoiceNo`); iki numaranın eşleştirmesi yalnızca metadata/raw içinde.
7. **Fatura tarihi/saat** UTC kaynaklı kayabilir (R14) — VUK'taki düzenleme süreleri açısından önemli olabilir.
8. **Paraşüt'te sabit adres** (R17) ve **indirim uyuşmazlığı** (R5) belge içeriğinin doğruluğu açısından risk.
9. **0 TL faturalar**: Ücretsiz siparişler için de fatura kesilip gönderiliyor (`orders.ts:823-826`).
10. **BA/BS CSV** resmi formun eşik ve kapsam kurallarını uygulamıyor (`exports.ts:142-214`); yalnızca ön hazırlık.
11. **e-Fatura "kendi kanal"**: GİB özel entegratör lisansı olmadan canlı gönderim yapılamayacağı kodda da belirtilmiş (`gib-efatura.ts:13-20`); prod'da bu kanal mock'ta bırakılmamalı.

---

## 13. Yeni mühendis için pratik ipuçları

- Lokal: `EINVOICE_PROVIDER` boşsa mock çalışır; Paraşüt'ü denemek için PARASUT_* + `EINVOICE_PROVIDER=parasut` (sandbox hesabı ile). Gerçek GİB portalına `EINVOICE_SANDBOX=true` olmadan `gib` ile **asla** lokalden bağlanmayın (varsayılan canlı).
- Bir faturanın e-belge durumuna bakmak için önce `Invoice.metadata.einvoice` okuyun; `eInvoiceUuid` yalnızca kanal kabulünden sonra set edilir.
- Bir siparişin muhasebe izini `accounting_audit_logs` üzerinde `entityId` (fatura/hakediş/gelir id) veya `entityType='order'` ile takip edin.
- Faturalar sekmesini açmanın **veri değiştirdiğini** unutmayın (R3).
- Test: `npx vitest run lib/accounting`.
