# 02 — BiletFeed Ödeme Sistemi (Bilgi Bankası)

> Kapsam: `main` dalı (HEAD `40a2747`). Tüm `dosya:satır` referansları bu commit'e göredir.
> Kaynak okuması salt-okunur yapıldı; hiçbir ödeme sağlayıcısı çağrılmadı.
> "Doğrulandı" = kod okunarak teyit edildi. "Olası" = kodla tutarlı ama sandbox/canlı ile test edilmedi.

---

## 0. Tek paragrafta sistem

Kullanıcı bilet seçer → `POST /api/orders/checkout` (tek etkinlik) veya `POST /api/orders/cart-checkout` (çok etkinlikli sepet) →
`lib/services/orders.ts#createCheckout` / `lib/services/cart-checkout.ts#createCartCheckout` fiyatı sunucuda yeniden hesaplar,
**`pending` sipariş + `pending` Transaction + koltuk kilidi (SeatHold)** oluşturur, sağlayıcıda ödeme oturumu açar (canlıda iyzico Checkout Form),
kullanıcıyı BiletFeed markalı `/odeme/guvenli/[orderId]?pt=<token>` sayfasına yönlendirir. Kullanıcı kartı iyzico formunda girer;
iyzico tarayıcıyı `POST /api/payments/callback/iyzico`'ya geri gönderir. Callback token ile `checkoutForm.retrieve` yapar,
tutarı doğrular, `fulfillPaidOrder` tek DB transaction'ında bilet üretir, stok düşer, siparişi `paid` yapar; muhasebe/e-posta/bildirim
`after()` ile HTTP cevabından sonra çalışır; tarayıcı `/odeme/basarili?order=…`'a 302 ile gider.
**Webhook yok, PSP ile otomatik mutabakat yok** — her şey tarayıcı callback'ine bağlı.

---

## 1. Mimari

### 1.1 Dosya haritası (`lib/payments/`)

| Dosya | Görev |
|---|---|
| `lib/payments/types.ts` | `PaymentProviderName` (`free|mock|iyzico|paytr|stripe|tosla`) :1-7, `PaymentInitInput` :23-33, `PaymentInitResult` :35-45, `PaymentVerifyResult` :56-64, `PaymentRefundInput/Result` :66-78, **`PaymentProvider` arayüzü** :80-90, `PaymentNotConfiguredError` :92-99 |
| `lib/payments/config.ts` | `PENDING_ORDER_TTL_MINUTES = 15` :3, `getAppBaseUrl()` :5-11, **`getPaymentProviderName()`** :13-28, `getIyzicoBaseUrl()` :31-35, `isMockPaymentAllowed()` :37-45, `assertProductionPaymentConfig()` :48-57 (**hiçbir yerde çağrılmıyor — ölü kod**), `is*Configured()` :59-95 |
| `lib/payments/provider.ts` | Sağlayıcı kayıt tablosu :9-16 (`free` → mock sağlayıcı!), `getPaymentProvider()` :18-29 (prod'da bilinmeyen ad → throw, dev'de mock) |
| `lib/payments/process.ts` | `startPaymentCheckout()` :11-22 (configured değilse throw), `verifyPaymentCallback()` :24-30 |
| `lib/payments/providers/iyzico.ts` | Canlı sağlayıcı. `buildIyzicoCheckoutRequest` :126-200, `mapIyzicoRetrieveToVerify` :202-238, `createCheckoutSession` :247-293, `verifyCallback` :295-324, `refundPayment` :326-402 |
| `lib/payments/providers/tosla.ts` | Pasif/rollback. 3D Host: `createCheckoutSession` :98-172, `verifyCallback` :175-227, hash doğrulama :57-82. **`refundPayment` yok.** |
| `lib/payments/providers/mock.ts` | Dev. `createCheckoutSession` → `/odeme/islem/{orderId}?session=…` :31-39, `verifyCallback` :41-69 |
| `lib/payments/providers/paytr.ts`, `stripe.ts` | Stub — `createCheckoutSession`/`verifyCallback` her zaman throw (paytr :18-29, stripe :18-30) |
| `lib/payments/verify-order-payment.ts` | Callback tutar doğrulaması (sepet grubunda kardeş toplamı) :7-61 |
| `lib/payments/payment-access-token.ts` | Misafir için ödeme sayfası HMAC token'ı :14-48 |
| `lib/payments/iyzico-checkout-cache.ts` | iyzico `token/paymentPageUrl/checkoutFormContent` önbelleği (bellek + opsiyonel Upstash Redis, TTL 15 dk) :21-68 |
| `lib/payments/checkout-basket.ts` | Sepet anahtarı (pending sipariş yeniden kullanımı) :9-20 |
| `lib/payments/payment-audit.ts` | `console.info` JSON audit log (`callback_received/verified/amount_mismatch/fulfilled/failed`) :1-20 — DB'ye yazmaz |
| `lib/payments/tosla-urls.ts` | Tosla URL'leri :1-23 |
| `lib/payments/card-validation.ts` | (Tosla markalı kart formu için istemci doğrulaması) |

### 1.2 Sağlayıcı seçimi

`getPaymentProviderName()` (`lib/payments/config.ts:13-28`):
- `PAYMENT_PROVIDER` env (küçük harfe çevrilir). Geçersiz/boşsa: `NODE_ENV=production` → `iyzico`, aksi halde `mock`.
- Seçim **sipariş oluştururken** yapılır ve `Order.paymentProvider`'a yazılır (`orders.ts:661`, `cart-checkout.ts:223`).
- Callback URL de bu ada göre kurulur: `${base}/api/payments/callback/${providerName}` (`orders.ts:717`, `cart-checkout.ts:299`).
- `isMockPaymentAllowed()` (`config.ts:37-45`): production'da daima `false`; `ENABLE_MOCK_PAYMENTS=false` ise `false`; aksi halde sağlayıcı `mock` ise `true`.

### 1.3 Ortam değişkenleri (yalnız adlar)

| Değişken | Kullanım |
|---|---|
| `PAYMENT_PROVIDER` | Sağlayıcı seçimi (`config.ts:16`) |
| `ENABLE_MOCK_PAYMENTS` | `'false'` ise mock kapalı (`config.ts:41`); prod'da `'true'` ise `assertProductionPaymentConfig` throw eder (ama çağrılmıyor) |
| `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SITE_URL` | Callback/redirect taban URL (`config.ts:5-11`) — **yanlışsa iyzico callback'i yanlış hosta döner** |
| `IYZICO_API_KEY`, `IYZICO_SECRET_KEY`, `IYZICO_BASE_URL` | iyzico (`config.ts:31-35, 59-64`; sandbox: `https://sandbox-api.iyzipay.com`) |
| `TOSLA_CLIENT_ID`, `TOSLA_API_USER`, `TOSLA_STORE_KEY`, `TOSLA_API_BASE_URL`, `TOSLA_3D_HOST_URL`, `TOSLA_PROCESS_CARD_FORM_URL` | Tosla (`config.ts:78-84`, `tosla-urls.ts`) |
| `PAYTR_MERCHANT_ID`, `PAYTR_MERCHANT_KEY`, `PAYTR_MERCHANT_SALT` | PayTR stub (`config.ts:66-72`) |
| `STRIPE_SECRET_KEY` | Stripe stub (`config.ts:74-76`) |
| `TICKET_SECRET_KEY` | Ödeme erişim token'ı HMAC + bilet validation token (`payment-access-token.ts:5`, `lib/tickets/sign.ts`) — prod'da yoksa throw |
| `MOCK_PAYMENT_SECRET` (yoksa `CRON_SECRET`) | Mock callback Bearer auth (`mock.ts:15-17`) |
| `CRON_SECRET` | `/api/cron/expire-orders` yetkisi (`lib/security/cron-auth.ts:4-16`) |
| `UPSTASH_REDIS_REST_URL/TOKEN` veya `KV_REST_API_URL/TOKEN` | iyzico checkout önbelleği (`lib/redis.ts:9-13`) — opsiyonel |
| `PARASUT_PAYMENT_ACCOUNT_ID` | Paraşüt e-fatura tahsilat hesabı (docs) |

---

## 2. Uçtan uca akış

### 2.1 Numaralı adımlar (tek etkinlik, iyzico, ücretli)

1. **Bilet seçimi UI** — `components/tickets/purchase/purchase-checkout-form.tsx` (`fetch('/api/orders/checkout')` :204, `router.push(redirectUrl)` :239; kupon önizleme `/api/coupons/validate` :144). Eski sayfa: `app/(site)/odeme/[slug]/checkout-form.tsx` :186/:227. Koltuklu akış sayfası: `app/(site)/etkinlik/[slug]/bilet/koltuklar/odeme/page.tsx`. Sepet: `components/cart/cart-checkout-form.tsx` :97 → `/api/orders/cart-checkout`.
   Fiyatlar UI'da `getCheckoutTicketTypes` (`orders.ts:436-533`) ile gelir; bu fonksiyon **GET sırasında `ticketType.sold` sayacını canlı sayımla DB'ye yazar** (`orders.ts:496-505`).
