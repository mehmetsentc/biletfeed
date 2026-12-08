# BiletFeed — Karar Kaydı

Kalıcı teknik ve ürün kararları. Yeni karar en üste eklenir. Çelişkide en güncel, kullanıcı onaylı karar geçerlidir.

## 2026-12-08 — GÖREV 06.4: moderasyon ve marka
- **Onaylı etkinlikte önemli değişiklik yeniden onay ister**; onaya kadar canlı sürüm korunur. Yazım düzeltmesi gibi küçük değişiklikler doğrudan uygulanır. Onaylı ama yayında olmayan etkinlikte önemli değişiklik onayı düşürür (moderasyon atlanamaz).
- **Acil bilgi beklemez:** iptal/erteleme bildirimi onaysız ve denetim izli yayınlanır; iade başlatmaz.
- **Satılmış bilet varken** satış şekli/ücret modeli organizatörce değiştirilemez.
- **Marka:** Light Mode `logo-mono-black`, Dark Mode orijinal beyaz + Neon Lime logo, favicon hareketli B; mağazaya otomatik yükleme yok.
- **Migration:** uygulanmış migration dosyası değiştirilmez/yeniden adlandırılmaz; finansal ve keşif migration'ları ada göre (önce finansal) birleştirilir.
- **"fetch_only/dry_run" salt okunur değildir:** etkinlik ve finansal veriye yazmaz, operasyonel `scrape_runs` yazar.

## 2026-12-08 — GÖREV 06.3: izinli kaynaklar
- **İzin ≠ env.** Bir kaynağın env listesinde olması izin değildir. İzin ve kullanıcı yayın onayı kod içi kaynak kaydında (`lib/discovery/sources.ts`) tutulur, değişikliği commit/inceleme gerektirir. 06.2'deki "`required/unknown` kaynak `DISCOVERY_SOURCES_ENABLED` ile açılabilir" kuralını geçersiz kılar: artık yalnız `granted` kaynak çalışır.
- **Harici görünürlük kapısı:** harici etkinlik kamuya yalnızca kaynağı izinli + `publishAllowed` + kullanıcı onaylıysa ve etkinlik bitmemişse gösterilir.
- **Listeleme modları etiket olarak** (`erisim-<mod>`), link `Event.externalUrl`'de; şema değişikliği yapılmadı. Sistem etiketleri kamuya gösterilmez.
- Lisansı doğrulanmamış görseller kopyalanmaz; açık veride bile görsel hakları ayrıca doğrulanır.
- Affiliate/izleme linki yalnız resmî programdan alınan tabanla üretilir; uydurma link yok.

## 2026-12-08 — GÖREV 06.2: etkinlik keşfi
- **Konum asla varsayılmaz.** Doğrulanamayan konum hiçbir şehre (İstanbul dahil) atanmaz; inceleme kuyruğuna gider. Çok illi bölgeler tek ile çözülmez.
- **Kaynak izni olmadan kaynak çalışmaz.** İzin durumu `required/unknown` olan kaynak yalnız `DISCOVERY_SOURCES_ENABLED` ile, bilinçli olarak açılır. CAPTCHA/erişim kontrolü aşılmaz; 401/403 `blocked` sayılır.
- **Telifli içerik kopyalanmaz.** İzinsiz kaynağın açıklaması/afişi alınmaz; olgusal açıklama + yer tutucu görsel.
- **Varsayılan mod `dry_run`.** İçe aktarma (`import`) ve güncellik `apply` ayrı kullanıcı onayı ister; güncellik yalnız eksiksiz taramada ve yalnız `draft` (silme yok).
- **İç etkinliklere dokunulmaz.** Tarama işi BiletFeed iç etkinliklerini oluşturmaz, güncellemez, yeniden kategorize etmez.
- **BiletFeed dış etkinliklerin satıcısı değildir.** Dış link yalnız güvenli (https, izinli alan adı) ise gösterilir; aksi halde etkinlik sayfası, asla ödeme sayfası.
- **Boş il sayfası indekslenmez** (`noindex,follow`, sitemap dışı); "81 ilde kapsama" iddiası yalnız gerçek sayılarla.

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
