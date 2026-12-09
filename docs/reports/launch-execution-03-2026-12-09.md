# LAUNCH EXECUTION 03 — 09.12.2026

Etiketler: LOCAL PASS / STAGING PASS / PROVIDER PASS / PRODUCTION VERIFIED / PARTIAL / BLOCKED / FAIL.
Mock sonuçları sağlayıcı doğrulaması sayılmaz.

## 1. 20 kriter durumu

| # | Kriter | Durum | Kanıt / not |
|---|---|---|---|
| 1 | Production kararlı, migration geçmişi temiz | PRODUCTION VERIFIED | `f74feb2` READY; L03'te migration eklenmedi |
| 2 | Auth çıkış/no-store/cache izolasyonu | PRODUCTION VERIFIED | `de51a11` (L02) |
| 3 | Gerçek sağlayıcı auth S1–S8, iOS | BLOCKED | Bağlı bilgisayar/gerçek cihaz yok |
| 4 | Ödeme bütünlüğü (G02) production | BLOCKED | Staging + sandbox + restore önkoşulu; migration onayı yok |
| 5 | Sağlayıcı mutabakatı (G03) | BLOCKED | G02'ye bağlı, ayrı dry-run release |
| 6 | iyzico Sandbox 16 senaryo | BLOCKED | Preview `IYZICO_BASE_URL` değeri okunamaz (sır); izole staging DB yok |
| 7 | Neon schema-only staging | BLOCKED | Neon API anahtarı "not authenticated"; Neon MCP OAuth bekliyor |
| 8 | Finansal migration'lar PG18'de | LOCAL PASS | L02: G02+G03, drift 0, 108/108 |
| 9 | Restore testi | BLOCKED | Neon erişimi |
| 10 | Sipariş → bilet → muhasebe | LOCAL PASS | L03 UI: mock sipariş → 1 VALID bilet → mutabakat `reconciled` (`providerVerified:false`) → hakediş ₺94 `scheduled` |
| 11 | QR eşzamanlı tek giriş | LOCAL PASS | L02 Chromium E2E |
| 12 | QR yetkisiz/yanlış etkinlik/iptal/iade | LOCAL PASS | L02 Chromium E2E |
| 13 | QR ağ kesintisi | LOCAL PASS | Sahte ağ; gerçek cihaz değil |
| 14 | e-Fatura/e-Arşiv test ortamı | BLOCKED | Paraşüt test şirketi yok (bkz. bölüm 6) |
| 15 | E-posta akışları | BLOCKED | Preview e-posta göndermez; staging'de `RESEND_*` yok |
| 16 | Yasal sayfalar | PARTIAL | MERSİS eksik — uydurulmadı |
| 17 | Müşteri iletişim kanalı | **FAIL (production)** → düzeltme hazır | `destek-talebi` production'da açılışta çöküyor (aşağıda) |
| 18 | İptal sonrası iade/bildirim | PRODUCTION VERIFIED (kod) | `fix/launch-02-operations` release'i; otomatik iade kapalı |
| 19 | Uçtan uca staging kabulü | BLOCKED | 6, 7, 14'e bağlı |
| 20 | Rollback planı | PASS | Hedef: mevcut `f74feb2` deploy'u (düzeltme release'i sonrası) |

## 2. Tamamlanan gerçek işlemler

- FAZ 01: `fix/launch-02-operations` ve `fix/launch-02-accounting-estimate` ayrı ayrı main'e alındı, production READY ve doğrulandı (migration yok).
- FAZ 05: `TICKET_SECRET_KEY` salt okunur yoklama: Production'da **var**, Preview'da **yok**, Development bilinmiyor. Değer görüntülenmedi; anahtar değiştirilmedi.
- FAZ 06 (yerel izole build + Firebase Auth Emulator, `PAYMENT_PROVIDER=mock`): organizatör kaydı → işletme/fatura profili → etkinlik + bilet türü (fiyat/kapasite) → admin onayı → yayın → alıcı ödeme sayfası → sipariş → bilet → organizatör Siparişler/Biletler/Etkinlikler (1/50) → admin Siparişler → admin Muhasebe ("Tahmini net tahsilat" etiketi, %6 hizmet bedeli, KDV ayrıştırma) → hakediş ₺94 `scheduled`. Tümü **LOCAL PASS (mock)**.
  - Not: mock tahsilat, `next start` ortamında mock ödeme sayfası bilinçli olarak kapalı olduğundan `fulfillPaidOrder` + `processOrderAccounting` ile yerel DB'de tamamlandı.
- **Bulunan production hatası:** `PrismaClient is unable to run in this browser environment`.
  - Production'da `destek.biletfeed.com/destek-talebi` Chromium'da "Bir şeyler ters gitti" gösteriyor (doğrulandı).
  - Aynı tip import bilet ödeme sayfalarında da var (`checkout-billing` → `organizer-billing` → Prisma); yerel main build'inde ödeme sayfası aynı hatayla çöktü.
  - Kaynak: `3f503ae` (05.09.2026).
- Düzeltme: `fix/launch-03-checkout-client-bundle` (`702f8a7`, migration yok).
  - `validateTaxNumber` ve `SUPPORT_SUBJECTS` bağımlılıksız modüllere taşındı.
  - Regresyon testi eklendi: eski kodda FAIL, yenisinde PASS.
  - tsc temiz, 519 test geçti, build başarılı; istemci chunk'larında Prisma 0.
  - Preview `dpl_2SA8aDzT375dnr2L4Lck6akpxwBX` READY; Prisma içeren chunk Preview'da yok. Tarayıcıyla açılamadı: ağ proxy'si `*.vercel.app` adresine izin vermiyor.
  - Yerel build'de ödeme sayfası çökmeden açıldı ve sipariş oluştu.