2. **Route** — `app/api/orders/checkout/route.ts`: rate limit 15/dk (:22-23), same-origin CSRF (:25-27), oturum **opsiyonel** (:29 — misafir checkout), zod şeması (:10-18; `quantity` 1-10, `ticketTypeIds`/`seatUnitIds` ≤10, `couponCode`, `billing`), `createCheckout` (:41-53). Hata → 400 + ham `err.message` (:58-62).
3. **Kullanıcı çözümleme** — `resolveCheckoutUser` (`orders.ts:138-153`): oturum varsa Firebase UID'den kullanıcı; yoksa `findOrCreateGuestUser` (`lib/services/guest-user.ts:5-40`) — e-posta ile mevcut kullanıcıyı bulur (kayıtlı kullanıcı dahil!) veya `guest-<uuid>` firebaseUid ile yeni kullanıcı açar.
4. **Fiyat hesaplama** — `loadCheckoutContext` (`orders.ts:220-434`), üç dal:
   - **Koltuklu (ticketTypeIds + seatUnitIds)** :245-343 — koltuk/bilet eşlemesi, tekrar koltuk kontrolü, `getSoldAndHeldSeatUnitIds` + `assertSeatAvailableForEvent`, aynı tipte gruplama, kapasite kontrolü :308.
   - **Çoklu tip (ticketTypeIds, koltuksuz)** :345-403 — "BOGO gruplu".
   - **Tek tip + quantity** :406-433 (qty 1..10'a kıstırılır :415).
   - Her dalda tutar `lineSubtotalForQuantity(event, tt, qty)` (`lib/services/event-sale-discount.ts:129-…`): yüzde indirim veya **BOGO** (`bogoPaidQuantity = ceil(qty/2)` :26-30; `sale_campaign_type` ham SQL ile okunur `orders.ts:185-195`). `unitPrice` = satır toplamı/qty ortalaması (yuvarlama!).
   - `assertTicketTypeSellable` (:203-218): davetiye-only tipler ve fiyatı 0 olan tipler (etkinlik ücretsiz değilse) reddedilir.
   - **Komisyon**: `resolveOrganizerCommissionRate(organizer.commissionRate)` → organizatör override'ı yoksa platform varsayılanı (`lib/services/commission.ts:4-9`); `calculateOrderCommission(subtotal, rate)` (:11-13). Komisyon **kupon öncesi subtotal** üzerinden.
5. **Kupon** — `validateCoupon` (`lib/services/coupons.ts:41-…`; `maxUses` kontrolü :66, yüzde :75 / sabit :77). `total = max(0, round(subtotal − discount))` (`orders.ts:589`). Kullanım sayacı **ödeme sonrasında** `after()` içinde artırılır (`orders.ts:1233-1238`, ücretsizde :840-842).
6. **Fatura bilgisi** — ücretliyse `billing` zorunlu, `upsertUserBillingProfile` (`orders.ts:592-599`).
7. **Ücretsiz yol** — `total <= 0 || event.isFree` → `fulfillFreeOrder` (`orders.ts:601-620`, gövde :736-856): tek transaction'da `paid` sipariş (`paymentProvider:'free'`, `paymentId: free_<ts>`), `completed` Transaction, `issueTickets`; `after()` ile muhasebe/e-posta/kupon/bildirim. Yanıt `status:'paid'`, `provider:'free'`; UI doğrudan başarı sayfasına gider.
8. **Pending yeniden kullanımı** — `findReusablePendingCheckout` (`orders.ts:79-136`): aynı kullanıcı+etkinlik+sağlayıcı, `pending`, süresi dolmamış, `paymentSessionId` dolu, sepet grubu olmayan son 8 sipariş içinde `checkoutBasketKey(total, lines)` + koltuk listesi eşleşirse **yeni iyzico initialize atılmaz**, aynı ödeme sayfasına yönlendirilir (:625-639).
9. **Pending sipariş oluşturma** — `prisma.$transaction` (`orders.ts:641-697`): kapasite tekrar kontrol (:642-649, **stok düşülmez/rezerve edilmez**), `Order(status:'pending', expiresAt=now+15dk)` + `OrderItem`'lar (:651-676), `Transaction(status:'pending', amount: subtotal, providerRef: 'seats:A1,A2' veya null)` (:678-687), `createSeatHoldsForOrder` (:689-694; `lib/tickets/seat-hold.ts:25-71` — `@@unique([eventId, seatUnitId])` çakışmasında P2002 → kullanıcı dostu hata).
10. **Sağlayıcı init** — `startPaymentCheckout` (`orders.ts:699-718`). iyzico için `buildIyzicoCheckoutRequest` (`iyzico.ts:126-200`):
    - `conversationId = basketId = orderId`, `price = paidPrice = total`, `currency TRY`, `paymentGroup PRODUCT`, `callbackUrl` (:172-180)
    - **`enabledInstallments: [1]`** — yalnız peşin (:183)
    - `basketItems`: her satır için `price = unitPrice × quantity`, `itemType VIRTUAL`, `category1 'Etkinlik'`; satır toplamı ≠ price ise **son satır yuvarlama farkıyla düzeltilir** (:133-152); satır yoksa tek satır (:154-162)
    - `buyer`: ad/soyad `displayName`'den bölünür (yoksa `Musteri BiletFeed`), `identityNumber '11111111111'` placeholder, sabit adres İstanbul (:16-21, :184-195). **Telefon `createCheckout` tarafından gönderilmiyor** (`orders.ts:703-707`), bu yüzden `gsmNumber` daima `+905000000000`.
    - Yanıttan `token`, `paymentPageUrl`, `checkoutFormContent` alınır ve önbelleğe yazılır (`iyzico.ts:266-285`); `sessionId = token`.
11. `Order.paymentSessionId = token` güncellenir (`orders.ts:720-723`) — **transaction dışında** ayrı sorgu.
12. **Yönlendirme** — iyzico/tosla için `paymentPageRedirectUrl` (`orders.ts:64-77`): `/odeme/guvenli/{orderId}?pt=<access token>` (tosla: `/odeme/kart/...`); mock için `checkoutUrl` (`/odeme/islem/...`).
13. **Ödeme sayfası** — `app/(site)/odeme/guvenli/[orderId]/page.tsx` → `resolveIyzicoPaymentPageAccess` (`lib/services/payment-page.ts:129-196`): oturumlu kullanıcı **veya** geçerli `pt` gerekir (:136-137), sipariş `paid` ise başarıya (:152), `pending` değil/sağlayıcı iyzico değil/session yok/süresi dolmuş → `denied` (:153-159). Önbellekten form HTML'i veya `paymentPageUrl` (yoksa `cpp.iyzipay.com/?token=` / sandbox'ta `sandbox-cpp`) iframe olarak gösterilir (:161-172).
14. **Kullanıcı iyzico'da öder** (3DS dahil). Kart verisi BiletFeed'e gelmez.
15. **Callback** — iyzico tarayıcıyı `POST /api/payments/callback/iyzico` (form-urlencoded `token`) ile döndürür. `app/api/payments/callback/[provider]/route.ts`:
    - sağlayıcı beyaz listesi :32-38, :66-68; mock kapalıysa 403 :70-72
    - `verifyPaymentCallback` → `iyzicoPaymentProvider.verifyCallback` (`iyzico.ts:295-324`): token parse :106-124, `checkoutForm.retrieve` (sunucudan iyzico'ya), `mapIyzicoRetrieveToVerify` (:202-238): `paid = status=success && paymentStatus=SUCCESS && fraudStatus != -1`; `valid` yalnız paid veya `FAILURE` ise; `orderId = conversationId` (yoksa `basketId`, yoksa `paymentSessionId` ile DB'den) ; `amount = paidPrice ?? price`.
    - geçersiz → hata 302 `/odeme/basarisiz` (:79-86)
    - **paid** → `verifyOrderPaymentAmount` (`verify-order-payment.ts:7-61`; ±0.01 tolerans, sepet grubunda kardeş toplamı, para birimi TRY) → uyuşmazsa 302 başarısız (:95-105) **(sipariş pending kalır)**
    - `fulfillPaidOrder` (:107-111) → 302 `/odeme/basarili?order=…` (:119)
    - **failed** → `failPendingOrder` (:123-129) → 302 başarısız
    - exception → `callback_failed` log + 302 `/odeme/basarisiz` (:131-137)
