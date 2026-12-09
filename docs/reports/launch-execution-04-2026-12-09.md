# LAUNCH EXECUTION 04 — Altyapı bağlantısı ve ticari aktivasyon (09.12.2026)

Durum etiketleri: LOCAL PASS / STAGING PASS / PROVIDER PASS / PRODUCTION VERIFIED / PARTIAL / BLOCKED / FAIL.
Production'a alınmış **kod** ile production'da işlevsel olarak **doğrulanmış operasyon** ayrı yazılmıştır.
Raporda sır değeri yoktur; yalnızca değişken adları geçer.

## 1. Tamamlanan yeni işler

| İş | Sonuç | Kanıt |
|---|---|---|
| Ödeme/destek hotfix release | Production'da | §2 |
| Neon MCP OAuth | Çalışıyor (ADMIN) | Proje `wandering-cake-65664818`, production branch `br-flat-mud-asoz5fcu` |
| Production şema + migration geçmişi (salt okunur) | Doğrulandı | 39 satır: 38 `applied`, 1 Temmuz'da rolled-back sonra uygulanmış deneme. Main'de 38 migration; checksum'lar eşleşiyor, **istisna**: `20260701180000_event_feed_ecosystem` (prod `632b07aa…` ≠ repo `4da1772a…`; dosyanın tek git commit'i var, sonraki migration'lar sorunsuz → engel değil, not edildi) |
| Schema-only staging | Oluşturuldu (onaylı, ~$1) | `staging-launch-03` = `br-solitary-cake-asvtjyfn`, endpoint `ep-rough-brook-as702uwv`, 0,25–1 CU, 300 sn askıya alma. 67 tablo, **0 veri satırı**; yalnızca kişisel veri içermeyen 39 `_prisma_migrations` meta satırı kopyalandı |
| G02 → G03 staging migration | STAGING PASS | G02 20 ifade, G03 28 ifade, her biri tek transaction; `_prisma_migrations` checksum'ları dosya sha256 ile aynı (G02 `af9f5851…`, G03 `e166ea0c…`). Production'a göre fark tamamen eklemeli: 7 enum, 8 tablo, indeks, FK |
| Restore noktaları + kurtarma testi | STAGING PASS | Production'da snapshot yok; PITR geçmişi 7 gün. Onaylı geçici PITR branch (`br-wild-voice-asra3c52`, 12:09:52Z): tüm sayımlar production ile birebir aynı (migration 39, kullanıcı 4447, organizatör 26, etkinlik 134, sipariş 8514, ödenmiş 8149, bilet 12087). Branch test sonrası silindi |
| Staging şifresi | Döndürüldü (yalnız staging) | **Güvenlik bulgusu:** Neon branch-create API yanıtı rol şifresini döndürdü; bu değer **production `neondb_owner` şifresiyle aynıydı**. Staging rolü sıfırlandı. Production şifresine dokunulmadı → kullanıcı işlemi (§5) |
| Vercel staging branch | `staging/launch-03` | Main `bfdd394` + `4aa6007`. Yalnızca bu branch'e özel 5 değişken: `DATABASE_URL` (sensitive, staging), `PREVIEW_DB_ISOLATED=true`, `TICKET_SECRET_KEY` (sensitive, yeni ve staging'e özel), `IYZICO_BASE_URL=https://sandbox-api.iyzipay.com`, `EINVOICE_ENABLED=false`. Production değişkenlerine dokunulmadı |
| `PREVIEW_DB_ISOLATED` önkoşulu | Doğrulandı | Staging host `ep-rough-brook` ≠ production `ep-proud-wind-asr5k41d` (L05 düzeltmesi: önceki sürümde geçici MCP compute adı yazılmıştı). Uygulamanın staging DB'ye bağlandığı ölçüldü: bir istek sırasında staging `pg_stat_database.xact_commit` 952 → 977 |
| Staging deployment | READY | `dpl_7Z6H4tdQ4BGDRxKbcrgwWNQG3EKm` (`4aa6007`); `/api/health/ready` → `ready`, `environment: preview` |
| Ödeme sayfası (staging) | STAGING PASS (SSR) | Staging DB'ye etiketli test verisi eklendi (yalnızca staging): "STAGING TEST Konser", 100 TL "Genel Giriş". `/etkinlik/staging-test-konser/bilet/…/odeme` → HTTP 200; başlık, bilet türü, tutar ve VKN/TCKN alanı render edildi; `PrismaClient` / "Application error" yok. Staging'de gerçek tarayıcıyla hydration testi **BLOCKED** (ajan proxy'si Chromium'un `*.vercel.app` erişimini engelliyor). İstemci paketi güvenliği production'da chunk düzeyinde ve `client-bundle-safety` testiyle doğrulandı |
| Paraşüt Preview riski | Kod düzeyinde kapalı | `guardLiveInvoicing` (`lib/accounting/einvoice/provider.ts`) production dışında Paraşüt sağlayıcısını **oluşturmadan** `null` döndürür; Paraşüt modüllerine başka çağrı yolu yok → Preview cari/ürün/fatura isteği gönderemez. Staging'de ek olarak `EINVOICE_ENABLED=false`. Kalan risk: genel Preview kapsamında hâlâ `PARASUT_*` anahtarları var (gerçek şirket olabilir) → §5 |
| Resend staging alıcı listesi | Branch `fix/launch-04-preview-email-allowlist` (`4aa6007`), staging'de | Preview genel engeli **korundu**. `PREVIEW_OUTBOUND_MESSAGES=true` olsa bile e-posta yalnızca `PREVIEW_EMAIL_ALLOWLIST` (tam adres veya `@alan`) alıcılarına gider; liste boşsa hiç gönderilmez; çoklu alıcıda biri listede değilse tamamı reddedilir. Push için ayrıca `PREVIEW_PUSH_MESSAGES=true` gerekir. Production davranışı değişmez. tsc temiz; 526 test geçti (519 + 7 yeni). **Henüz main'de değil** — release ayrı onayınıza bağlı |
| 106 TL / 100 TL hakediş farkı | Açıklandı | §6 |

