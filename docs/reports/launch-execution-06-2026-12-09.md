# LAUNCH EXECUTION 06 — Rapor (2026-12-09)

Kapsam: L06 talimatı. Yeni denetim, refaktör, tasarım yok. Canlı satış, otomatik iade, otomatik onarım ve gerçek mali belge testi kapalı kaldı. Sır değeri bu raporda yok.

## 1. DB parolası değişti mi?
**Hayır.** Vercel API (`api.vercel.com`) bu oturumun ağ politikasında engelli (proxy 403) ve Neon API anahtarı kimlik doğrulamıyor. Bu nedenle iki rollü plan (yeni `biletfeed_app` rolü → Vercel'e gizli alan olarak yazma → yeni deploy → `neondb_owner` parola rotasyonu) uygulanamadı. MCP ile rol oluşturma/parola sıfırlama araçları parolayı çıktıda gösterdiği için kullanılmadı.

Kısa yol (kullanıcı, ~10 dk):
1. Neon konsolu → `biletfeed` → Roles → `biletfeed_app` oluştur (parolayı yalnızca kopyala).
2. Vercel → Settings → Environment Variables → Production: `DATABASE_URL` = yeni rolün pooler adresi (Sensitive). `DIRECT_URL`/migration bağlantısı `neondb_owner` ile kalır.
3. Bana "rol hazır" yazın → yetkileri (DDL'siz DML) SQL ile ben veririm ve doğrularım → Redeploy → sağlık + kritik akış kontrolü.
4. Ardından Neon konsolunda `neondb_owner` → Reset password; yeni değeri yalnızca Vercel `DIRECT_URL`'e yazın; eski parolanın bağlanamadığını ben doğrularım.
Kesintisiz olmayan tek an: 4. adımda `DIRECT_URL` güncellenip deploy olana kadar migration bağlantısı çalışmaz (uygulama trafiği etkilenmez).

## 2. Eski kimlik bilgisi geçersiz mi?
**Hayır** (1. madde yapılmadı).

## 3. 11 Preview anahtarı temizlendi mi?
**Evet — değer nötrleme ile.** MCP'de ortam değişkeni silme aracı yok. 11 kaydın (9 Paraşüt, 2 iyzico) her biri ID ile düzenlendi: değer `removed-l06-preview-cleanup` yapıldı, hedef yalnızca `preview` kaldı, açıklama notu eklendi. Production kayıtları ayrı ID'lerdedir, dokunulmadı; staging test kimlikleri dokunulmadı.
- iyzico Preview'da artık `sandbox-` önekli olmayan anahtar reddedilir (Release 1), nötr değer de bu nedenle çağrı üretmez.
- **Eski Preview deployment'ları** eski değerleri build anında almış olabilir. Bunlar Vercel Authentication korumalıdır (yalnız ekip). Kayıtların panelden tamamen silinmesi ve canlı iyzico/Paraşüt anahtarlarının ayrıca rotasyonu önerilir. Kötüye kullanım kanıtı yoktur; Preview'da bulunmaları yalnızca risk.

## 4. 3 hotfix production'da mı?
| Sıra | Branch | Main merge | Production deployment | Durum |
|---|---|---|---|---|
| 1 | `fix/launch-05-preview-provider-guards` | `45137d9` | `dpl_2mYr9KvZP5AuFyUoHPjZLmPXk9ZH` | READY, health 200, runtime hatası yok |
| 2 | `fix/launch-04-preview-email-allowlist` | `dc972bb` | `dpl_AyvrAwnWpo2ghQLCLxkfkUe2YdTD` | READY, health 200, runtime hatası yok |
| 3 | `fix/launch-05-city-picker-checkout` | `5028d9b` | `dpl_HCvZhXNDX4vabegza4ENDoVYFcKc` | READY, health 200, runtime hatası yok |

Koşullar: migration yok (prisma diff boş), finansal kural yok, production kod yolları erken çıkar (davranış aynı), tsc + testler + yerel build yeşil, Preview READY. P0 ile çakışma yok: hiçbir branch DB bağlantısına dokunmuyor. Rollback: bir önceki production deployment'ına (Release 1 öncesi `dpl_9nXyHPQcYn8YR548ZThFVm7CoK3x`) doğrudan rollback güvenli; DB kimlik bilgisi henüz değişmedi.

## 5. Checkout popup düzeltildi mi?
**Kod hazır, production'da değil** (onaylı 3 release dışında; ayrı onay gerekir). Release 3 production'da: otomatik şehir penceresinde seçim kullanıcıyı ödeme sayfasından koparmıyor; Focus Mode ise pencerenin hiç açılmamasını sağlar. Branch `fix/launch-06-checkout-focus` (`3a5ad02`), Preview READY (`dpl_CnL2Teah1tfJ25LsuHVwwPdVt5Wr`).
- `isCheckoutFocusPath`: `/etkinlik/*/bilet/**`, `/odeme/**`, `/sepet/**`.
- Bu yollarda şehir seçici otomatik açılmaz, konum izni istenmez, bildirim izni açılırı gösterilmez. Kampanya/uygulama indirme açılırı kodda yok. Çerez bandı yerinde (engelleyici değil, opsiyonel takip onaysız çalışmaz). Şehir yoksa etkinliğin şehri kullanılır; yönlendirme yok. 3DS/PSP koduna dokunulmadı; kart/CVV tarayıcı depolamasına yazılmıyor.
- Test (LOCAL PASS, yerel sunucu + mock sağlayıcı, **cihaz emülasyonu — gerçek cihaz değil**):

| Senaryo | iPhone 13 (WebKit emül.) | Pixel 7 + Instagram UA/referer | Masaüstü Chrome |
|---|---|---|---|
| İlk ziyaret doğrudan link, şehir yok, çerez seçimi yok | Yalnız çerez bandı | Yalnız çerez bandı | Yalnız çerez bandı |
| Gönder butonu bant altında kalıyor mu | Hayır | Hayır | Hayır |
| Çerez seçmeden form doldurma | Geçti | Geçti | Geçti |
| Çerez reddi sonrası açılır pencere | Yok | Yok | Yok |
| Konum izni isteği | 0 | 0 | 0 |
| URL değişti mi / form korundu mu | Hayır / Evet | Hayır (utm korundu) / Evet | Hayır / Evet |
| Opsiyonel takip çerezi | Yok | Yok | Yok |
| Geri gezinme | Ödeme sayfası, açılır yok | — | — |
| `/odeme/basarili`, `/odeme/basarisiz` | Açılır yok | Açılır yok | Açılır yok |
| Sayfa JS hatası | 0 | 0 | 0 |

L05'ten (aynı form, LOCAL PASS): bireysel↔kurumsal fatura geçişi, geçersiz kupon mesajı, tekrar gönderimde aynı `orderId`. Gerçek iOS Safari / Android Chrome cihaz testi yapılmadı.

## 6. Firebase staging izolasyonu doğrulandı mı?
**Kısmen.**
- Tarayıcı bundle kanıtı: staging deployment'ında `/_next/static/chunks/3601-*.js` (AuthProvider, `initializeApp`) yapılandırması `projectId: "biletfeed-staging"`, `authDomain: "biletfeed-staging.firebaseapp.com"`, `storageBucket: "biletfeed-staging.firebasestorage.app"`, `messagingSenderId: "457142605653"`. Taranan 8 chunk'ta production izi yok (25 chunk'ın 17'si taranmadı; yapılandırmayı tek modül veriyor).
- Alan adı sahipliği: `biletfeed-git-staging-launch-03-shenteam1.vercel.app` Vercel deployment kaydında bizim alias'ımız.
- Admin SDK: staging'de servis hesabı yok → `getAdminProjectId()` null → yazma kapalı. Karma yapılandırma (istemci ≠ Admin projesi) artık production'daki kodla da reddediliyor (Release 1).
- **Yapılmadı:** Authorized Domains'e alias ekleme (MCP aracı yok, `identitytoolkit.googleapis.com` erişimi yok). Kullanıcı: Firebase Console → `biletfeed-staging` → Authentication → Settings → Authorized domains → Add domain.

## 7. Gerçek Google ve e-posta girişi test edildi mi?
**Hayır.** Authorized domain eksik, bu oturumun tarayıcısı `*.vercel.app`'e erişemiyor ve Google girişi gerçek kullanıcı ister. Apple girişi **doğrulanmadı**.

## 8. Resend ve Paraşüt
- Resend: staging anahtarı ve tam alıcı adresleri bekleniyor. Gönderim yapılmadı. Kod tarafı production'da: Preview'da yalnız tam adres listesi, push ayrı bayrak.
- Paraşüt: test şirketi onayı bekleniyor. Canlı şirkete test faturası kesilmedi, production-only koruma gevşetilmedi.

## 9. iyzico sandbox
Başlatılmadı (talimat gereği en son). 0/16.

## 10. G02/G03 final koşulları
G02 production: P0 rotasyonu + sandbox 16 senaryo kanıtı + migration onayı gerekiyor. G03 ayrı release, dry-run. Değişiklik yok.

## 11. Tarihsel hakediş listesi
Liste: `docs/reports/l06-historical-payouts-review-2026-12-09.csv` (28 kayıt; organizatör, etkinlik, sipariş, tarih, brüt/komisyon/net, ödeme ve fatura durumu, sağlayıcı ref, havale doğrulama). Production'da salt okunur sorgu; hiçbir kayıt değiştirilmedi.

| Grup | Adet | Net (TL) |
|---|---|---|
| scheduled, sipariş paid, iyzico | 15 | 50.277,00 |
| scheduled, sipariş paid, Tosla | 11 | 14.282,70 |
| scheduled, **sipariş cancelled**, iyzico | 1 | 2.632,00 |
| **scheduled toplam (admin özetindeki rakam)** | **27** | **67.191,70** |
| cancelled (sipariş refunded, credit_note var) | 1 | 1.504,00 |

- **2.632 TL, 67.191,70 TL'ye dahildir.** Admin özeti (`getAccountingSummary`) `pending`+`scheduled` hakedişleri sipariş durumuna bakmadan topluyor. Ödenmiş siparişlerin gerçek bekleyen toplamı 26 kayıt / 64.559,70 TL.
- Hiçbir hakedişte `paid_at`/`payment_ref` yok → havale doğrulaması yapılamaz; banka dökümüyle elle eşleştirme gerekir.
- 9 Tosla hakedişinin siparişi `paid` ama aktif faturası yok (fatura iptal). 4'ü 1 TL test siparişi görünümünde.
- Ödendi/iptal/borç işaretlemesi yapılmadı.

## 12. 20 kriter
| # | Kriter | L06 durumu |
|---|---|---|
| 1 | Production kararlı, migration geçmişi temiz | PRODUCTION VERIFIED (3 release sonrası health 200) |
| 2 | Auth çıkış/no-store/cache izolasyonu | PRODUCTION VERIFIED |
| 3 | Gerçek sağlayıcı auth, iOS | BLOCKED |
| 4 | G02 production | BLOCKED |
| 5 | G03 | BLOCKED |
| 6 | iyzico Sandbox 16 senaryo | BLOCKED (0/16) |
| 7 | Neon staging | STAGING PASS |
| 8 | Finansal migration'lar PG18 | STAGING PASS |
| 9 | Restore testi | STAGING PASS |
| 10 | Sipariş → bilet → muhasebe | LOCAL PASS |
| 11–13 | QR | LOCAL PASS (gerçek cihaz BLOCKED) |
| 14 | e-Fatura test ortamı | BLOCKED (Preview canlı Paraşüt değerleri nötrlendi) |
| 15 | E-posta akışları | PARTIAL (allowlist production'da, gerçek gönderim yok) |
| 16 | Yasal sayfalar | PARTIAL (kısmi; tam sayılmadı, MERSİS uydurulmadı) |
| 17 | Müşteri iletişim kanalı | PRODUCTION VERIFIED |
| 18 | İptal sonrası iade/bildirim | PARTIAL |
| 19 | Uçtan uca staging kabulü | BLOCKED |
| 20 | Rollback planı | PASS |

## 13. GO / NO-GO
**NO-GO.** Bloklayıcılar: P0 DB rotasyonu, iyzico sandbox (0/16), G02 production, Paraşüt test şirketi, gerçek auth testleri, uçtan uca kabul, tarihsel hakediş mutabakatı (banka dökümü). Canlı satış kapalı.

### Kullanıcıdan beklenenler
1. Neon: `biletfeed_app` rolü + Vercel `DATABASE_URL` (madde 1).
2. Firebase Console: staging Authorized domain ekleme (madde 6).
3. Resend staging anahtarı + tam test adresleri.
4. Paraşüt test şirketi.
5. Pilot organizatör: panelden şirket/fatura profili ve IBAN (`/organizasyon`), gerçek belgelerle; doğrulama admin tarafından elle.
6. Checkout Focus Mode production onayı.
7. (Önerilir) Vercel panelinden 11 nötr Preview kaydının silinmesi ve canlı iyzico/Paraşüt anahtar rotasyonu.
8. En son: iyzico sandbox anahtarları.