16. **Fulfilment** — `fulfillPaidOrder` (`orders.ts:1059-1303`), tek `prisma.$transaction`:
    1. Tosla kısaltılmış ID desteği: UUID değilse `REPLACE(id,'-','') ILIKE prefix%` ile ilk eşleşme (:1069-1084)
    2. Aynı `paymentId` ile zaten `paid` sipariş varsa idempotent dönüş (+ sepet kardeşlerini tamamla) (:1087-1111)
    3. Sipariş `paid` ise idempotent dönüş (:1119-1125)
    4. `pending` **veya bileti olmayan `cancelled`** kurtarılabilir (süre dolduktan sonra gelen ödeme) (:1128-1133); `cancelled` ve kullanıcının aynı etkinlikte başka `paid` siparişi varsa **onu döndürür** (:1135-1153)
    5. Bilet yoksa her `OrderItem` için `issueTickets`; koltuklar ilk Transaction'ın `providerRef` (`seats:…`) alanından sırayla dağıtılır (:1155-1183)
    6. Sipariş → `paid`, `paymentProvider`, `paymentId`, `paidAt`, `expiresAt=null` (:1185-1195); Transaction'lar `pending|failed → completed`, `providerRef = paymentId` (:1197-1204)
    7. `cartGroupId` varsa `fulfillCartGroupSiblingsInTx` (:1206-1214; gövde :974-1057)
    8. SeatHold'lar silinir (:1216)
17. **`issueTickets`** (`orders.ts:860-971`): atomik stok rezervasyonu `updateMany where sold <= capacity-units → sold += units` (:882-891, başarısızsa "Yeterli bilet kalmadı"); **combo/masa**: `comboIssueTargets` (`lib/tickets/combo-sessions.ts:44-52`) birim başına `seatsPerUnit` kadar QR üretir; combo seri ise koltuk kilidi tüm seanslarda kontrol edilir (:909-937, `assertSeatFreeInTx` `seat-hold.ts:127-163`); her bilet için `newTicketId`, `generateTicketCode`, `validationToken = HMAC(ticketId:eventId)` (`lib/tickets/sign.ts:17-25`), `status 'VALID'` (:944-968).
18. **`after()`** (`orders.ts:1219-1302`, yalnız `alreadyFulfilled=false`): kupon `usedCount++`, uygulama içi bildirim, `processOrderAccounting` (`lib/accounting/fulfillment.ts:17-121`: satış faturası → GİB/Paraşüt → `reconcilePayment` → `scheduleOrganizerPayout` → gelir erteleme → fatura e-postası), bilet satın alma e-postası, sepet kardeşleri için aynısı.
19. **Başarı sayfası** — `app/(site)/odeme/basarili/page.tsx:23-45`: oturum varsa siparişi okur; hâlâ `pending` ise `/odeme/islem/{id}`'ye yönlendirir (o sayfa mock kapalıysa `/yardim`'a atar, `app/(site)/odeme/islem/[orderId]/page.tsx:19-22`).

### 2.2 Sıra diyagramı (mermaid)

```mermaid
sequenceDiagram
  autonumber
  actor U as Kullanıcı (tarayıcı)
  participant UI as purchase-checkout-form.tsx
  participant API as POST /api/orders/checkout
  participant SVC as orders.ts createCheckout
  participant DB as Postgres (Prisma)
  participant IYZ as iyzico API
  participant PAY as /odeme/guvenli/[orderId]
  participant CB as POST /api/payments/callback/iyzico
  participant AFT as after(): muhasebe/e-posta

  U->>UI: bilet/koltuk seç, katılımcı+fatura
  UI->>API: JSON (eventSlug, ticketTypeId(s), seatUnitIds, couponCode, billing)
  API->>SVC: createCheckout()
  SVC->>DB: kullanıcı/misafir, etkinlik, fiyat, kupon, komisyon
  alt total<=0 veya isFree
    SVC->>DB: fulfillFreeOrder (paid + biletler)
    SVC-->>UI: status=paid
  else ücretli
    SVC->>DB: findReusablePendingCheckout
    SVC->>DB: TX: Order(pending,+15dk) + Transaction(pending) + SeatHold
    SVC->>IYZ: checkoutFormInitialize.create (basket, buyer, callbackUrl, installments=[1])
    IYZ-->>SVC: token, paymentPageUrl, checkoutFormContent
    SVC->>DB: order.paymentSessionId = token
    SVC-->>UI: redirectUrl=/odeme/guvenli/{id}?pt=HMAC
  end
  UI->>PAY: router.push
  PAY->>DB: erişim (oturum|pt), pending, süre
  PAY-->>U: iyzico form (iframe / embed)
  U->>IYZ: kart + 3DS
  IYZ-->>U: auto-POST form (token)
  U->>CB: POST token
  CB->>IYZ: checkoutForm.retrieve(token)
  IYZ-->>CB: paymentStatus, paymentId, paidPrice, conversationId
  CB->>DB: verifyOrderPaymentAmount
  CB->>DB: TX fulfillPaidOrder: sold+=, PurchasedTicket(VALID), order=paid, txn=completed, kardeşler, SeatHold sil
  CB-->>U: 302 /odeme/basarili?order=id
  CB--)AFT: fatura, mutabakat, hakediş, gelir erteleme, e-postalar
```

### 2.3 Özel yollar

- **Misafir checkout**: Oturum zorunlu değil (`checkout/route.ts:29`). Misafir kullanıcı e-postayla bulunur/oluşturulur (`guest-user.ts:5-40`). Ödeme sayfasına erişim `pt` token ile (`payment-page.ts:72-74`). Mock ödeme sayfası ve `/api/payments/mock/complete` **oturum ister** (`odeme/islem/[orderId]/page.tsx:24-27`, `mock/complete/route.ts:28-31`) → misafir mock akışı yerelde tamamlanamaz. Başarı sayfası oturumsuzsa sipariş detayını göstermez.
- **Çok etkinlikli sepet** (`lib/services/cart-checkout.ts:50-323`, route `app/api/orders/cart-checkout/route.ts`, rate limit 10/dk): satırlar `eventSlug`'a göre gruplanır (:77-84), her etkinlik için `loadCheckoutContext` (:119-133). **Kupon desteği yok** (`discount: 0` :219). Ücretsizse her etkinlik için `fulfillFreeOrder` + `cartGroupId` sonradan yazılır (:161-189). Ücretliyse tek transaction'da etkinlik başına bir `pending` Order (ortak `cartGroupId`) (:194-266); **tek iyzico oturumu birincil sipariş ID'siyle** açılır, tutar = tüm siparişlerin toplamı (:268-300); `paymentSessionId` tüm gruba yazılır (:302-305). Callback'te `verifyOrderPaymentAmount` kardeş toplamını bekler (`verify-order-payment.ts:41-48`), `fulfillCartGroupSiblingsInTx` kardeşleri `paid` yapar (`orders.ts:974-1057`). `failPendingOrder` tüm gruptaki `pending`'leri iptal eder (`orders.ts:1333-1340`). Not: iyzico ödeme sayfası yalnız birincil siparişin `total`'ını gösterir (`payment-page.ts:182`).
- **Combo / masa-loca biletleri**: `seatsPerUnit` kadar QR (`combo-sessions.ts:44-52`); combo seri biletinde günler check-in ile ayrılır, koltuk tüm seanslarda kilitlenir (`orders.ts:909-937`). Stok **birim** (`units`) olarak düşer (:882-888).
- **Davetiyeler (ödemesiz)**: `lib/services/event-invitations.ts:445-…` — atomik `sold++` (:447-458), `Order(status:'paid', total 0, paymentProvider:'invitation', paymentId: invite_<token>)` (:481-500), `Transaction(completed, provider 'invitation')` (:502-…). Ödeme altyapısına hiç dokunmaz. İadede `providerName === 'invitation'` parasız iptale düşer (`order-refund.ts:132`).

---

## 3. Durum makineleri

Enum'lar: `prisma/schema.prisma` — `OrderStatus` :72-77, `PurchasedTicketStatus` :79-84, `TransactionStatus` :86-91, `PayoutStatus` :148-154, `BankRefundStatus` :157-162, `OrderRefundRequestStatus` :164-170. Model: `Order` :614-660, `SeatHold` :663-678, `PurchasedTicket` :694-…, `Transaction` :847-…, `BankRefundRequest` :1015-1039, `OrderRefundRequest` :1042-1063.

### 3.1 Order

```
            createCheckout/createCartCheckout
   (yok) ───────────────────────────────────► pending ──fulfillPaidOrder──► paid ──processOrderRefund (tüm biletler)──► refunded
     │                                          │  ▲                          │
     │ fulfillFreeOrder / davetiye              │  │ fulfillPaidOrder         └─ processOrderRefund cancelOnly (tüm biletler) ──► cancelled
     └──────────────────────────► paid          │  │ (biletsiz cancelled kurtarma)
                                                ▼  │
                                             cancelled  ◄── failPendingOrder (callback failed / expire cron)
```