## 2. Production release'leri

| Release | Commit | Deployment | Doğrulama |
|---|---|---|---|
| `fix/launch-03-checkout-client-bundle` | merge `bfdd394` (fix `702f8a7`) | `dpl_9nXyHPQcYn8YR548ZThFVm7CoK3x` READY | Koşullar: migration yok, finansal kural değişmedi, istemci bundle'ında Prisma yok, 519 test, main uyumlu, build ve Preview READY. Gerçek Chromium ile `destek.biletfeed.com/destek-talebi` → HTTP 200, 0 page error, anonim kullanıcıya giriş CTA'sı (form girişle açılıyor, beklenen davranış). Konsolda beklenen 401'ler ve `/cerezler` CSP prefetch uyarısı (değişmedi, küçük) |

- Rollback hedefi: `dpl_4MefCxH4bLoy8SXFzC2sNQzD7yuM` (`f74feb2`).
- Production ödeme sayfası: **doğrulanamadı.** Production'da 110 yayınlanmış etkinlik var, hepsi geçmiş tarihli; geçmiş etkinliğin ödeme URL'si 404 dönüyor. Kural gereği production'a sahte etkinlik eklenmedi; doğrulama staging'de yapıldı (§1).
- Bu turda başka production release'i yok. Canlı satış kapalı.

## 3. Gerçek servis bağlantı sonuçları

| Servis | Durum | Ayrıntı |
|---|---|---|
| Neon | **Bağlı** (MCP OAuth) | Salt okunur doğrulama, staging branch, PITR testi tamam. Container'dan doğrudan TCP yok; SQL MCP üzerinden |
| Vercel | **Bağlı** | Branch'e özel değişkenler tanımlı. Liste API'si 100 kayıtta kesiliyor; genel Preview listesinin tamamı okunamıyor |
| iyzico Sandbox | **BLOCKED** | Base URL staging'e yazıldı. Staging için sandbox `IYZICO_API_KEY` / `IYZICO_SECRET_KEY` yok. Genel Preview anahtarları sandbox'ta geçersiz olur; `assertPaymentCallAllowed` canlı uca çağrıyı zaten engeller. Gerçek sandbox referansıyla senaryo: **0/16** |
| Paraşüt | **BLOCKED** | Test/demo şirketi tespit edilemedi (hesap konsoluna erişimim yok). Preview ve staging kodda Paraşüt'e çağrı yapamaz. Staging'de test faturası için hem test şirketi kimliği hem de kodda staging istisnası gerekir (yapılmadı; onay ister) |
| Resend | **Kod hazır, gönderim yok** | Staging için `RESEND_API_KEY`, doğrulanmış gönderen alanı ve `PREVIEW_EMAIL_ALLOWLIST` tanımlı değil |
| Firebase Auth | **PARTIAL** | Preview ve staging **production Firebase projesini** kullanıyor: staging'de kayıt olunursa production Auth'ta gerçek kullanıcı oluşur. Storage yüklemeleri de production bucket'a gider. Kodda Preview koruması yok |
| Firebase e-postaları ↔ Resend | Ayrım | Firebase: şifre sıfırlama, e-posta doğrulama. Resend: sipariş onayı, bilet teslimi, iptal, erteleme, destek talebi |
| Gerçek mobil cihaz / QR | **BLOCKED** | Bağlı cihaz yok |

## 4. 20 kabul kriterinin güncel durumu

