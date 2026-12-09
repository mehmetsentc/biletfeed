# BiletFeed — Karar Kaydı

Kalıcı teknik ve ürün kararları. Yeni karar en üste eklenir. Çelişkide en güncel, kullanıcı onaylı karar geçerlidir.

## 2026-12-09 — LAUNCH EXECUTION 01
- **Auth release yolu: Alternatif B.** Gerçek sağlayıcı testleri (S1–S8) erişim nedeniyle beklediği için güvenlik düzeltmeleri (çıkış temizliği, session no-store) performans optimizasyonundan (lazy SDK, i18n, font) ayrıldı ve main tabanlı `fix/launch-01-security` dalına alındı. 08.2 performans adayı S1–S8 sonrasına kaldı.
- **GÖREV 02 ↔ production iade hotfix birleşimi:** GÖREV 02 defter modeli esas alındı. Production'daki güvenli varsayılanlar korundu: kart iadesi `IYZICO_V1_REFUND_ENABLED=true` olmadan gönderilmez (`IYZICO_CARD_REFUND_DISABLED` acil anahtarı da duruyor). Sağlayıcıda (panel dahil) iade/iptal geçmişi kanıtlanmadan istek gönderilmez ve bu durumda banka iadesine otomatik düşülmez. Sonuç: ikinci kısmi kart iadesi sandbox doğrulamasına kadar manuel incelemeye düşer (bilinçli tutuculuk).
- **İletişim formu** sunucuya veri göndermez; destek adresine mailto taslağı açar (yeni servis/endpoint yok, KVKK: kişisel veri URL'de taşınmaz).
- **Kabul testleri:** PSP'siz yerel testler "PASS (yerel)" olarak raporlanır, sağlayıcı doğrulaması yerine geçmez.

## 2026-12-08 — GÖREV 07.2: Editoryal kurtarma ve sunucu tarafı istekler (kullanıcı onaylı)
- **Toplu editoryal işlem yalnızca sabit ID manifestiyle** yapılır (sorgu filtresiyle hedef seçilmez); önce salt okunur dry-run, sonra aynı planHash + onay ifadesi; gruplar (A 706 / B 14) ayrı onaylanır.
- **Yayından kaldırma = `review` durumu**, silme değil; ID/slug/tarih/ilişkiler korunur, yeniden yayın aynı slug ve orijinal tarihle. Eski URL'ler anasayfaya yönlendirilmez (404).
- Rapordan sonra editörün dokunduğu haber otomatik işlenmez, ayrı incelemeye kalır. AI yeniden değerlendirmede karar vermez.
- **Sunucu tarafı dış istekler IP sabitlemeli istemciyle** (`pinnedFetch`): yalnızca https/443, tüm DNS sonuçları doğrulanır, TLS kapatılmaz; sabitleme yapılamıyorsa istek başarısızdır. Ücretli vekil kullanılmaz.

## 2026-12-08 — GÖREV 08: Dil ve performans kararları
- **Accept-Language yoksa dil Türkçe** (`PRIMARY_LOCALE`): arama motoru tarayıcıları canonical/hreflang `tr-TR` ile tutarlı Türkçe HTML alır. Desteklenmeyen diller için İngilizce varsayılanı korunur.
- **Kök layout çerez okumaz** (sayfalar statik/önbelleklenebilir kalsın); istemci tercihleri (tema, çerez onayı) ilk boyamadan önce engelleyici betikle uygulanır.
- **Üçüncü taraf gömülü oynatıcılar tıkla-yükle**; ilk çizimde dış istek yok.
- **JS bütçesi:** `npm run perf:budget` aşılırsa gerekçesiz yükseltilmez.
- Firebase Auth'un tembel yüklenmesi ve web font stratejisi ayrı onaylı görev olarak bekliyor (auth/marka riski).

## 2026-12-08 — GÖREV 07.1: Feed güvenlik kararları (kullanıcı onaylı)
- **AI tek başına yayınlayamaz** — kaynak sınıfı ne olursa olsun (owned/licensed dahil). Her AI haberi editör onayıyla yayınlanır.
- **Onay içerikle bağlıdır:** önemli alan (başlık, metin, olgu, alıntı, kaynak, görsel, video, etkinlik, kategori/anlam) değişirse zamanlanmış onay düşer. Onay sunucuda doğrulanır; istemciden gelen onay bilgisine güvenilmez.
- **İzin sınıfı ≠ kullanım hakkı:** haklar (otomatik erişim, metadata, tam metin, AI işleme, özgün haber, görsel, video, ticari, yayın, saklama) ayrı ayrı ve gerekçeyle açılır; doğrulanmamış kaynak otomatik yükseltilmez.
- **AI bütçesi $1/gün, $15/ay tavandır;** kullanıcı onayı olmadan artırılmaz. Rezervasyon atomik; başarısız çağrı sıfır maliyet sayılmaz.
- **Zamanlanmış cron'da AI varsayılan kapalı** (`FEED_DAILY_AI_DRAFTS=on` ile açılır); production'da `FEED_DAILY_AUTOPUBLISH=off`.
- **Mevcut içerik toplu silinmez;** arşiv/düzeltme/görsel değişikliği ayrı onayla.
- **Rollback yalnızca `FEED_DAILY_AUTOPUBLISH=off` sonrası derlenen dağıtımlara.**

## 2026-12-08 — GÖREV 07: Feed AI haber motoru
- **Editoryal onay atlanamaz.** AI haberleri `review` durumunda oluşur; yayın veya zamanlama bir adminin onayıdır ve kimliği kaydedilir. Otomatik yayın varsayılan kapalıdır; yalnızca `FEED_DAILY_AUTOPUBLISH=on` + production + owned/licensed kaynak + temiz olgu kontrolü + kapak hakkı ile mümkündür.
- **Kaynak erişimi ≠ yayın hakkı.** Her kaynağın izin sınıfı vardır (owned, licensed, press_release, facts_only, unverified, not_permitted). Değerlendirilmemiş kaynak yalnızca sinyaldir (başlık + bağlantı); AI ile otomatik yeniden yazılmaz, görseli kullanılmaz.
- **AI uydurmaz.** İstem yalnızca kaynaktaki olguları kullanır; olgu kontrolü kaynakta olmayan rakam/alıntı, 12+ kelimelik kopya ve söylenti dilini işaretler; uyarılı taslak otomatik yayına gidemez.
- **Görsel:** izinsiz kaynağın görseli indirilmez/kopyalanmaz; BiletFeed marka kapağı kullanılır. Video yalnızca izinli platform gömmesi.
- **Maliyet:** AI çağrıları günlük/aylık bütçeyle sınırlı, defter `platform_settings`'te; bütçe okunamazsa AI çağrısı yapılmaz.
- **Migration yok:** tüm yeni durum mevcut tablolarda (JSON meta, `platform_settings`, `feed_discovery_sources`).
## 2026-12-08 — GÖREV 03.1 release kararları
- **Hotfix ayrı ve migration'sız:** production iade hatası GÖREV 02'yi beklemeden `83f6044` tabanlı küçük hotfix ile düzeltilir; defter olmadan güvenli tavan hesaplanamadığı için iade/iptal geçmişi olan siparişte otomatik para iadesi yapılmaz. GÖREV 02 merge'ünde çakışmada GÖREV 02 sürümü esastır.
- **Belirsiz iade = kilitli:** sonuç bilinmeyen PSP iadesinde bilet sahiplenmesi bırakılmaz, banka iadesine düşülmez; çift ödeme riski yerine manuel inceleme tercih edilir.
- **Promote yasağı:** finansal migration içeren dalların Preview deployment'ı "Promote to Production" yapılmaz (production env ile yeniden build → migration). Production'a yalnızca onaylı merge; geri dönüş Instant Rollback.
- **Preview DB:** hedef, veri içermeyen schema-only Neon branch'i; `PREVIEW_DB_ISOLATED=true` yalnızca Preview `DATABASE_URL` değiştirildikten sonra.

## 2026-12-08 — GÖREV 02.1 / 03: finansal release ve mutabakat
- **Finansal kayıtlar uygulama rollback'inde silinmez** (kullanıcı kararı). Uygulama geri alınabilir; `payment_captures`, `payment_refunds`, `payment_refund_items`, mutabakat tabloları ve denetim kayıtları kalır. Prisma migration geçmişi elle silinmez. Düzeltme yalnızca ileri yönlü, yıkıcı olmayan migration ile. Yarım migration için Prisma'nın resmi `migrate resolve` kurtarması. Production'da `migrate reset`, `db push --force-reset`, yıkıcı SQL yok.
- **Release kapısı:** Neon geri yükleme imkânı (PITR/yedek) doğrulanamıyorsa finansal migration içeren production deployment BLOCKED.
- **Migration kilit politikası:** finansal migration'lar tek transaction + `lock_timeout=5s`; kilit alınamazsa beklemek yerine iptal (build başarısız, production eski sürümde kalır).
- **Para kuruş (tam sayı) ile hesaplanır.** Yeni tablolarda `amount_minor INTEGER`; mevcut Float alanlar okunurken bir kez kuruşa çevrilir. Float toplama yapılmaz.
- **İade sınırı** = min(sipariş kalanı, tahsilat kalanı); ayrıca kırılım başına kalan kapasite. Çok kırılımlı iade sırayla, ilk belirsiz/başarısızda durur; kısmen başarılı iade `failed` olarak kapatılamaz.
- **Kanıt kuralı:** "başarılı ödeme/iade" veya "çözüldü" durumu yalnızca sağlayıcı işlem kanıtı ya da yetkili finansal belge referansıyla kabul edilir; admin notu tek başına yetmez.
- **Doğrulanmamış PSP yolları varsayılan kapalı** (tek yer: `lib/payments/financial-flags.ts`). Mevcut yetkili manuel iade akışı açık kalır.
- **Sağlayıcı mutabakatı ayrı tablolarda.** Mevcut `payment_reconciliations` (tahmini komisyon) ile birleştirilmez. Mutabakat asla para hareketi yapmaz ve geçmiş farkları kendiliğinden düzeltmez; ilk production modu `dry_run`.
- **Mutabakat kilidi satır kilididir** (`provider_recon_locks`); PgBouncer işlem havuzunda oturum advisory lock kullanılmaz.
- **iyzico raporlama varsayımları** (resmi dokümanda yok, sandbox'ta doğrulanacak): gün Europe/Istanbul; başarılı durum kodu `1`/`SUCCESS` dışında hiçbir kod başarılı sayılmaz.

## 2026-12-07 — GÖREV 02: finansal bütünlük
- **Tahsilat defteri esastır.** PSP'nin doğruladığı her ödeme, bilet üretiminden ÖNCE `payment_captures`'a yazılır. Bilet üretilemezse ödeme bu kayıtta görünür kalır; sessizce kaybolamaz. Durumlar: `captured → fulfilled | refund_required | manual_review → refunded | resolved`.
- **İade defteri.** Her iade girişimi `payment_refunds`'ta tekil bir kayıttır (`pending → processing → succeeded | failed | unknown`, `manual_review`). Tutar, kayıt aşamasında sipariş satır kilidi altında hesaplanır (yakalanan tutar − başarılı/açık iadeler); kilit PSP çağrısından önce bırakılır.
- **Zaman aşımı başarısızlık değildir.** PSP yanıtı alınamazsa sonuç `unknown`; aynı iade otomatik yeniden gönderilmez, biletler `REFUNDED` olarak bekletilir, admin PSP panelinden doğrulayıp notla kapatır.
- **iyzico idempotency doğrulanmadı.** `conversationId` = iade kaydı id'si yalnızca eşleştirme referansıdır; tekrar gönderimin güvenli olduğu varsayılmaz. v1 iade (`paymentTransactionId`) yalnızca tek kalemli ödemede; v2 (`paymentId`) sandbox doğrulamasına kadar kapalı.
- **Çoklu alım meşrudur.** Aynı kullanıcının aynı etkinlik için başka ödenmiş siparişi olması tek başına iade nedeni değildir; yalnızca işaretlenir (`possible_duplicate_purchase`).
- **Otomatik iade varsayılan PASİF.** Yalnızca production + `AUTO_REFUND_ENABLED=true` ile, ayrı kullanıcı onayından sonra açılır. Mutabakat, belirsiz durumları asla otomatik iade etmez.
- **Kuyruk PostgreSQL'de.** Outbox/iş tabloları + mevcut Vercel cron; Redis/Kafka gibi ek servis yok.
- **Banka (EFT) iadesine devredilen tutar** ledger'da `failed + bank_refund_requested` olarak rezerve kalır (EFT iptal edilse bile; muhafazakâr, çift iadeyi önler).

## 2026-12-07 — GÖREV 01.2: ortam izolasyonu, feed sayacı, bağımlılık politikası
- **Ortam = `VERCEL_ENV`.** `NODE_ENV` Preview'da da `production` olduğundan ortam ayrımında kullanılmaz. `VERCEL_ENV` yoksa ortam `development` sayılır (fail-closed). Merkezi modül: `lib/runtime/deployment-env.ts`.
- **Canlı finansal işlem yalnızca production'da.** Ödeme, iade, e-Fatura/e-Arşiv/Paraşüt çağrıları `VERCEL_ENV=production` dışında yapılmaz; Preview/yerelde yalnızca iyzico sandbox (`sandbox-api.iyzipay.com`) ve mock. Yanlış yapılandırmada istek reddedilir.
- **Preview production verisine yazmaz.** Preview izole bir veritabanına bağlanıp `PREVIEW_DB_ISOLATED=true` verilene kadar Prisma salt okunurdur; e-posta/push gönderilmez (`PREVIEW_OUTBOUND_MESSAGES`). Production değişkenleri ve davranışı değişmez. Preview'a gerçek müşteri verisi kopyalanmaz (schema-only branch + sentetik veri önerilir).
- **Feed görüntülenme metriği (kullanıcı onaylı):** "tarayıcı sekmesi başına, haber başına bir görüntülenme". **Benzersiz ziyaretçi değildir** ve öyle adlandırılmaz. Aynı sekmede yenileme (reload) ve aynı sekmede tekrar ziyaret sayılmaz (`sessionStorage`); yeni sekme, yeni pencere, gizli pencere ve başka cihaz yeniden sayılır; JS çalıştırmayan botlar sayılmaz. Yeniden render ve React StrictMode çift çalıştırması sayacı artırmaz (anahtar istekten önce yazılır). Yayında olmayan/silinmiş habere sayım yok; artış atomik (`increment`, eşzamanlı 100 istekte kayıp yok). Korumalar: aynı köken kontrolü, UUID doğrulama, IP başına 120/dk (instance bazlı). Eski sayaç değerleri silinmez. **Yöntem değişikliği tarihi:** bu dalın production'a alındığı gün (öncesi: yalnızca ISR yeniden üretiminde artan sayaç, fiilen eksik sayım). Yöntem değişikliği production'a **2026-12-07 ~23:36 UTC**'de alındı (`83f6044`).
- **Bağımlılık güvenliği:** `npm audit fix --force` kullanılmaz. Yalnızca aynı ana sürüm içi yamalar doğrudan uygulanır; framework/React/Prisma/auth/ödeme paketlerinde ana sürüm değişikliği kullanıcı onayıyla. Açık, production'da istek yoluyla erişilebilirliğine göre önceliklendirilir; yalnızca geliştirme araçlarını etkileyen açık production açığı sayılmaz. Vercel kurulumu `npm ci` (kilit dosyası dışı çözüm yok).

## 2026-12-07 — GÖREV 01.1 ekleri
- **`pgbouncer=true` korunur (resmi dokümandan bilinçli sapma).** Prisma, PgBouncer ≥1.21 için `pgbouncer=true` önermiyor (prepared statement desteği). Gerçek PgBouncer 1.22 (`pool_mode=transaction`, `max_prepared_statements=1000`) ile ölçüm: istemci→pooler soketleri koptuğunda (pooler yeniden başlatma — production'daki P1017'nin muhtemel kaynağı) varsayılan modda `create` 6/6 P1017'de kaldı, ham istemci 5 hata üretti; `pgbouncer=true` + politika ile okuma hiç hata vermedi, yazma/`$transaction` yalnızca ilk istekte P1017 verdi. Bedeli: prepared statement önbelleği kapalı (sorgu başına küçük ek maliyet). Sunucu tarafı backend kesintisinde PgBouncer hatayı istemciye yansıtmıyor (her iki mod da sorunsuz). Prisma'nın bu davranışı düzeltilirse yeniden değerlendirilecek.
- **Havuz temizliği yalnızca P1017'de, single-flight.** P1001 (ulaşılamıyor) için sonda ve okuma tekrarı yapılmaz: kapalı DB'ye yük ve connect_timeout kadar gecikme ekler.
- **Ödeme durum geçişleri satır kilidiyle.** `fulfillPaidOrder` ve `failPendingOrder` aynı `SELECT … FOR UPDATE` kilidini alır; durum kilit sonrası okunur.

## 2026-12-07 — DB bağlantı politikası (GÖREV 01)
- **Karar:** Prisma istemcisi `pgbouncer=true` ve `max_idle_connection_lifetime=60` ile kurulur (env'de açıkça verilmişse env geçerli). Bağlantı kopmasında (P1017/P1001) havuz `SELECT 1` sondalarıyla temizlenir; yalnızca okumalar bir kez yeniden denenir.
- **Kesin kural:** Yazma işlemleri ve `$transaction` (sipariş, ödeme, bilet, iade) **asla** otomatik yeniden denenmez. Tekrar, PSP'nin kendi callback tekrarına ve idempotent `fulfillPaidOrder`'a (satır kilidi + ödeme kimliği kontrolü) bırakılır.
- **P2024** (havuz dolu) yeniden denenmez; `connection_limit` / `pool_timeout` sorunu gizlemek için artırılmaz. Önce yanıt sonrası (fire-and-forget) ve sınırsız paralel DB işleri kaldırılır.
- **Gerekçe:** Prisma 6.19.3 varsayılan modda ölü bağlantıyı bazı işlemlerde havuzdan atmıyor (yerel ölçüm, `lib/db/prisma.integration.test.ts` BELGELEME testi). Neon pooler zaten PgBouncer transaction mode olduğundan `pgbouncer=true` doğru moddur.
- **Kural:** Sunucu bileşeni / ISR render'ı içinde `void` ile DB yazması yapılmaz; yanıt sonrası iş gerekiyorsa `after()` kullanılır, döngüde toplu bildirim sıralı veya sınırlı paralellikle yapılır.

## 2026-12-07 — Resmi marka renkleri
- Primary Neon Lime `#D9F61A` (orijinal logo dosyalarından), Brand Black `#000000`, Brand White `#FFFFFF`.
- `#DFFF00` eski/hatalı token; `#FF8A00` eski marka. Semantik (uyarı/durum) turuncu kullanımları otomatik değiştirilmez.
- Uygulama: ROADMAP GÖREV 05 (merkezi token sistemi; dosya bazında renk tanımı yok; WCAG kontrastı).

## 2026-12-07 — Proje hafızası
- Kalıcı talimatlar `docs/PROJECT_INSTRUCTIONS.md`; durum `STATUS.md`; plan `ROADMAP.md`; geçmiş `CHANGELOG.md`; teknik referans `docs/kb/`; kararlar bu dosya.
