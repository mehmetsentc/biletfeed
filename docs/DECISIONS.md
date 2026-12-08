# BiletFeed — Karar Kaydı

Kalıcı teknik ve ürün kararları. Yeni karar en üste eklenir. Çelişkide en güncel, kullanıcı onaylı karar geçerlidir.

## 2026-12-08 — GÖREV 08.2: Auth test ortamı, anonim SDK kapısı, toplu işlem onayı
- **Firebase Auth Emulator yalnızca yerel/CI.** Demo proje (`demo-biletfeed-auth`), gerçek kullanıcı/servis hesabı yok. `next.config.ts` `assertNoEmulatorOnVercel` ile `VERCEL_ENV` tanımlı bir build'de emulator env'i görürse build'i durdurur (fail-closed); emulator token'ı production/Preview'da kabul edilemez. Production/Preview env'ine emulator host eklenmez.
- **Emulator sonucu gerçek sağlayıcı doğrulaması değildir.** OAuth (Google/Apple), gerçek e-posta, RS256 imzalı gerçek token, `.biletfeed.com` alt alan çerezi ve iOS kabuğu ayrı staging'de (S1–S8) doğrulanır.
- **Anonim ziyaretçide Firebase Auth SDK yüklenmez** — ancak yalnızca kalıcı Firebase kullanıcısı (IndexedDB), bekleyen OAuth yönlendirmesi ve sunucu oturumu (`/api/auth/me`, `/api/auth/panel-me` 200) yoksa. Belirsizlikte SDK yüklenir; native kabuk, kapı terminali ve panel bağlamları hemen yükler. Giriş/kayıt eylemi SDK'yı ilk kez çağırırsa yükleme o anda yapılır (bir iç yeniden deneme ile). Bu, maliyeti ertelemektir; giriş yapan kullanıcı için SDK maliyeti aynen sürer.
- **Oturum uçları `Cache-Control: private, no-store`** (`/api/auth/me`, `/api/auth/panel-me`); hesap değişiminde paylaşımlı/tarayıcı önbelleğinden başka kullanıcının profili dönmez.
- **Çıkışta kullanıcıya özel yerel anahtarlar silinir** (`bf-notification-prefs:<uid>`); misafir anahtarı korunur. `bf-user-profile:<uid>` yalnızca yerelde tutulan veri olduğundan silinmez (veri kaybı) — sunucuya taşınması ROADMAP'te.
- **Toplu editoryal işlem onayı:** görev açıklaması toplu production değişikliği onayı sayılmaz. Her grup (A, B, C) kendi dry-run hash'i ve kullanıcının yazılı onay ifadesiyle ayrı uygulanır; gruplar arası ID çakışması manifest yüklenirken reddedilir. C grubu (548) "kesin hatalı" değil "aynı toplu işlemle incelenmeden yayınlanmış" sınıfındadır.
## 2026-12-08 — GÖREV 07.3 / 08.1: Release ve çalışma zamanı performansı
- **Kodun production'a alınması toplu haber değişikliği onayı değildir.** A (706) ve B (14) grupları ancak admin panelindeki güncel dry-run hash'i ve ayrı açık onayla uygulanır; C (548) ayrı manifest ve onay ister.
- **Herkese açık feed yüzeyi her admin durum değişikliğinde tazelenir** (`revalidatePublicFeedSurfaces`): sitemap, /feed, ana sayfa, haber detayı. Gizli habere yeni beğeni/kaydetme eklenmez (404).
- **Firebase Auth SDK kritik pakete statik import edilmez.** Provider aynı imzalı sarmalayıcılar (`lib/firebase/lazy-auth.ts`) kullanır; auth mantığı ve sunucu oturum doğrulaması değişmez. Statik importu geri getiren değişiklik `lazy-auth.test.ts` ile yakalanır.
- **Dil sözlükleri:** TR statik; EN/DE/RU `next/dynamic` ile yalnızca o dilde yüklenir. Sözlükler fonksiyon içerdiği için sunucudan prop geçirilmez.
- **Font:** Geist birincil (TR/DE/RU glifleri tam); Inter yalnızca yedek ve preload edilmez. Marka tipografisi değişmedi.
- **Redis:** tek istemci `getRedisClient()` (UPSTASH_REDIS_REST_* ve KV_REST_API_* adları). Davetiye yayını Redis yoksa production'da fail-closed; bellek içi yedek yalnızca geliştirmede ve instance başınadır.
- **JS bütçesi** 235/230 KiB gzip'e indirildi (GÖREV 08.1 ölçümü + ~%8 pay).
- **Bölge:** fonksiyonlar fra1; loglardaki iad1 giriş noktasıdır. Neon bölgesi doğrulanmadı; bölge değişikliği ve indeks migration'ı yapılmaz.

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

## 2026-12-07 — GÖREV 01.2: ortam izolasyonu, feed sayacı, bağımlılık politikası
- **Ortam = `VERCEL_ENV`.** `NODE_ENV` Preview'da da `production` olduğundan ortam ayrımında kullanılmaz. `VERCEL_ENV` yoksa ortam `development` sayılır (fail-closed). Merkezi modül: `lib/runtime/deployment-env.ts`.
- **Canlı finansal işlem yalnızca production'da.** Ödeme, iade, e-Fatura/e-Arşiv/Paraşüt çağrıları `VERCEL_ENV=production` dışında yapılmaz; Preview/yerelde yalnızca iyzico sandbox (`sandbox-api.iyzipay.com`) ve mock. Yanlış yapılandırmada istek reddedilir.
- **Preview production verisine yazmaz.** Preview izole bir veritabanına bağlanıp `PREVIEW_DB_ISOLATED=true` verilene kadar Prisma salt okunurdur; e-posta/push gönderilmez (`PREVIEW_OUTBOUND_MESSAGES`). Production değişkenleri ve davranışı değişmez. Preview'a gerçek müşteri verisi kopyalanmaz (schema-only branch + sentetik veri önerilir).
- **Feed görüntülenme metriği (kullanıcı onaylı):** "tarayıcı sekmesi başına, haber başına bir görüntülenme". **Benzersiz ziyaretçi değildir** ve öyle adlandırılmaz. Aynı sekmede yenileme (reload) ve aynı sekmede tekrar ziyaret sayılmaz (`sessionStorage`); yeni sekme, yeni pencere, gizli pencere ve başka cihaz yeniden sayılır; JS çalıştırmayan botlar sayılmaz. Yeniden render ve React StrictMode çift çalıştırması sayacı artırmaz (anahtar istekten önce yazılır). Yayında olmayan/silinmiş habere sayım yok; artış atomik (`increment`, eşzamanlı 100 istekte kayıp yok). Korumalar: aynı köken kontrolü, UUID doğrulama, IP başına 120/dk (instance bazlı). Eski sayaç değerleri silinmez. **Yöntem değişikliği tarihi:** bu dalın production'a alındığı gün (öncesi: yalnızca ISR yeniden üretiminde artan sayaç, fiilen eksik sayım). Production deploy'unda tarih CHANGELOG'a yazılır.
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