| # | Kriter | Durum | Not |
|---|---|---|---|
| 1 | Production kararlı, migration geçmişi temiz | PRODUCTION VERIFIED | `bfdd394` READY; 39 satır doğrulandı; tek checksum notu (event_feed_ecosystem), engel değil |
| 2 | Auth çıkış/no-store/cache izolasyonu | PRODUCTION VERIFIED | L02 |
| 3 | Gerçek sağlayıcı auth S1–S8, iOS | BLOCKED | Gerçek cihaz yok |
| 4 | Ödeme bütünlüğü (G02) production | BLOCKED | Staging + restore tamam; **sandbox eksik**; migration onayı bekliyor |
| 5 | Sağlayıcı mutabakatı (G03) | BLOCKED | G02'ye bağlı; staging migration STAGING PASS |
| 6 | iyzico Sandbox 16 senaryo | BLOCKED | Sandbox anahtarları yok (0/16) |
| 7 | Neon schema-only staging | **STAGING PASS** | `br-solitary-cake-asvtjyfn`, veri yok |
| 8 | Finansal migration'lar PG18'de | **STAGING PASS** | Neon PG18 staging'de G02 → G03; daha önce yerel PG16/18'de LOCAL PASS |
| 9 | Restore testi | **STAGING PASS** | PITR child, sayımlar birebir, silindi |
| 10 | Sipariş → bilet → muhasebe | LOCAL PASS | Staging'de sandbox ödeme olmadan tekrarlanamaz |
| 11 | QR eşzamanlı tek giriş | LOCAL PASS | Gerçek cihaz değil |
| 12 | QR yetkisiz/yanlış etkinlik/iptal/iade | LOCAL PASS | Gerçek cihaz değil |
| 13 | QR ağ kesintisi | LOCAL PASS | Sahte ağ; gerçek cihaz BLOCKED |
| 14 | e-Fatura/e-Arşiv test ortamı | BLOCKED | Paraşüt test şirketi doğrulanmadı; Preview'dan fatura yolu kodla kapalı |
| 15 | E-posta akışları | PARTIAL | Alıcı listesi staging'de LOCAL PASS (unit); gerçek gönderim için Resend staging yapılandırması yok |
| 16 | Yasal sayfalar | PARTIAL | MERSİS eksik, uydurulmadı |
| 17 | Müşteri iletişim kanalı | **PRODUCTION VERIFIED** | Destek sayfası production'da gerçek tarayıcıyla açılıyor; giriş yapmış kullanıcıyla form gönderimi production'da test edilmedi |
| 18 | İptal sonrası iade/bildirim | PARTIAL | Kod production'da; gerçek müşteri bildirimi ve iade süreci **doğrulanmadı**; otomatik iade kapalı |
| 19 | Uçtan uca staging kabulü | BLOCKED | Zincir: organizatör, etkinlik, ödeme sayfası SSR → STAGING PASS. Sandbox ödeme, Paraşüt test faturası, e-posta, gerçek QR → BLOCKED |
| 20 | Rollback planı | PASS | `dpl_4MefCxH4bLoy8SXFzC2sNQzD7yuM` (`f74feb2`) |

## 5. Kalan zorunlu kullanıcı işlemleri

1. **Production DB şifresi (güvenlik, öncelikli):** Neon konsolunda production `neondb_owner` şifresini döndürün ve production `DATABASE_URL` değerini aynı anda güncelleyin. Mevcut değer bu oturumda araç çıktısında görüldü. Kesintisiz geçiş için önce Vercel production değeri hazırlanmalı.
2. **iyzico Sandbox:** iyzico sandbox panelinden (sandbox-merchant.iyzipay.com) API ve secret key alın; Vercel → Settings → Environment Variables altında **Preview + Git branch `staging/launch-03`** için `IYZICO_API_KEY` ve `IYZICO_SECRET_KEY` (Sensitive) olarak ekleyin. Değerleri sohbete yazmayın. Sonrasında 16 senaryo gerçek sandbox referanslarıyla çalıştırılabilir.
3. **Paraşüt:** Paraşüt hesabınızda test/demo şirketi olup olmadığını kontrol edin. Genel Preview kapsamındaki `PARASUT_*` değişkenlerinin hangi şirkete ait olduğunu teyit edin; gerçek şirketse bunları Preview kapsamından kaldırmanızı öneririm (kod zaten engelliyor, bu ek savunma).
4. **Resend:** Staging için doğrulanmış gönderen alanı/adresi ve test alıcı listesi kararı; `staging/launch-03` için `RESEND_API_KEY`, `PREVIEW_OUTBOUND_MESSAGES=true`, `PREVIEW_EMAIL_ALLOWLIST`. Ayrıca `fix/launch-04-preview-email-allowlist` için **production release onayı** gerekiyor (production davranışı değişmiyor, ama koruma main'e girmeden genel Preview'da kullanılmamalı).
5. **Firebase staging:** Ayrı bir Firebase test projesi (ücretsiz Spark) açılması kararı. Açılmazsa staging'de kayıt/giriş testleri production Auth'ta gerçek kullanıcı oluşturur. Ben yeni proje oluşturmadım.
6. **Gerçek cihaz:** QR (kamera, tarama, tek giriş, kullanılmış, iade edilmiş, ağ kesintisi) ve Google/Apple girişi için cihazlı test oturumu.
7. **106/100 TL modeli:** §6'daki ticari model sorusunun mali müşavir ve sözleşmeyle netleştirilmesi.
8. **MERSİS numarası.**
9. **G02 production migration onayı:** Paket sandbox kanıtı bekliyor (§6).
10. Testler bittiğinde staging Neon branch'inin silinmesi için onay (ayda yaklaşık $1,50).

