# LAUNCH EXECUTION 05 — Güvenlik olayı, sağlayıcı aktivasyonu ve kabul

Tarih: 09.12.2026 · Hedefler: 15.12 kontrollü ticari başlangıç, 23.12 profesyonel kullanım · **Karar: NO-GO** (§6)

Bu rapor yalnızca L05'te yeni yapılanları, somut kabul sonuçlarını, gereken onayları ve tek bir kullanıcı işlem tablosunu içerir. Sır değerleri hiçbir yerde yoktur; yalnızca değişken adları geçer.

**Düzeltme (L04):** Production Neon endpoint'i `ep-proud-wind-asr5k41d`'dir (pooler host'u `-pooler` ekli). L04 raporunda yazan `ep-sparkling-darkness`, MCP'nin açtığı geçici bir compute'tu; L04 raporu düzeltildi.

## 1. P0 — Production DB kimlik bilgisi (olay)

**Durum:** `neondb_owner` şifresi ifşa olmuş kabul edildi. Şifre henüz **döndürülmedi**, çünkü Vercel REST erişimi (token) bekleniyor.

| Konu | Bulgu |
|---|---|
| Bağlanan uygulamalar | Bu Neon projesine yalnızca Vercel `biletfeed` projesi bağlanıyor. Diğer Neon projeleri (daidoi, AiPostBee, otelevent) ayrı veritabanları. Vercel'deki diğer 8 projenin env değerleri bilerek okunmadı, çünkü düz metin bir URL şifreyi gösterebilirdi. |
| Değişkenler | `DATABASE_URL`: Prisma çalışma zamanı, pooled (`-pooler`). `DIRECT_DATABASE_URL`: yalnızca `scripts/migrate-deploy.ts`; tanımlı değilse direct URL `DATABASE_URL`'den türetiliyor. `DB_INTEGRATION_URL`: yalnızca testler. CI (`.github/workflows/ci.yml`) DB kullanmıyor. |
| Çalışma zamanı ihtiyacı | Yalnızca DML ve `FOR UPDATE`. Çalışma zamanında DDL yok. 9 cron'un (`vercel.json`) hepsi aynı `DATABASE_URL`'i kullanıyor. Ayrı bir worker yok. |
| Anlık bağlantılar | Yalnızca `neondb_owner` (Neon pgbouncer üzerinden) ve `cloud_admin` sistem süreçleri. Beklenmeyen istemci yok. |
| Erişim kayıtları | Launch planında bağlantı/IP geçmişi tutulmuyor. Operasyon kaydında yalnızca bu oturumun işlemleri ve rutin compute başlat/askıya al olayları var. **Sınıflandırma: "şifre görüldü", şüpheli erişim kanıtı yok.** IP geçmişi olmadığı için bu, erişim olmadığının kanıtı sayılamaz. |
| Diğer roller / branch'ler | Başka bir uygulama rolü yok. Staging branch'in rolü L04'te ayrı şifreye çevrildi. `allowed_ips` boş (herkese açık uç). |

**Seçilen yöntem (onaylı): kesintisiz iki rol.**

Staging'de doğrulanan en az yetki modeli (`l05_test_app`) şunu verdi: 75/75 tabloda DML; yeni tablolara varsayılan yetkiler otomatik geçiyor; TRUNCATE ve CREATE yok; yükseltilmiş yetki yok; tüm enum'lar kullanılabiliyor. Neon, SCRAM özetini (verifier) kabul etmiyor ve `GRANT neondb_owner` PG16+ kuralı nedeniyle reddediliyor. Bu yüzden sıfır ifşa yolu Neon API + Vercel API'dir ve yanıtlar yalnızca 0600 izinli dosyalara yazılır.

Acil durum paketi (tek onay, sıra önemli):

1. Neon API ile `biletfeed_app` rolü oluşturulur. Yanıt dosyaya yazılır, ekrana basılmaz.
2. Bu role `CONNECT`, `USAGE`, tüm tablo/sekanslarda DML ve `ALTER DEFAULT PRIVILEGES` verilir. `_prisma_migrations` üzerinde `REVOKE INSERT, UPDATE, DELETE` uygulanır.
3. Vercel production `DATABASE_URL` yeni rol ile pooled olarak, `DIRECT_DATABASE_URL` mevcut owner ile ayarlanır (Vercel API, dosyadan, Sensitive).
4. Mevcut main yeniden deploy edilir. Migration geçmişi değişmediği için migrate deploy no-op olur.
5. Doğrulama: `/api/health/ready`, ana sayfa ve etkinlik detayı, oturum, organizatör paneli, kapı (QR) tarama uçları. `pg_stat_activity`'de yeni rolün göründüğü kontrol edilir.
6. Neon API ile `neondb_owner` şifresi sıfırlanır (yanıt dosyaya). `pg_terminate_backend` ile eski owner oturumları kapatılır.
7. `DIRECT_DATABASE_URL` yeni owner şifresiyle güncellenir. Uygulama owner'ı yalnızca migration için kullandığından kesinti olmaz.
8. Geri dönüş: eski deployment'lar eski şifreyi taşıdığı için **doğrudan rollback güvenli değildir**. Geri dönülecekse eski kod yeni env ile yeniden deploy edilir.

Gerekenler: Vercel token (`api.vercel.com` network secret, §5 adım 1). Neon API anahtarı ortamda zaten kayıtlı.

## 2. Firebase / Storage izolasyonu

| İş | Sonuç |
|---|---|
| Admin SDK yazma koruması (fail-closed) | Branch `fix/launch-05-preview-provider-guards` (`94753de`). Preview'da `PREVIEW_FIREBASE_ISOLATED=true` yoksa ya da proje `biletfeed` / bucket production ise `setCustomUserClaims`, `updateUser` (avatar) ve tüm Storage yüklemeleri (`uploadPublicBuffer`) **engellenir**. Production davranışı değişmez. Unit testler: LOCAL PASS. Staging'e merge edildi (`ed5fd2e`, READY). |
| İstemci kaydı / girişi | Preview istemcisi hâlâ production Firebase Auth'a gidiyor. Sunucu koruması istemci kaydını durduramaz. Ayrı proje gerekiyor. |
| `biletfeed-staging` Spark projesi (onaylı) | **Oluşturuldu** (proje no 457142605653, faturalandırma bağlı değil). Authentication: yalnızca e-posta/şifre ve Google açık. Storage, Firestore ve Analytics açılmadı. Web uygulaması `1:457142605653:web:1aaa…` eklendi. `staging/launch-03` için branch kapsamlı `NEXT_PUBLIC_FIREBASE_*` (6 değişken) ve `FIREBASE_STORAGE_BUCKET` staging projesine ayarlandı (istemci yapılandırması herkese açık değerlerdir, sır değil). Staging yeniden derlendi. Production'dan hiçbir şey kopyalanmadı. |
| Sunucu tarafı (Admin SDK) | Staging'e ayrı servis hesabı **verilmedi**. Genel Preview yönetici kimliği production projesini gösterdiği için `PREVIEW_FIREBASE_ISOLATED` **ayarlanmadı** → staging'de custom claim, profil güncelleme ve Storage yazmaları koruma tarafından engelli kalır (fail-closed). Oturum oluşturma REST `accounts:lookup` ile staging API anahtarı üzerinden doğrulanır, Admin SDK gerekmez. |
| Kurala uyum | Staging'de kayıt, giriş, yükleme ve bildirim testi **yapılmadı**. |

## 3. iyzico Sandbox

- Koruma (`1607e7a`): production dışında iyzico çağrısı için hem sandbox host'u hem de `sandbox-` önekli `IYZICO_API_KEY` ve `IYZICO_SECRET_KEY` şart. Aksi halde `LiveOperationBlockedError` atılır. Böylece Preview'da canlı anahtarla çağrı yapılamaz. LOCAL PASS.
- Genel Preview'daki `IYZICO_API_KEY` ve `IYZICO_SECRET_KEY` kayıtları (production ile aynı dakikada güncellenmiş, büyük olasılıkla canlı): silinmesi onaylandı, token bekleniyor (§5).
- 16 senaryo: **0/16**. `staging/launch-03` için sandbox anahtarı yok (§5 adım 3). Hata enjeksiyonu senaryoları ayrıca sınıflandırılacak. Gerçek para tahsilatı yok.

## 4. Paraşüt, Resend, tarihsel finans, checksum, G02/G03

**Paraşüt**
- Genel Preview'da 9 `PARASUT_*` kaydı var (`CLIENT_ID`, `CLIENT_SECRET`, `USERNAME`, `PASSWORD`, `COMPANY_ID`, `DEFAULT_PRODUCT_ID`, `PAYMENT_ACCOUNT_ID`, `REDIRECT_URI`, `PRODUCT_CODE`). Şifre ve client secret production ile aynı dakikada (10.08 22:02), kimlik ve şirket alanları 21:48'de güncellenmiş. **Değerlendirme: canlı şirkete ait olma olasılığı yüksek.** Silinmeleri onaylandı, token bekleniyor.
- Kod zaten production dışında fatura sağlayıcısını oluşturmuyor (`guardLiveInvoicing`). Bu koruma kaldırılmadı.
- Resmi test yöntemi doğrulanamadı: apidocs.parasut.com bu ortamdan erişilemiyor ve uydurulmadı. Paraşüt destekten test/demo şirketi teyidi gerekiyor (§5).
- Test istisnası kodu yazılmadı. Test şirketi kimliği doğrulanmadan yazılmayacak.

**Resend**
- `fix/launch-04-preview-email-allowlist` (`ebf6271`), güncel main (`bfdd394`) üzerinde bağımsız sürüm adayı. Migration yok, production davranışı değişmiyor, varsayılan kapalı. Alıcılar **yalnızca tam adres** olabilir; `@alan` kabul edilmez. Push ayrı bayrakla kapalı.
- Gönderen değişkenleri: `RESEND_FROM_EMAIL`, `RESEND_FROM_NAME`, `RESEND_TICKETS_FROM`, `RESEND_INVITATION_FROM`, `RESEND_INVOICE_FROM`, `RESEND_NOREPLY_FROM`, `RESEND_REPLY_TO`, `RESEND_SUPPORT_EMAIL`.
- E-posta testleri **BLOCKED**: test adresleri kullanıcı tarafından bildirilecek.

**Tarihsel finans (production, salt okunur)**

| Sınıf | Adet | Tutar (TL) |
|---|---|---|
| Ödenmiş iyzico | 18 | 63.350 |
| Ödenmiş Tosla | 13 | 15.409 |
| İptal iyzico (117'sinde PSP referansı yok) | 122 | — |
| İptal Tosla (referans yok) | 74 | ~1,64 M (tahsil kanıtı yok) |
| İade edilmiş iyzico | 3 | 9.100 |
| Davetiye / baskı (0 TL) | 8.284 | 0 |

İstisnalar (borç yorumu yapılmadı):
- 3 ödenmiş iyzico siparişinde (9.800 TL) mutabakat, hakediş ve fatura yok.
- 1 ödenmiş Tosla siparişinde (5 TL) fatura iptal edilmiş, mutabakat yok. 1 ödenmiş Tosla siparişinin (1 TL) hiçbir kaydı yok.
- 9 Tosla siparişinin faturası iptal edilmiş ama hakedişi hâlâ "planlı".
- **1 iptal edilmiş iyzico siparişinde** (2.800 TL) kesilmiş e-Arşiv, mutabakat ve **2.632 TL planlı hakediş** var.
- 2 iade edilmiş siparişte mutabakat yok. 1 iade edilmiş siparişte iade faturası var ama mutabakat durumu uyuşmuyor.

Hakedişler: 27 planlı, net 67.191,70 TL (L06 düzeltmesi: önceki sürümde 26 yazıyordu; 27 kaydın 1'i iptal edilmiş siparişe ait 2.632 TL, ödenmiş siparişlerin 26 kaydı 64.559,70 TL). **Hiçbiri "ödendi" işaretli değil ve vadelerin tamamı geçmiş** (son vade 03.10.2026). Sistem dışı banka ödemesi yapılıp yapılmadığı kullanıcıdan teyit edilmeli. Yinelenen ödeme referansı yok.

Dry-run mutabakat kapsamı: yukarıdaki 31 ödenmiş, 3 iade edilmiş ve 1 "iptal ama faturalı" sipariş, G03 `dry_run` modunda; iyzico raporlama referansıyla eşleştirme yapılacak, hiçbir yazma olmayacak. G03 production'da olmadığı için bugün çalıştırılamaz. Repair kapalı. Yeni tahsilat, hakediş, kayıt veya fatura oluşturulmadı.

**Checksum `20260701180000_event_feed_ecosystem`**
- Production checksum'ı (`632b07aa…`), dosyanın `4fd8922` (01.07 05:26) commit'indeki içeriğine eşit.
- Aynı gün `dd542e1` (12:22) 6 satırı değiştirmiş: yorum satırı ve 5 `CREATE TYPE` ifadesi aynı enum değerleriyle `DO $$ … EXCEPTION WHEN duplicate_object` biçiminde idempotent hale getirilmiş.
- Production enum değerleri birebir aynı ve 11 `feed_*` tablosunun tamamı mevcut. Geri alınan satır aynı migration'ın 09:23'teki yeniden denemesi; sonrasında `20260701210000_feed_tables_repair` uygulanmış.
- **Sonuç:** şema etkisi yok. G02/G03 başka tablolara dokunduğu için onları da etkilemiyor. Dosyaya ve checksum'a dokunulmadı.

**G02/G03 geçmiş uyumu**
- Staging'deki elle uygulama yöntemi yerel PG16'da yeniden üretildi: `prisma migrate status` "up to date", `migrate deploy` "No pending migrations", `migrate diff` çıkış kodu 0. **LOCAL PASS.**
- Staging satırları aynı biçimde (`steps=1`, sha256 checksum).
- G02 önce, G03 ayrı sürümde ve dry-run ile başlayacak.
- Eksik önkoşullar: P0 rotasyonu, gerçek sandbox kanıtı, nihai onay.

## 4b. Ödeme sayfası — gerçek tarayıcı etkileşimi (LOCAL PASS) ve bulunan hata

Yerel PostgreSQL + main kodu (`bfdd394`) + gerçek Chromium (390×844 mobil). Ödeme sağlayıcısı yok (`mock`); gerçek ödeme değildir.

| Adım | Sonuç |
|---|---|
| Hydration | React bileşenleri bağlandı, `pageerror` 0 |
| Boş gönderim | 3 zorunlu alan (ad, telefon, e-posta) tarayıcı doğrulamasıyla engellendi, istek gitmedi |
| "Kurumsal fatura istiyorum" | Açınca şirket unvanı, 10 haneli VKN ve vergi dairesi alanları geliyor (6 → 9 alan), kapatınca geri gidiyor |
| Geçersiz kupon | `POST /api/coupons/validate` → "Geçersiz veya süresi dolmuş kupon" |
| Dolu gönderim (anonim) | `POST /api/orders/checkout` 200 → `pending` 100 TL sipariş + ödeme işlem sayfasına yönlendirme; aynı bilgilerle tekrar gönderimde **aynı sipariş** döndü (çift sipariş yok) |

**Bulunan hata (production'da da var):** Şehir çerezi olmayan ve konumu tespit edilemeyen ziyaretçi ödeme sayfasına doğrudan gelirse (paylaşılan link, reklam), çerez penceresinden sonra **kapatılamayan** şehir penceresi açılıyor; şehir seçilince kullanıcı `/etkinlikler?sehir=…` sayfasına atılıyor ve ödeme formu kayboluyor. Düzeltme: `fix/launch-05-city-picker-checkout` (`d830f9e`), main üzerinde; otomatik açılan seçimde sayfada kalınıyor, kullanıcının açtığı seçimde mevcut davranış korunuyor. Önce/sonra gerçek Chromium ile doğrulandı. tsc temiz, 523 test. Migration yok. Staging'e merge edildi (`2c797ec`). **Production release onayınızı bekliyor.**

Not (düzeltilmedi, karar sizde): ilk ziyarette ödeme sayfasında art arda üç pencere açılıyor: çerez onayı, şehir seçimi, bildirim izni. Bildirim izni isteğinin ödeme sayfalarında gösterilmemesi önerilir.

## 5. Kullanıcı işlemleri (tek tablo)

| # | İşlem | Nerede | Neyi açar |
|---|---|---|---|
| 1 | Vercel token oluşturun: takım kapsamı (`shenteam1`), 1 gün süreli. Ortam ayarlarına ekleyin: oturum başlığı → **biletfeed** ortamı → Edit → **Network secrets** → host `api.vercel.com`, `Authorization: Bearer`. | vercel.com/account/settings/tokens + Claude ortam ayarları | P0 rotasyonu ve 11 Preview kaydının silinmesi |
| 2 | ~~Firebase girişi~~ tamamlandı. Kalan: `biletfeed-staging` → Authentication → Settings → **Authorized domains** listesine `biletfeed-git-staging-launch-03-shenteam1.vercel.app` ekleyin (Google ile giriş için). | Firebase konsolu (staging projesi) | Staging'de Google girişi |
| 3 | iyzico sandbox `IYZICO_API_KEY` ve `IYZICO_SECRET_KEY` (`sandbox-` önekli) anahtarlarını **Preview + Git branch `staging/launch-03`** için Sensitive olarak ekleyin. | sandbox-merchant.iyzipay.com + Vercel | 16 sandbox senaryosu, kriter 6 |
| 4 | Paraşüt destekten test/demo şirketi teyidi alın. | Paraşüt | Kriter 14 |
| 5 | Test e-posta adresleri (tam adres), staging `RESEND_API_KEY`, doğrulanmış gönderen. | Vercel (branch kapsamı) | Kriter 15, 18 |
| 6 | 27 planlı hakediş (67.191,70 TL; iptal siparişi hariç 26 / 64.559,70 TL): sistem dışında ödendi mi? | Banka kayıtları | Tarihsel finans sınıflandırması |
| 7 | Komisyon/fatura modeli kararları (§7) | Mali müşavir | Paraşüt fatura kalemleri |
| 8 | Pilot organizatörün doğrulanmış şirket bilgileri ve MERSİS belgesi | — | Kriter 16, §8 |
| 9 | Sürüm onayları: `fix/launch-04-preview-email-allowlist`, `fix/launch-05-preview-provider-guards` (migration yok, production davranışı değişmiyor) ve `fix/launch-05-city-picker-checkout` (alıcıyı ödeme sayfasından koparan hata) | — | Preview korumaları main'e girer |
| 10 | Gerçek mobil cihazla QR/Auth testi için bağlı cihaz | — | Kriter 3, 11–13 |

Bekleyen onaylar: P0 paketi (yöntem onaylı; production adımları token ile yürütülecek), G02 production migration (ayrıca), G03 (ayrı sürüm), canlı satış (nihai).

## 6. 20 kriter — L05 durumu

| # | Kriter | Durum | L05 değişikliği |
|---|---|---|---|
| 1 | Production kararlı, migration geçmişi temiz | PRODUCTION VERIFIED | Checksum farkı açıklandı, şema etkisi yok |
| 2 | Auth çıkış/no-store/cache izolasyonu | PRODUCTION VERIFIED | — |
| 3 | Gerçek sağlayıcı auth, iOS | BLOCKED | Cihaz yok |
| 4 | G02 production | BLOCKED | Geçmiş uyumu LOCAL PASS; P0 ve sandbox eksik |
| 5 | G03 | BLOCKED | G02'ye bağlı |
| 6 | iyzico Sandbox 16 senaryo | BLOCKED (0/16) | Canlı anahtar koruması eklendi |
| 7 | Neon staging | STAGING PASS | — |
| 8 | Finansal migration'lar PG18 | STAGING PASS | — |
| 9 | Restore testi | STAGING PASS | — |
| 10 | Sipariş → bilet → muhasebe | LOCAL PASS | — |
| 11–13 | QR | LOCAL PASS | Gerçek cihaz BLOCKED |
| 14 | e-Fatura test ortamı | BLOCKED | Preview Paraşüt kayıtlarının silinmesi onaylandı |
| 15 | E-posta akışları | PARTIAL | Yalnız tam adresli alıcı listesi |
| 16 | Yasal sayfalar | PARTIAL | MERSİS uydurulmadı |
| 17 | Müşteri iletişim kanalı | PRODUCTION VERIFIED | Giriş yapmış kullanıcıyla form gönderimi test edilmedi |
| 18 | İptal sonrası iade/bildirim | PARTIAL | — |
| 19 | Uçtan uca staging kabulü | BLOCKED | Firebase/sandbox/Paraşüt/e-posta bekleniyor |
| 20 | Rollback planı | PASS | P0 sonrası eski deployment'a doğrudan rollback **güvenli değil** (yeniden deploy) |

**GO/NO-GO: NO-GO.** Bloklayıcılar: P0 rotasyonu, sandbox kanıtı (0/16), G02 production, Paraşüt test, uçtan uca kabul, tarihsel hakediş belirsizliği. Canlı satış bayrağı kapalı.

## 7. Model kontrol listesi (tek sayfa, model değiştirilmedi)

| Soru | Sistemin bugünkü davranışı (kod) | Karar |
|---|---|---|
| Aracı mı, satıcı mı? | Hakediş = brüt − komisyon; organizatöre ödeme var (aracı modele yakın) | ☐ A aracı ☐ B satıcı |
| Bilet faturasını kim keser? | Paraşüt'te BiletFeed adına müşteriye e-Arşiv/e-Fatura | ☐ |
| Komisyon faturası kime? | Kodda otomatik komisyon faturası akışı bulunamadı | ☐ organizatöre |
| Komisyon KDV dahil mi? | %6 brüt üzerinden, KDV %20 ayrıştırılıyor | ☐ dahil ☐ hariç |
| iyzico kesintisini kim üstlenir? | "Tahmini" gösterilir, hakedişten düşülmez | ☐ BiletFeed ☐ organizatör |
| İptal/iade sorumluluğu | Manuel iade; otomatik toplu iade kapalı; komisyon iadesi kuralı yok | ☐ |
| Hakediş tarihi | `scheduledAt` = etkinlik bitiş tarihi (`lib/accounting/commission.ts`) | ☐ T+? gün |

Ayrıntılı gerekçe: `docs/reports/mali-musavir-karar-notu.md`.

## 8. İlk gerçek organizatör ve pilot etkinlik akışı

1. Organizatör kendi hesabıyla `panel.biletfeed.com` üzerinden başvurur: yasal unvan, VKN/TCKN, vergi dairesi, adres, IBAN. Veriler yalnızca kullanıcının onayladığı şirket belgesinden girilir.
2. Admin belgeleri kontrol eder ve **yalnızca bu organizatörü** tek tek onaylar. Toplu doğrulama yapılmaz; mevcut organizatörlerin erişimi korunur.
3. Organizatör gelecek tarihli gerçek etkinliği taslak olarak oluşturur. Admin moderasyonundan sonra yayınlanır.
4. Canlı satış bayrağı **kapalı** kalır. Etkinlik "yakında" ya da bilgi modunda görünür. Sahte etkinlik ve sahte satış yok.
5. Nihai onaydan sonra yalnızca bu etkinlikte satış açılır. İlk siparişten itibaren G03 dry-run mutabakatı ve günlük kontrol yapılır.

Durum: Hazır, kullanıcıdan şirket bilgisi bekleniyor (§5 adım 8).