## 3. Production release'leri

| Commit | İçerik | Durum |
|---|---|---|
| ops merge | `fix/launch-02-operations` | Production READY |
| `f74feb2` | `fix/launch-02-accounting-estimate` | Production READY (güncel) |
| `702f8a7` | Ödeme/destek istemci Prisma düzeltmesi | **Onay bekliyor** — Preview READY |

## 4. Gerekli kullanıcı onayları

1. `fix/launch-03-checkout-client-bundle` production release'i. Kriter 17'yi düzeltir ve ödeme sayfasının açılması için önkoşul. Migration yok; geri dönüş `f74feb2` deploy'u.
2. G02 migration onay paketi — staging, sandbox ve restore doğrulandıktan sonra (henüz değil).

## 5. Kalan engeller ve kullanıcı işlem listesi

| # | Konsol | İşlem | Yetki | Maliyet | Güvenlik riski | Açtığı kriterler |
|---|---|---|---|---|---|---|
| A | Claude → bu oturumun ortam ayarları (Network secrets) / Neon Console → API keys | Kayıtlı Neon anahtarını kontrol et (geçerli, org/proje kapsamlı); gerekirse yenisini ekle. Alternatif: claude.ai bağlayıcı ayarlarından Neon MCP'yi yetkilendir | Neon proje yöneticisi | Schema-only branch: Launch planında ek ücret beklenmez; compute süresi kullanıma dahil, aşım olursa önce bildirilir | Anahtar tüm projeye erişir; salt-okunur işlemle başlanacak | 4, 5, 7, 9, 19 |
| B | Vercel → Project → Environment Variables (Preview, branch: `staging/launch-03`) | `DATABASE_URL` (Neon schema-only branch), `PREVIEW_DB_ISOLATED=true`, ayrı `TICKET_SECRET_KEY` | Vercel proje yöneticisi | 0 | Production URL'si yanlışlıkla girilirse prod'a yazma riski → branch'e özel kapsam | 6, 15, 19 |
| C | iyzico Sandbox merchant paneli + Vercel (aynı branch kapsamı) | Sandbox API/secret anahtarı ve `IYZICO_BASE_URL=https://sandbox-api.iyzipay.com` | iyzico hesap sahibi | 0 | Canlı anahtar girilirse kod Preview'da sandbox dışı çağrıyı reddeder (`assertPaymentCallAllowed`) | 6, 4, 5, 19 |
| D | Paraşüt | Test/demo şirketi açılması veya mevcut hesapta test şirketi; kimlik bilgileri yalnızca staging branch kapsamına | Paraşüt hesap sahibi | Paraşüt paketine bağlı — **satın alma yapılmayacak**, önce bilgi | Canlı şirkete fatura düşme riski → yalnızca test şirketi | 14, 19 |
| E | Şirket evrakı | Doğrulanmış MERSİS numarası (ticaret sicil gazetesi / MERSİS) | Şirket yetkilisi | 0 | Yok | 16 |
| F | Claude masaüstü uygulaması (Remote Control) veya gerçek iOS/Android cihaz | Bilgisayar/tarayıcı bağla; gerçek cihazda QR tarama | — | 0 | Kişisel oturumlar görünür olabilir | 3, 13 (gerçek cihaz) |
| G | Mali müşavir | Ekteki karar notunu yanıtla | — | — | — | 14, muhasebe |

Hangi oturum bağlanabilir: bu bulut oturumu (A'daki anahtar düzelince Neon REST/psql; B/C değişkenleri girilince staging Preview). Neon MCP yalnızca claude.ai bağlayıcı yetkilendirmesinden sonra.

## 6. e-Fatura durum tablosu

| Sağlayıcı | Hesap durumu | Test ortamı | Eksik yetki |
|---|---|---|---|
| Paraşüt (e-Arşiv/e-Fatura, `EINVOICE_PROVIDER`) | `PARASUT_*` değişkenleri Production **ve** Preview'da tanımlı (değerler okunmadı); canlı kesim kodda yalnızca Production'da (`isLiveInvoicingAllowed`) | Yok — Preview'daki kimliğin test şirketi mi canlı şirket mi olduğu bilinmiyor | Test şirketi + staging kapsamlı kimlik (D) |
| GİB doğrudan e-Fatura (`EINVOICE_EFATURA_*`) | `EINVOICE_EFATURA_ENABLED` / `_MOCK` iki ortamda da tanımlı | Mock bayrağı mevcut (mock ≠ sağlayıcı doğrulaması) | Entegratör/GİB test hesabı |

Doğrulanması gerekenler (açılınca): bireysel ve kurumsal fatura, sipariş/fatura tutar eşliği, çift fatura engeli, iade/iptal ilişkisi, muhasebe kayıtları, organizatör hakedişleri, gerçek PSP kesintisi. Vergi kuralı değiştirilmedi, gerçek mali belge oluşturulmadı.

## 7. Bu oturumda yapılmayanlar (kural gereği)

Production migration, Neon branch/restore, canlı anahtar kullanımı, gerçek tahsilat, toplu haber değişikliği, Storage token iptali, komisyon oranı değişikliği, mevcut organizatörlerin otomatik doğrulanması. FAZ 08 A/B/C hash'leri: admin/DB erişimi olmadan BLOCKED.