## 6. Finansal release onay paketi veya eksik kanıtlar

**106 TL / 100 TL farkı — kaynak:**

| Senaryo | Fiyatlandırma modeli | Müşteri öder | Komisyon | Hakediş | Nerede |
|---|---|---|---|---|---|
| 100 TL | **Komisyon bilet fiyatına dahil, organizatörden düşülür** | 100 | 6 (%6 × subtotal) | **94** | Gerçek ödeme kodu: `total = subtotal − indirim` (`lib/services/orders.ts`); komisyon `total`'a eklenmez. `computePayoutAmounts`: brüt = total, net = total − komisyon |
| 106 TL | **Hizmet bedeli alıcıya eklenir** | 106 | 6 | **100** | Yalnızca test verisi: `commercial-acceptance.integration.test.ts` siparişi `total: 106` ile elle yazıyor. **Hiçbir ödeme kodu yolu bu modeli üretmiyor** |

Production verisi (salt okunur sayım): 8149 ödenmiş siparişin 8142'sinde `total = subtotal`, 7'sinde indirim var; `total = subtotal + komisyon` olan sipariş **0**. 28 hakedişin 28'i `brüt = net + komisyon` ile tutarlı.

**Sonuç:** Canlı sistem "dahil" modelini uyguluyor (100 TL → 94 TL). 106 TL testi bu formülün iç tutarlılığını doğruluyor, gerçek ücret modelini değil. Hangi modelin doğru olduğu ticari sözleşmeye ve mali müşavir notundaki A/B (aracı/satıcı) kararına bağlı. Not, aracı modelinde "100 TL satış → 6 TL komisyon → 94 TL hakediş" örneğini veriyor; bu, kodla uyumlu. Sözleşme doğrulanmadan tutarlar "doğru" ilan edilmedi; kural değiştirilmedi.

**Ek bulgu:** 8149 ödenmiş siparişe karşılık yalnızca 28 mutabakat ve 28 hakediş kaydı var. Muhasebe kayıtları geçmiş siparişlerin büyük bölümü için oluşturulmamış. G03 mutabakatı (dry-run) ve geriye dönük kayıt kararı gerekiyor. Otomatik finansal repair kapalı.

**G02 onay paketi durumu:**

| Önkoşul | Durum |
|---|---|
| Yerel PG16/PG18 | LOCAL PASS (L01–L02) |
| Neon staging (PG18) migration | STAGING PASS, checksum eşleşmesi |
| Restore doğrulaması | STAGING PASS |
| Eklemeli şema farkı | Doğrulandı (yeni tablo/enum/indeks/FK; mevcut kolon değişmiyor) |
| iyzico Sandbox tahsilat/iade kanıtı | **EKSİK** |
| Production migration onayı | Bekliyor (G02 önce, G03 sonra ve dry-run) |

Sandbox kanıtı gelene kadar G02 production migration'ı **önerilmiyor**.

## 7. Canlı satış için GO / NO-GO kararı

**NO-GO.** Gerekçeler:
- iyzico Sandbox 0/16 (kriter 6), G02 production'da değil (kriter 4).
- Ücret modeli ile ticari sözleşmenin uyumu teyit edilmedi (§6).
- e-Fatura test ortamı doğrulanmadı (kriter 14); e-posta teslimi doğrulanmadı (kriter 15).
- Production DB şifresi döndürülmeli (§5-1).
- 26 organizatörün hiçbiri satış kapısını geçmiyor (işletme doğrulaması ve fatura profili eksik). Otomatik doğrulama yapılmadı.
- Gerçek cihaz QR ve auth testleri yapılmadı.

15.12 hedefi için kritik yol: §5'teki 1, 2, 3, 4 ve 7 numaralı işlemler. Bunlar tamamlanınca sandbox 16 senaryo, staging uçtan uca kabul ve G02 onay paketi aynı gün tamamlanabilir.