| Geçiş | Kim | Yer |
|---|---|---|
| → pending | checkout | `orders.ts:651-676`, `cart-checkout.ts:213-237` |
| → paid (ücretsiz) | checkout | `orders.ts:765-789` |
| → paid (davetiye) | organizatör/admin | `event-invitations.ts:481-500` |
| pending → paid | callback / mock complete | `orders.ts:1185-1195`; kardeşler :1032-1041 |
| cancelled(biletsiz) → paid | geç gelen callback | `orders.ts:1128-1133` |
| pending → cancelled | callback `failed`, expire cron | `orders.ts:1342-1348` |
| paid → cancelled | parasız iptal, kalan bilet 0 | `order-refund.ts:149-154` |
| paid → refunded | iade, kalan bilet 0 | `order-refund.ts:246-255` |
| (PR #16) diğer pending → cancelled | başka siparişi ödendiğinde | `cancelOtherPendingCheckoutsInTx` (yalnız dalda) |

Not: Kısmi iadede sipariş `paid` kalır; `refunded` yalnız tüm aktif biletler bittiğinde.

### 3.2 PurchasedTicket
`VALID` (oluşturma `orders.ts:953`) → `USED` (kapı tarama `lib/services/ticket-validation.ts:447, 513, 526`) ; `VALID|USED` → `CANCELLED` (+`deletedAt`) (parasız iptal `order-refund.ts:134-137`; `ticket-ops.ts:31-34`; davetiye iptali `event-invitations.ts:632`) ; `VALID` → `REFUNDED` (`order-refund.ts:228-231`). USED biletin para iadesi varsayılan kapalı (`order-refund.ts:97-107`).

### 3.3 Transaction
`pending` (checkout `orders.ts:678-687`) → `completed` (fulfil `orders.ts:1197-1204`) | `failed` (`failPendingOrder` :1350-1353) ; `failed` → `completed` (geç gelen başarılı callback, :1198) ; → `refunded` (tam iade `order-refund.ts:251-254`). Ücretsiz/davetiye doğrudan `completed`. Not: `amount` alanı **kupon öncesi `subtotal`** (`orders.ts:682`), tahsil edilen tutar değil.

### 3.4 Diğerleri
- **SeatHold**: checkout'ta oluşturulur, fulfil/fail'de `releaseSeatHoldsForOrders` ile silinir, cron'da süresi dolanlar silinir (`orders.ts:1446-1448`).
- **OrganizerPayout**: `scheduled` (`accounting/commission.ts:48-60`) → `paid` (admin `markPayoutPaid` :72-140) | `cancelled` (iade `cancelPayoutsForOrder` :187-207).
- **BankRefundRequest**: `pending` → `sent` → `completed` | `cancelled` (admin, `lib/services/bank-refund.ts:47-64`, route `app/api/admin/bank-refunds/route.ts`). Durum değişimi **parayı otomatik göndermez** — manuel EFT kaydıdır.
- **OrderRefundRequest**: `pending` → `rejected` | `completed` (iade başarılı) | `approved` (iade denendi ama `ok:false`) (`bank-refund.ts:131-180`).

---

## 4. Ödeme erişim token'ı, ödeme sayfaları, mock

- **Token** (`lib/payments/payment-access-token.ts`): `base64url(orderId:exp) + "." + base64url(HMAC-SHA256(TICKET_SECRET_KEY, payload))`, ömür 15 dk (:14-19). Doğrulama: orderId eşleşmesi, süre, `timingSafeEqual` (:21-48). Prod'da `TICKET_SECRET_KEY` yoksa throw; dev'de sabit `dev-secret-change-in-production` (:4-11). Token yalnız **görüntüleme** yetkisi verir; ödeme durumunu değiştirmez.
- **Sayfalar** (`app/(site)/odeme/`):
  - `guvenli/[orderId]` — iyzico markalı kabuk (`payment-page.ts:129-196`), `guvenli/onizleme` — önizleme.
  - `kart/[orderId]` — Tosla markalı kart formu; form doğrudan Tosla `ProcessCardForm`'a POST eder (`payment-page.ts:79-127`, `tosla-urls.ts:14-18`).
  - `islem/[orderId]` + `mock-payment-client.tsx` — mock simülasyon ("paid"/"failed" butonları → `POST /api/payments/mock/complete` :32-35).
  - `basarili`, `basarisiz`, `[slug]` (eski checkout formu).
- **Mock** (`lib/payments/providers/mock.ts`): `createCheckoutSession` sadece URL döndürür (:31-39). İki tamamlama yolu:
  1. `POST /api/payments/mock/complete` (`app/api/payments/mock/complete/route.ts`): mock izinli + same-origin + oturum + siparişin sahibi + `pending` (:20-45) → `fulfillPaidOrder`/`failPendingOrder`. **Tutar doğrulaması yok.**
  2. `POST /api/payments/callback/mock` JSON `{orderId, status, amount?}`: `MOCK_PAYMENT_SECRET`/`CRON_SECRET` yoksa **kimlik doğrulama yok** (`mock.ts:10-22`, `if (!secret) return true` :18). Prod'da `isMockPaymentAllowed()` false olduğu için kapalı.
- **iyzico önbelleği**: Redis yoksa yalnız süreç belleği → serverless'te farklı instance önbelleği göremeyebilir; bu durumda sayfa `cpp.iyzipay.com/?token=` yedeğini kullanır (`payment-page.ts:162-168`).

---

## 5. İadeler

### 5.1 Akışlar
| Aktör | Giriş noktası | Davranış |
|---|---|---|
| **Kullanıcı** | Self-servis iade endpoint'i **yok**. `app/api/support/route.ts:9` destek talebi kategorisi `refund`. `lib/services/orders.ts:1508-1517` ve `order-refund.ts:303-312` içindeki `requestOrderRefund` hiçbir route'tan çağrılmıyor (grep ile doğrulandı). | Manuel: destek → admin |
| **Organizatör** | `POST /api/organizer/orders/refund` (`app/api/organizer/orders/refund/route.ts`) — CSRF, organizatör oturumu, 20/dk, sipariş organizatörün mü (:40-50) | `cancel_tickets` → **doğrudan** `processOrderRefund({cancelOnly:true})` (parasız iptal) (:52-63); `request_refund` → `OrderRefundRequest(pending)` (:66-78, `bank-refund.ts:66-101`) |
| **Admin (talep onayı)** | `GET/POST /api/admin/refund-requests` (`guardAdminMutation('orders.refund')`) | `reviewOrganizerRefundRequest` (`bank-refund.ts:131-180`) → `processOrderRefund({fallbackBankRefund:true, bankDetails?})` |
| **Admin (doğrudan)** | `POST /api/admin/orders/[orderId]/refund` (:23-…) | `reason, ticketIds, cancelOnly, fallbackBankRefund, bankDetails{accountHolder, iban}`; `needsBankRefund` ise 422 |
| **Admin (banka iadeleri)** | `GET/POST /api/admin/bank-refunds` | `BankRefundRequest` durum güncelleme (`pending|sent|completed|cancelled`) |

### 5.2 `processOrderRefund` (`lib/services/order-refund.ts:60-300`)
1. Sipariş `paid` olmalı (:82-85).
2. Hedef biletler: `ticketIds` verilmişse onlar, yoksa tüm `VALID|USED` (:87-95). Yalnız USED ise para iadesi reddedilir (:97-107).
3. `amountShare = round(order.total × cancelTargets / allActive)` (:118-127).
4. **Parasız iptal** (`cancelOnly`, tutar 0 veya `invitation`): biletler `CANCELLED`+`deletedAt`, stok iadesi (`sold -= n` :33-54), kalan 0 ise sipariş `cancelled` (:132-161). **Muhasebe/hakediş tetiklenmez.**
5. **PSP iadesi**: `free`/`mock` → yalnız lokal (:167-168). Aksi halde sağlayıcının `refundPayment`'ı yoksa (tosla, paytr, stripe) veya `paymentId` yoksa → banka iadesi gerekir (:173-176). iyzico: `refundPayment` (:178-184).
   - iyzico `refundPayment` (`iyzico.ts:326-402`): `paymentSessionId` ile `checkoutForm.retrieve` → **yalnız `paymentItems[0].paymentTransactionId`** (:338-362); yoksa `paymentId` ile (:372-377); `ip: '127.0.0.1'` sabit.
   - Başarısızsa: `fallbackBankRefund` veya `bankDetails` varsa banka iadesine geç, yoksa `ok:false` (:185-194).
6. Banka iadesi gerekiyorsa IBAN+hesap sahibi zorunlu → `BankRefundRequest(pending)` (:203-225).
7. DB transaction: biletler `REFUNDED`, stok iadesi, kalan 0 → sipariş `refunded` + tüm Transaction'lar `refunded` (:227-256).
8. `after()`: tam iadede `processOrderRefundAccounting` (`lib/accounting/refund.ts:12-51`: credit note, e-fatura iptali, **hakediş iptali**, gelir ters kaydı, mutabakat `refunded`); kısmide yalnız `createCreditNoteForRefund`; iade e-postası (:260-284).

---

## 6. Süre aşımı (expiry)

- TTL: `PENDING_ORDER_TTL_MINUTES = 15` (`config.ts:3`); `expiresAt` checkout'ta (`orders.ts:60-62, 662`). SeatHold aynı `expiresAt` (:693).
- Cron: `vercel.json` → `/api/cron/expire-orders` her 15 dk (`*/15 * * * *`). Route `app/api/cron/expire-orders/route.ts:8-15` (`CRON_SECRET` Bearer; dev'de `x-cron-secret` de kabul).
- `expireStalePendingOrders` (`orders.ts:1442-1468`): (1) süresi dolmuş **tüm** SeatHold'ları sil, (2) süresi dolmuş en fazla 100 `pending` siparişi `failPendingOrder` ile `cancelled` yap. PSP'ye durum sorgusu **yapılmaz**.
- Ek: `createSeatHoldsForOrder` süresi dolmuş aynı koltuk kilitlerini anında temizler (`seat-hold.ts:42-48`); `assertSeatFreeInTx` süresi dolmuş kilidi yok sayar (:151-159). Böylece cron gecikse de koltuk serbest kalır.
- Pratikte sipariş 15–30 dk arası `pending` kalabilir; iyzico ödeme sayfası `expiresAt` geçince `denied` döner (`payment-page.ts:157-159`). Geç gelen başarılı callback `cancelled` (biletsiz) siparişi kurtarır (`orders.ts:1128-1133`).
- Stok (non-seat) pending'de **rezerve edilmez**; yalnız fulfil anında `sold` artar (`orders.ts:882-891`). Kapasite kontrolü checkout'ta sadece okuma (`orders.ts:642-649`).

---

## 7. Komisyon ve organizatör hakedişi

- Oran: `Organizer.commissionRate` (null ise `getDefaultCommissionRate()` platform ayarı) — `lib/services/commission.ts:4-9`.
- Tutar: `round(subtotal × rate, 2)` — `lib/services/commission.ts:11-13`; `Order.commission`'a yazılır (`orders.ts:658`, `cart-checkout.ts:220`). `fulfillFreeOrder` komisyon yazmaz (default 0).
- Hakediş (`lib/accounting/commission.ts`):
  - `computePayoutAmounts` (:12-23): `gross = order.total` (tahsil edilen), komisyon kupon oranında ölçeklenir `commission × min(1, total/subtotal)` → indirim organizatörü cezalandırmaz; `net = gross − commission`.
  - `scheduleOrganizerPayout` (:25-70): sipariş başına tek kayıt (idempotent :36-39), `status 'scheduled'`, `scheduledAt = event.endDate`. Çağıran: `processOrderAccounting` (`lib/accounting/fulfillment.ts:83-95`).
  - `markPayoutPaid` (:72-140): admin manuel, `paymentRef` zorunlu, IBAN snapshot.
  - `cancelPayout`/`cancelPayoutsForOrder` (:142-207): tam iade muhasebesinde (`lib/accounting/refund.ts:36`).
- PSP komisyonu organizatör net'inden düşülmez; yalnız `PaymentReconciliation.feeAmount` için **tahmini** oran (`lib/accounting/reconciliation.ts:5-12`: iyzico %2.89).

---

## 8. Bilinen riskler (hepsi kodla doğrulandı; "olası" olanlar belirtildi)

| # | Risk | Kanıt | Etki |
|---|---|---|---|
| R1 | **Çift fulfilment (eşzamanlı callback)** | `fulfillPaidOrder` varsayılan izolasyonda (READ COMMITTED) `findFirst` → `status==='paid'` kontrolü (`orders.ts:1113-1125`) → koşulsuz `order.update` (:1185). Satır kilidi (`SELECT … FOR UPDATE`) veya `updateMany where status='pending'` yok. `paymentId` üzerinde unique kısıt yok (`schema.prisma:625`). `byPayment` kontrolü (:1087-1111) de aynı yarışa açık. | Aynı ödeme için iki kez bilet + iki kez `sold` artışı (tarayıcı çift POST/yenileme, mock complete + callback). |
| R2 | **Webhook / PSP mutabakatı yok** | Callback yalnız tarayıcı yönlendirmesi (`callback/[provider]/route.ts:12-17`); `webhook` geçen tek dosya Stripe stub'ı. `expireStalePendingOrders` PSP sorgulamadan iptal eder (`orders.ts:1442-1468`). `reconcilePayment` `receivedAmount` almadan çağrıldığı için daima `reconciled` (`fulfillment.ts:76-81`, `reconciliation.ts:27-34`). | Kullanıcı ödeyip sekmeyi kapatırsa/ağ koparsa para çekilir, sipariş 15–30 dk sonra `cancelled`, bilet yok; sistem bunu kendiliğinden fark etmez. |
| R3 | **Ödendi-ama-bilet-yok yolları** | (a) R2; (b) stok pending'de rezerve edilmediği için fulfil anında `issueTickets` "Yeterli bilet kalmadı" atar (`orders.ts:889-891`) → TX rollback → catch → 302 başarısız (`route.ts:131-137`), sipariş `pending` kalır, sonra iptal; (c) koltuk çakışması `assertSeatFreeInTx` (`seat-hold.ts:147-162`) aynı sonuç; (d) tutar uyuşmazlığında sipariş fail edilmez, sadece başarısız sayfası (`route.ts:102-105`); (e) `cancelled` siparişe geç ödeme gelirse ve kullanıcının aynı etkinlikte başka `paid` siparişi varsa **diğerinin ID'si döner**, ikinci ödeme kayıtsız kalır (`orders.ts:1135-1153`). Hiçbirinde otomatik iade yok. | Para tahsil, bilet yok, manuel müdahale gerekir. |
| R4 | **İade yarışı** | `processOrderRefund` siparişi kilitsiz okur (`order-refund.ts:65-80`), PSP iadesini **transaction dışında** çağırır (:178), sonra biletleri koşulsuz `REFUNDED` yapar (:228-231 — `where status: 'VALID'` yok). `reviewOrganizerRefundRequest` `pending` kontrolü atomik değil (`bank-refund.ts:139-144` → :169). | Eşzamanlı iki admin isteği → çift PSP iadesi / çift `sold` azaltımı. |
| R5 | **Kısmi iade fazla ödeme** | `amountShare = order.total × cancel / allActive` (`order-refund.ts:118-127`); `allActive` önceki iadelerde `REFUNDED/CANCELLED` olanları dışlar. Örn. 4 bilet/400₺: 1. kısmi iade 100₺, 2. kısmi iade 400×1/3=133.33₺. | Ardışık kısmi iadelerde toplam iade > tahsilat (iyzico reddedebilir — olası). |
| R6 | **iyzico iadesi tek basket item** (olası; GÖREV 02 dalında çok kalemlide istek gönderilmiyor) | `refundPayment` yalnız `paymentItems[0].paymentTransactionId` kullanır (`iyzico.ts:351-357`). iyzico iadesi kalem bazlıdır. | Çok satırlı sepette tam/kısmi iade ilk kalemin tutarını aşarsa başarısız olabilir; sepet grubunda (`cartGroupId`) `paymentSessionId` ortak olduğundan başka etkinliğin kalemi iade edilebilir. Sandbox'ta doğrulanmalı. |
| R7 | **Organizatör parasız iptal** | `cancel_tickets` admin onayı olmadan `cancelOnly:true` çalıştırır (`organizer/orders/refund/route.ts:52-59`); parasız iptal dalı muhasebe/hakediş tetiklemez (`order-refund.ts:132-161`). | Ücretli bileti para iadesiz iptal edebilir; hakediş `scheduled` kalır. |
| R8 | **Tosla hash doğrulaması** (Tosla pasif) | `HashParameters` listesi callback'in kendisinden okunur (`tosla.ts:63-73`); `BankResponseCode/RequestStatus/MdStatus/Amount/echo` alanlarının listede olması zorunlu tutulmaz; karşılaştırma `===` (sabit zamanlı değil) (:81). `orderId` önce `echo`'dan alınır (:217); `Amount` yoksa tutar kontrolü atlanır (`verify-order-payment.ts:13-17`); kısa ID `ILIKE prefix%` ile **ilk eşleşen** siparişe çözülür (`orders.ts:1071-1084`). | Hash'e dahil olmayan alanlar değiştirilebilir (ör. `echo` ile başka siparişe yönlendirme). Tosla'yı açmadan önce zorunlu alan listesi + `timingSafeEqual` eklenmeli. |
| R9 | Mock callback auth | `MOCK_PAYMENT_SECRET`/`CRON_SECRET` yoksa `/api/payments/callback/mock` herkese açık (`mock.ts:18`), tutar opsiyonel. | Yalnız dev/preview (prod'da kapalı). Preview deploy'larda `NODE_ENV=production` olduğundan güvenli; staging'i dev modda açmayın. |
| R10 | Kupon `maxUses` yarışı | Doğrulama checkout'ta (`coupons.ts:66`), artırma ödemeden sonra `after()`'da (`orders.ts:1233-1238`). | Aynı anda çok sayıda pending sipariş limiti aşabilir. |
| R11 | Misafir → kayıtlı hesap | `findOrCreateGuestUser` e-postayla **kayıtlı** kullanıcıyı döndürür (`guest-user.ts:11-26`). | Herkes başka birinin e-postasıyla misafir alışveriş yapıp siparişi o hesaba yazdırabilir (ve displayName yalnız guest'te güncellenir). |
| R12 | Init sonrası hata | Pending sipariş + SeatHold commit edildikten sonra iyzico init başarısızsa (`orders.ts:699`) sipariş session'sız `pending` kalır, koltuk 15 dk kilitli; `findReusablePendingCheckout` `paymentSessionId: {not:null}` filtrelediği için tekrar denemede yeni sipariş açılır. (PR #16 bunu düzeltiyor.) | Geçici koltuk kilidi / yetim pending. |
| R13 | `assertProductionPaymentConfig` ölü kod | Hiçbir yerden çağrılmıyor (grep). | `ENABLE_MOCK_PAYMENTS=true` prod kontrolü fiilen yok (ama `isMockPaymentAllowed` prod'da zaten false). |
| R14 | `Transaction.amount` = subtotal | `orders.ts:682`, `cart-checkout.ts:243` | Kuponlu siparişte Transaction tutarı tahsilattan büyük; raporlamada `Order.total` kullanın. |

---

## 9. Açık dal: `origin/cursor/odeme-econnreset-6551` (PR #16, açık)

PR başlığı: *"fix(checkout): ECONNRESET ham hatasını gizle, kopan bağlantıyı yeniden dene"* — tek commit `fe86a17`.
`git diff main...origin/cursor/odeme-econnreset-6551 --stat`: **18 dosya, +484 / −106**.

| Alan | Değişiklik |
|---|---|
| `lib/http/public-error.ts` (yeni, +138) + test (+95) | `isTransientNetworkError` (ECONNRESET/ECONNREFUSED/ECONNABORTED/ETIMEDOUT… kod + mesaj + `cause` zinciri), `publicApiErrorMessage` (kullanıcıya ham ağ hatası yerine `CHECKOUT_CONNECTION_ERROR`), `withTransientRetry(fn, {retries, delayMs})` |
| `app/api/orders/checkout/route.ts`, `cart-checkout/route.ts`, `app/api/coupons/validate/route.ts` | Hata mesajı `publicApiErrorMessage` ile; geçici ağ hatasında **503** (diğerleri 400) |
| `lib/db/prisma.ts` | `ensureDbConnection` iki kez reconnect+`SELECT 1` dener; yeni `withDbRetry(op)` — geçici hatada reconnect + bir kez tekrar |
| `lib/payments/process.ts` | `startPaymentCheckout` → `withTransientRetry(..., {retries: 2, delayMs: 400})` |
| `lib/payments/providers/iyzico.ts` | `checkoutFormInitialize.create` için 12 sn timeout (`ETIMEDOUT` kodlu hata) |
| `lib/payments/providers/tosla.ts` | `fetch` için `AbortSignal.timeout(15_000)` |
| `lib/services/orders.ts` | (1) `findReusablePendingCheckout` artık `paymentSessionId` null olan pending'leri de bulur; session yoksa **aynı sipariş ID'siyle init yeniden denenir** (R12 düzeltmesi). (2) Pending oluşturma TX'i ve `paymentSessionId` update `withDbRetry` içinde. (3) `fulfillPaidOrder`: `cancelled`+`otherPaid` durumunda `console.error` log (R3e'yi sadece loglar, çözmez). (4) Yeni `cancelOtherPendingCheckoutsInTx`: bir sipariş ödendiğinde aynı kullanıcı+etkinliğin diğer `pending` (sepetsiz) siparişlerini `cancelled`, Transaction'larını `failed` yapar, koltuklarını bırakır. |
| `lib/services/cart-checkout.ts` | TX ve session update `withDbRetry` |
| UI (`purchase-checkout-form.tsx`, `cart-checkout-form.tsx`, `odeme/[slug]/checkout-form.tsx`) + i18n (tr/en/de/ru, +1'er satır) | Bağlantı hatası için yerelleştirilmiş mesaj |

İnceleme notları (olası yan etkiler, doğrulanmadı):
- `withDbRetry($transaction)`: COMMIT başarılı olup yanıt koparsa ikinci deneme **ikinci bir pending sipariş** açabilir.
- `withTransientRetry(createCheckoutSession)`: 12 sn timeout sonrası iyzico tarafında ilk istek başarılı olmuş olabilir → aynı `conversationId` için birden çok token; yalnız sonuncusu saklanır (zararsız, ama log'da karışıklık).
- `cancelOtherPendingCheckoutsInTx` kullanıcı iki sekmede iki farklı pending'i **ikisini de öderse** ikincisini iptal eder; ikinci callback R3e dalına düşer → para tahsil, bilet yok (yalnız log).
- R1/R2/R4/R5 bu PR'da ele alınmıyor.

---

## 10. Yerel test

1. `.env.local` (bkz. `.env.example:98-111`): `PAYMENT_PROVIDER=mock` (dev'de zaten varsayılan), `NEXT_PUBLIC_APP_URL=http://localhost:3000`, `DATABASE_URL`, opsiyonel `TICKET_SECRET_KEY`, `CRON_SECRET`.
2. `npm run dev` (`scripts/dev-start.sh`). **Giriş yapın** (mock sayfası oturum ister).
3. Etkinlik → bilet → checkout → `/odeme/islem/{orderId}` → "Ödemeyi Simüle Et" (paid) veya başarısız.
4. Callback'i doğrudan simüle etmek için (dev, auth secret tanımlı değilse):
   `curl -X POST localhost:3000/api/payments/callback/mock -H 'content-type: application/json' -d '{"orderId":"<uuid>","status":"paid","amount":<total>}'`
   (secret tanımlıysa `-H 'authorization: Bearer <MOCK_PAYMENT_SECRET|CRON_SECRET>'`).
5. Süre aşımı: `curl -H "authorization: Bearer $CRON_SECRET" localhost:3000/api/cron/expire-orders`.
6. **Ortam koruması (GÖREV 01.2):** canlı PSP çağrıları (oturum, callback doğrulama, iade) yalnızca `VERCEL_ENV=production`'da yapılır (`lib/runtime/deployment-env.ts`, `getPaymentProvider` sarmalayıcısı + iyzico `createClient`). Preview ve yerelde `IYZICO_BASE_URL` sandbox değilse istek `BF_LIVE_OPERATION_BLOCKED` ile reddedilir; tosla/paytr/stripe production dışında reddedilir.
   **iyzico sandbox kurulumu (BLOCKED — kullanıcı işlemi):** (1) https://sandbox-merchant.iyzipay.com adresinden ayrı sandbox üye işyeri hesabı açın; (2) sandbox API/secret anahtarlarını alın (canlı anahtarlarla asla aynı değildir); (3) Vercel'de **yalnızca Preview** kapsamında `IYZICO_API_KEY`, `IYZICO_SECRET_KEY` (sandbox) ve `IYZICO_BASE_URL=https://sandbox-api.iyzipay.com` tanımlayın — Preview'daki mevcut (production ile aynı kapsamdaki) iyzico değişkenlerini sandbox değerleriyle değiştirin; production kapsamına dokunmayın; (4) Preview'a izole DB bağlanmadan (`PREVIEW_DB_ISOLATED`) uçtan uca ödeme testi yapılamaz (sipariş yazması engelli); (5) iyzico test kartları resmi dokümandaki listeden kullanılır; gerçek kart kullanılmaz. Anahtarlar sohbete yazılmaz.
7. **iyzico sandbox**: `PAYMENT_PROVIDER=iyzico`, `IYZICO_API_KEY`, `IYZICO_SECRET_KEY` (sandbox anahtarları), `IYZICO_BASE_URL=https://sandbox-api.iyzipay.com`. Callback iyzico'dan tarayıcı ile `NEXT_PUBLIC_APP_URL`'e döndüğü için localhost'ta tarayıcı aynı makinedeyse çalışır; mobil/başka cihaz için tünel URL'si kullanın. Ödeme sayfası `sandbox-cpp.iyzipay.com` yedeğini kullanır (`payment-page.ts:162-164`). Prod anahtarlarını asla yerelde kullanmayın.
8. Birim testleri: `npm test` (vitest) — `lib/payments/providers/iyzico.test.ts` (request builder + retrieve mapping), `lib/payments/checkout-basket.test.ts`, `lib/services/coupons.test.ts`, `lib/services/event-sale-discount-bogo.test.ts`. Ödeme tamamlama/başarısızlık için gerçek DB entegrasyon testi: `lib/services/orders.integration.test.ts` (`npm run test:integration`, yalnızca yerel DB); ortam koruması: `lib/runtime/deployment-env.test.ts`. iyzico sandbox uçtan uca testi **yok** (GÖREV 02 iade/tahsilat testleri sahte PSP ile; bkz. GÖREV 02 bölümü).

### `docs/PAYMENTS-TR.md` doğruluk denetimi

| Doküman iddiası | Durum |
|---|---|
| Akış checkout → pending → `/odeme/guvenli` → callback → paid (:7-14) | Doğru |
| Dev'de `ENABLE_MOCK_PAYMENTS=true` gerekli izlenimi (:20-21) | Gereksiz: yalnız `'false'` kapatır (`config.ts:41`) |
| Mock test adımları (:37-41) | Eksik: oturum açmak şart (`islem/[orderId]/page.tsx:24-27`) |
| "İyzico panelinde callback URL …" (:47) | Yanıltıcı: `callbackUrl` her istekte gönderiliyor (`orders.ts:717`, `iyzico.ts:180`); panel ayarı gerekmez, `NEXT_PUBLIC_APP_URL` doğru olmalı |
| `identityNumber` placeholder, `enabledInstallments: [1]` (:50, :52) | Doğru (`iyzico.ts:17, 183`) |
| Capacitor `allowNavigation: ['*']` (:51) | Doğru (`mobile/payment-allow-navigation.ts:13`) |
| Çift oturum önleme (:53) | Doğru (`orders.ts:79-136, 625-639`) — yalnız tek etkinlikte, sepette yok |
| Tosla kart formu (:65-67) | Doğru; ancak Tosla'da `refundPayment` yok ve R8 riski belgelenmemiş |
| Eksikler | Sepet checkout, iade akışları, expire cron, `TICKET_SECRET_KEY`/`MOCK_PAYMENT_SECRET`/`CRON_SECRET`/Redis, webhook olmadığı, bilinen riskler |

---

## GÖREV 02 — Finansal bütünlük

> Dal `claude/gorev-02-finansal-butunluk`. **Production'a alınmadı**; migration `20261208000000_payment_captures_and_refunds` onay bekliyor. Bu bölüm o dal için geçerlidir.

### Hedef
Tahsil edilmiş hiçbir ödeme sahipsiz kalmaz: ya bilet üretilir, ya iade edilir, ya da admin kuyruğunda görünür bir inceleme kaydı olur.

### Bileşenler
| Dosya | Görev |
|---|---|
| `lib/payments/captures.ts` | `handleVerifiedPayment`: tahsilatı kaydeder (`payment_captures`, `(provider, provider_payment_id)` tekil), `fulfillPaidOrder`'ı çağırır, sonucu tahsilat durumuna eşler. Asla iade başlatmaz |
| `lib/payments/fulfillment-errors.ts` | `FulfillmentError` kodları: `insufficient_stock`, `seat_sold`, `ticket_type_missing`, `order_not_eligible` (kalıcı → `refund_required`); `seat_held` (geçici → `retry_later`); `order_not_found`, `duplicate_capture_for_order` (→ `manual_review`) |
| `lib/payments/refunds.ts` | İade defteri (`payment_refunds`): `openTicketRefund`, `openCaptureRefund`, `executeRefund`, `markStaleRefunds`, `resolveRefundManually`, `handoffToBankRefund` |
| `lib/payments/reconciliation.ts` | `runPaymentReconciliation` — `/api/cron/expire-orders` içinden |
| `lib/services/admin-finance.ts` + `app/api/admin/finance/**` | Admin kuyruğu (İade işlemleri sayfası) |

### Tahsilat durum makinesi (`PaymentCaptureStatus`)
```
captured ──(bilet üretildi)──────────────► fulfilled
   │  ├─(geçici hata, deneme < 5)─► captured (attempts++; PSP tekrarı / cron yeniden dener)
   │  ├─(kalıcı hata veya deneme ≥ 5)─► refund_required ──(iade başarılı)──► refunded
   │  └─(tutar farkı / 2. tahsilat / sipariş yok)─► manual_review ──(admin iade, açık onay)──► refunded
   └───────────────────────────────── refund_required | manual_review ──(admin notu)──► resolved
```
Terminal durumdaki tahsilat için tekrar gelen callback bilet üretmez (idempotent).

### İade durum makinesi (`PaymentRefundStatus`)
```
pending ──(executeRefund: koşullu güncelleme)──► processing ──► succeeded
   │                                                  ├──► failed  (PSP açıkça reddetti / istek hiç gönderilmedi)
   │                                                  └──► unknown (zaman aşımı, ağ hatası, çözümlenemeyen yanıt)
   └─(10 dk gönderilmeden kaldı)─► failed (STALE_PENDING_NOT_SENT)
processing ──(10 dk takılı kaldı)──► unknown
unknown | manual_review ──(admin PSP panelinden doğrular + not)──► succeeded | failed
```
- **Kilit politikası:** sipariş satırı (`FOR UPDATE`) yalnızca iade kaydı açılırken ve biletler sahiplenilirken tutulur; PSP çağrısı kilitsiz ve transaction dışında yapılır.
- **Tutar:** `yakalanan − (başarılı + açık + banka iadesine devredilmiş iadeler + defter dışı eski REFUNDED biletler)`; aşılırsa `amount_exceeds_capture`, sıfırsa `nothing_refundable`. Sipariş başına aynı anda tek açık iade.
- **`unknown` asla otomatik yeniden gönderilmez.** Biletler `REFUNDED` olarak kalır (tekrar iade edilemez).
- `failed` → sahiplenilen biletler `VALID`'e döner (veya banka/EFT iadesine devredilir: `bank_refund_requests.metadata.paymentRefundId`).

### Mutabakat cron'u (`runPaymentReconciliation`)
1. Süresi dolan `pending` siparişler: iptalden önce PSP'ye sorulur (`retrieveCheckoutStatus`, çalıştırma başına en çok 20). Ödenmişse `handleVerifiedPayment` → asla iptal edilmez. PSP sorgusu hata verirse 48 saate kadar iptal edilmez.
2. 2 dakikadan eski `captured` tahsilatlar yeniden denenir (deneme < 5).
3. Takılı iadeler: `processing` > 10 dk → `unknown`; `pending` > 10 dk → `failed`.
4. Otomatik iade: yalnızca `isAutoRefundEnabled()` (production + `AUTO_REFUND_ENABLED=true`), çalıştırma başına en çok 5, yalnızca `refund_required`. **Varsayılan kapalı.**

### iyzico — resmi dokümandan doğrulanan bilgiler (docs.iyzico.com, 2026-12-08)
- **Refund v1** `POST /payment/refund`: `paymentTransactionId` + `price` zorunlu; isteğe bağlı `conversationId`, `ip`, `locale`, `currency`, `reason` (`OTHER`, `FRAUD`, `BUYER_REQUEST`, `DOUBLE_PAYMENT`), `description`. `price` kırılımın `paidPrice`'ını ve kalan iade edilebilir tutarını aşamaz; aynı kırılıma birden fazla kısmi iade yapılabilir. Yanıt: `status, conversationId, paymentId, paymentTransactionId, price, currency, authCode, hostReference, refundHostReference, retryable, signature`.
- **Refund v2** `POST /v2/payment/refund`: `paymentId` ile; kırılımı iyzico seçer; tam/kısmi. Yanıt v1 ile aynı (paymentTransactionId hariç).
- **Cancel** `POST /payment/cancel`: yalnızca aynı gün, kısmi yok. İade 365 gün içinde.
- **İmza:** HMAC-SHA256 (secretKey), hex; alanlar `:` ile birleştirilir (SDK `calculateHmacSHA256Signature`); fiyatlar ardıl sıfırsız (`50.00`→`50`). CheckoutForm sırası: `paymentStatus, paymentId, currency, basketId, conversationId, paidPrice, price, token`. İade sırası: `paymentId, price, currency, conversationId`.
- **Ödeme kırılımları** CheckoutForm/ödeme yanıtında `itemTransactions[]` alanındadır (SDK test verisi ile de doğrulandı). **Production kodu `paymentItems` okuyordu** → v1 iade isteği kırılım numarası taşımıyordu (GÖREV 02.1'de düzeltildi, yayımlanmadı).
- **Raporlama:** `GET /v2/reporting/payment/transactions` (`transactionDate=YYYY-MM-DD`, `page≥1`; yanıt `transactions[]`, `currentPage`, `totalPageCount`; işlem: `transactionType` PAYMENT/REFUND, `transactionDate "YYYY-MM-DD HH:mm:ss"`, `transactionId`, `paymentTxId`, `paymentId`, `conversationId`, `price`, `paidPrice`, `transactionCurrency`, `transactionStatus`, `afterSettlement`, `basketId`). `GET /v2/reporting/payment/details` (`paymentId` veya `paymentConversationId`; `payments[]` → `paymentStatus`, `paymentRefundStatus`, `itemTransactions[].refunds[]` → `refundTxId`, `refundConversationId`, `refundPrice`, `refundStatus`).
- **Dokümanda OLMAYANLAR (varsayım yapılmaz / sandbox'ta doğrulanacak):** `conversationId` ile idempotency garantisi; raporlama saat dilimi; hız sınırı; sayfa boyutu; `transactionStatus`/`paymentStatus`/`refundStatus` sayısal kodlarının anlamı; mutabakat dosyalarının teslim yöntemi.
- **SDK (iyzipay 2.0.71):** `refund.create`, `refundV2.create`, `checkoutForm.retrieve`, `reportingTransactions.retrieve`, `reportingTransactionDetails.retrieve` (yalnızca `paymentConversationId` eşlenir; `paymentId` gönderilmez).

### iyzico iade davranışı (kod)
- `conversationId` = iade kaydı id'si: eşleştirme ve mutabakat referansı; tekrar gönderimin güvenli olduğu varsayılmaz → belirsiz sonuç `unknown`, yeniden gönderilmez.
- Kırılım biliniyorsa (`payment_refund_items`) her kırılım ayrı v1 isteği; bilinmiyorsa (eski sipariş) tek kırılımlı ödemede kırılım sağlayıcıdan sorgulanır; çok kırılımlıda istek gönderilmez (`MULTI_ITEM_V1_UNSUPPORTED`) — bayrak `IYZICO_MULTI_ITEM_REFUND_ENABLED` sandbox sonrası.
- Sonuç sınıflandırması: istisna/zaman aşımı → `unknown`; `failure`+`errorCode` → `failed`; imza tutmazsa (enforce) veya yanıt tutarı istenenden farklıysa → `unknown`.
- Bayraklar (`lib/payments/financial-flags.ts`): `IYZICO_CARD_REFUND_DISABLED`, `CAPTURE_REFUND_ENABLED`, `AUTO_REFUND_ENABLED`, `IYZICO_REFUND_API`+`IYZICO_REFUND_V2_VERIFIED`, `IYZICO_MULTI_ITEM_REFUND_ENABLED`, `IYZICO_SIGNATURE_MODE`, `RECON_CRON_MODE`, `RECONCILIATION_REPAIR_ENABLED`. Hepsinin varsayılanı güvenli taraftadır.

### Admin runbook (İade işlemleri → Finansal inceleme)
| Kayıt | Ne yapılır |
|---|---|
| Tahsilat "Bilet bekliyor" | Genelde PSP tekrarı veya cron çözer. Uzun süre kalırsa "Yeniden dene" |
| Tahsilat "İade gerekli" | Stok/koltuk yok. Müşteriyle iletişim → "İade et" (gerçek kart iadesi; açık onay ister) veya alternatif çözüm sonrası "Not ile kapat" |
| Tahsilat "Manuel inceleme" | Tutar farkı / aynı siparişe ikinci tahsilat. iyzico panelinde ödemeyi kontrol edin; gerekiyorsa "İade et" (ek onay) veya "Not ile kapat" |
| İade "Sonuç belirsiz" | **Yeniden iade göndermeyin.** iyzico panelinde iade var mı bakın → "Sonucu işle": `basarili` (iyzico iade işlem numarası **zorunlu**; stok iade edilir, sipariş güncellenir) veya `basarisiz` (biletler geri açılır; kısmen başarılı kırılım varsa reddedilir) |
| İade "Başarısız" | PSP reddetti; sipariş detayından banka/EFT iadesi başlatılabilir |
| "Ödendi, bilet yok" listesi | Eski (defter öncesi) kayıtlar dahil; otomatik işlem yok, sipariş detayından inceleyin |
Tüm işlemler `orders.refund` izni gerektirir ve `accounting_audit_logs`'a yazılır.

### Testler
`lib/payments/financial.integration.test.ts` (31 senaryo, gerçek PostgreSQL + sahte PSP; `npm run test:integration`), `lib/payments/providers/iyzico-refund.test.ts` (13), `iyzico-signature.test.ts` (imza SDK yardımcısıyla karşılaştırılır), `lib/payments/money.test.ts`, `financial-flags.test.ts`.

## GÖREV 03 — Sağlayıcı mutabakatı (iyzico ↔ yerel defter)

> Dal `claude/dazzling-gates-ob9pb1` (GÖREV 02'ye zincirli). Production'a alınmadı; migration `20261209000000_provider_reconciliation`.

| Dosya | Görev |
|---|---|
| `lib/payments/provider-recon/source.ts` | iyzico raporlama okuması (SDK), zaman aşımı/yeniden deneme/asgari bekleme; kart/IP alanları okunmaz |
| `lib/payments/provider-recon/time.ts` | Europe/Istanbul iş günü, gün aralığı |
| `lib/payments/provider-recon/engine.ts` | `runProviderReconciliation` — kapsamlar: `daily` (son 3 gün + yarım kalmış günler), `range` (≤31 gün), `order`, `payment`, `refund` |
| `lib/payments/provider-recon/findings.ts` | Bulgu durumu (kanıtlı çözüm) ve REPAIR |
| `app/api/cron/provider-reconciliation` | Günlük cron (06:40 İstanbul), `RECON_CRON_MODE` |
| `app/api/admin/finance/reconciliation/**` | Manuel çalıştırma, bulgu işlemleri |

**Akış:** gün için sayfalar çekilir (checkpoint: son başarılı sayfa) → gözlemler `provider_transactions`'a (tekil `provider+type+transactionId`) → ödeme grupları (`paymentId`) tahsilat/siparişle, iade işlemleri `conversationId` (= iade kaydı id'si) ile eşleştirilir → yerel tahsilat/iade o gün sağlayıcıda yoksa bulgu yazmadan önce detay sorgusu (`paymentConversationId` = sipariş id) ile teyit edilir → bulgular parmak iziyle (`provider:type:anahtar`) idempotent yazılır.

**Başarı tanımı:** bütün günlerin bütün sayfaları işlendi VE ertelenmiş teyit yok → `succeeded`; aksi halde `partial` (sonraki çalıştırma aynı çalıştırmayı checkpoint'ten sürdürür; günlük çalıştırma eski yarım günleri de alır).

**Bulgu türleri ve önem:** `provider_payment_without_order`, `lost_callback`, `capture_on_cancelled_order`, `paid_without_tickets`, `duplicate_capture`, `duplicate_payment_link`, `amount_mismatch`, `currency_mismatch`, `local_payment_not_at_provider`, `tickets_unverified_payment`, `refund_at_provider_not_local` (panelden iade/iptal), `refund_local_not_at_provider`, `refund_unknown_confirmed_at_provider`, `refund_failed_locally_at_provider` → kritik; `refund_amount_mismatch`, `refund_unknown_not_at_provider`, `provider_status_unrecognized` → uyarı; `capture_missing` (defter öncesi eski sipariş) → bilgi.

**Modlar:** `dry_run` — bulgu/gözlem yazılmaz (production'da yalnızca çalıştırma geçmişi; Preview'da hiçbir şey). `reconciliation` — kuyruk; sipariş/bilet/iade DEĞİŞMEZ. REPAIR (`RECONCILIATION_REPAIR_ENABLED`) — yalnızca admin'in seçtiği bulgu, işlem anında sağlayıcıdan yeniden doğrulanarak: `confirm_refund_from_provider` (belirsiz iade, tutar tam eşleşirse kanıtla başarılı), `replay_capture_from_provider` (kaybolmuş callback → normal tahsilat akışı). Hiçbir yol iade/iptal isteği göndermez.

**Tekrarlanmayan iş:** taze bekleyen siparişlerin PSP sorgusu `expire-orders` cron'undadır; mutabakat yalnızca süresi 2 saatten fazla geçmiş olanları raporlar.

**Bilinen sınırlamalar:** SDK detay sorgusunda `paymentId` göndermez → siparişe bağlanamayan ödeme için tekil `payment` kapsamı `PAYMENT_NOT_LINKED` döner (günlük liste yine yakalar). Raporlama saat dilimi ve durum kodları doğrulanmadı.

**Testler:** `lib/payments/provider-recon/engine.integration.test.ts` (28, gerçek PostgreSQL + sahte kaynak), `recon-unit.test.ts` (11). Sahte kaynak resmi doküman örneklerinden üretilmiştir; **sandbox doğrulaması değildir**.

## Hızlı referans: "X nerede?"

- Sağlayıcı seçimi → `lib/payments/config.ts:13`
- Fiyat hesabı → `lib/services/orders.ts:220` (`loadCheckoutContext`), BOGO → `lib/services/event-sale-discount.ts:26,129`
- Pending oluşturma → `orders.ts:641`
- iyzico istek gövdesi → `lib/payments/providers/iyzico.ts:126`
- Callback → `app/api/payments/callback/[provider]/route.ts:62`
- Bilet üretimi → `orders.ts:860` (`issueTickets`), fulfil → `orders.ts:1059`
- İade → `lib/services/order-refund.ts:60`
- Expiry → `orders.ts:1442`, `app/api/cron/expire-orders/route.ts`
- Hakediş → `lib/accounting/commission.ts:12,25`, tetik `lib/accounting/fulfillment.ts:83`
