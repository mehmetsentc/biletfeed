# 00 — Altyapı: Vercel, Neon, Storage (2026-12-06 itibarıyla)

> Güncel özet envanter ve ortam karşılaştırması: `docs/INFRASTRUCTURE.md` (2026-12-08).

## Vercel
- **Ekip ve proje:** Ekip `shenteam1` (team_l9fJWKsf8Je8FR5MMx87ES1Q). Proje `biletfeed` (prj_7R72JIntg42iAUArQiDiHQVI6d61).
- **Plan ve çalışma ortamı:** Pro plan, Node 24.x, bölge `fra1` (vercel.json).
- **Git akışı:** GitHub `mehmetsentc/biletfeed`. `main`'e yapılan her push Production'a, diğer branch'lere yapılan push'lar Preview'a gidiyor.
- **Production koruması:** Preview ve deployment URL'lerinde SSO koruması açık (`prod_deployment_urls_and_all_previews`). Özel alan adları herkese açık.
- **Alan adları ve canlı durum (2026-12-06'da curl ile kontrol edildi):**

| Host | Davranış |
|---|---|
| biletfeed.com | 200. Sayfa dinamik render ediliyor (`cache-control: private, no-store`, `x-vercel-cache: MISS`) |
| www.biletfeed.com | 301 ile apex'e yönleniyor |
| panel.biletfeed.com | 307 ile `/baslangic`'e (organizatör paneli) |
| giris.biletfeed.com | 200 (kapı terminali) |
| admin.biletfeed.com | 307 ile `biletfeed.com/giris?redirect=…` (oturum yoksa) |
| destek.biletfeed.com | 200 |
| /robots.txt, /sitemap.xml | 200. Sitemap'te 1248 URL var: 1156 feed, 24 organizatör, 12 şehir, 3 etkinlik |
| /api/cron/* | Yetkisiz istekte 401 (CRON_SECRET korumasının çalıştığı görüldü) |

- **Canlıdaki etkinlikler (sitemap'e göre):** blok3-konseri, era7capone-5, zeynep-bastik-emir-can-igrek-koseri.
- **Build:**
  - Build komutu: `npm run build` = `tsx scripts/migrate-deploy.ts && prisma generate && next build`.
  - Kurulum komutu: `npm install`.
  - ~~Migration her Vercel build'inde, Preview dahil, çalışır.~~ **Düzeltildi (2026-12-06):** Migration yalnızca `VERCEL_ENV=production` build'inde çalışır; Preview/Development build'leri atlar.
- **Cron'lar (vercel.json, UTC):**

| Zamanlama | Route | Görevi |
|---|---|---|
| `0 18 * * *` | scrape-events | Harici etkinlik scraper'ı |
| `0 19 * * *` | newsletter-digest | Bülten |
| `0 2 * * *` | accounting | Gelir tanıma |
| `0 7,15 * * *` | event-reminders | 24 saat hatırlatması |
| `*/15 * * * *` | expire-orders | Süresi dolan siparişler ve koltuk kilitleri |
| `5 * * * *` | event-reminders-2h | 2 saat hatırlatması |
| `*/10 * * * *` | gate-open-reminders | Kapı açılış bildirimi |
| `0 4 * * *` | feed-discovery | Günlük feed otomasyonu (07:00 TR): keşif → AI editör → tekrar/görsel eleme → en yeni 10 haberi yayınla (`lib/services/feed-daily-automation.ts`; `FEED_DAILY_AUTOPUBLISH=off` kapatır, `FEED_DAILY_PUBLISH_LIMIT` kota) |

- **Entegrasyon:** Vercel'de yalnızca Resend (external) kurulu. Neon, Marketplace entegrasyonu değil; `DATABASE_URL` elle girilmiş.
- **Env (yalnızca isimler; MCP listesi kısaltılmış döndü):** ACCOUNTING_VAT_RATE, AI_ENABLED, COMPANY_IBAN, EINVOICE_* (EFATURA_ENABLED, EFATURA_MOCK, ENABLED, FAIL_SOFT, PASSWORD, PROVIDER, SANDBOX, USERNAME), GEMINI_API_KEY, GEMINI_MODEL, IYZICO_API_KEY/SECRET_KEY/BASE_URL, NEXT_PUBLIC_ADMIN_URL, NEXT_PUBLIC_GIRIS_URL, PARASUT_* (9 adet), PAYMENT_PROVIDER, SCRAPER_AI_ENABLED, TAVILY_API_KEY ve kısaltılan diğerleri. Toplam 54 kayıt görüldü (41 encrypted, 11 sensitive, 2 plain).
- **Runtime hataları (son 7 gün):** Prisma P2024 (havuz zaman aşımı, limit 5) ve P1017 (sunucu bağlantıyı kapattı). Etkilenen yerler: `feedView.create`, `/api/cron/expire-orders`, ana sayfa `event.groupBy`. Toplam 13 olay.
- **Maliyet:** 1 günlük örnek (2026-12-03) 5,62 USD.
  - ISR Writes 2,01
  - Fluid Active CPU 1,56
  - Pro abonelik 0,67/gün
  - Build CPU 0,50
  - Provisioned Memory 0,43
  - Fast Origin Transfer 0,32
- **Ortam izolasyonu (GÖREV 01.2, `lib/runtime/deployment-env.ts`):** Ortam `VERCEL_ENV` ile belirlenir (`NODE_ENV` Preview'da da `production`, yetmez). VERCEL_ENV yoksa ortam `development` sayılır (fail-closed).

| Yan etki | production | preview | yerel / bilinmeyen |
|---|---|---|---|
| Ödeme/iade (PSP) | canlı | yalnızca iyzico sandbox + mock | yalnızca iyzico sandbox + mock |
| e-Fatura / e-Arşiv / Paraşüt | canlı | kapalı (`null`, "atlandı") | kapalı (mock serbest) |
| E-posta (Resend), push (FCM) | açık | kapalı (`PREVIEW_OUTBOUND_MESSAGES=true` ile açılır) | açık (geliştiricinin anahtarı) |
| DB yazması | açık | **salt okunur** (`PREVIEW_DB_ISOLATED=true` ile açılır) | açık |
| Vercel cron | çalışır | çalışmaz (Vercel cron yalnızca production'ı tetikler) | — |

  - `PREVIEW_DB_ISOLATED=true` yalnızca Preview'a production'dan ayrı bir veritabanı (Neon branch) bağlandığında verilmelidir. Salt okunur modda giriş (kullanıcı senkronu), sepet, favori gibi yazma gerektiren akışlar Preview'da bilinçli olarak hata verir; GET sayfaları çalışır (yerel Preview benzetimi: 110 statik rota, 0 adet 5xx).
  - Readiness ucu (`/api/health/ready`) yanıtında `environment` alanı ile çalışma zamanında hangi ortamın algılandığı doğrulanabilir.
- **Env kapsamları (yalnızca isimler, 2026-12-07; MCP yanıtı 115 kaydın 47'sinin adını kısalttı, 14'ünü hiç döndürmedi — tam tablo için Vercel → Settings → Environment Variables):**
  - Preview + Production: `IYZICO_API_KEY`, `IYZICO_SECRET_KEY`, `IYZICO_BASE_URL`, `PARASUT_*` (9), `EINVOICE_ENABLED/PROVIDER/SANDBOX/FAIL_SOFT/EFATURA_ENABLED/EFATURA_MOCK`, `ACCOUNTING_VAT_RATE`, `COMPANY_IBAN`, `TAVILY_API_KEY`, `NEXT_PUBLIC_ADMIN_URL`, `NEXT_PUBLIC_GIRIS_URL`.
  - Yalnızca Production: `PAYMENT_PROVIDER`, `EINVOICE_USERNAME`, `EINVOICE_PASSWORD`.
  - Development + Preview: `GEMINI_API_KEY`, `GEMINI_MODEL`, `AI_ENABLED`; yalnızca Preview: `SCRAPER_AI_ENABLED`.
  - `DATABASE_URL`, `FIREBASE_*`, `RESEND_API_KEY`, `CRON_SECRET`, `NEXTAUTH_SECRET` kapsamları bu yanıtta okunamadı (kısaltılmış). Preview'ın production DB'sine bağlı olduğu GÖREV 01.1'de build logundan (pooler adresi) görüldü. Projede `DIRECT_URL`/`DIRECT_DATABASE_URL` görülmedi (migration doğrudan adresi pooler adresinden türetiyor).
  - Not: Preview'da `PAYMENT_PROVIDER` tanımsız olduğundan varsayılan `iyzico` (NODE_ENV=production) — kod koruması bu yüzden kritik.
- **Rollback:** Vercel'de önceki production deployment'lar "rollback candidate" olarak işaretli. Promote ve rollback dashboard'dan veya Vercel MCP ile yapılabilir (onay gerekir).

## Neon PostgreSQL
- **Bağlantı:** Tek env `DATABASE_URL` (Neon pooler URL). Şemada `directUrl` yok.
  - Migration script'i pooler URL'inden `-pooler` kısmını çıkararak direct URL türetiyor (`scripts/migrate-deploy.ts:31-37`) ya da `DIRECT_DATABASE_URL` kullanıyor.
- **Sağlık uçları:** `/api/health` (liveness, DB'siz), `/api/health/ready` (readiness: `SELECT 1`, 10 sn önbellek, single-flight, 2 sn zaman aşımı, 60/dk/IP; 200/503; yanıtta yalnızca durum + ortam adı). `/api/auth/health` auth yapılandırma kontrolüdür, DB'ye bakmaz. Uptime izleyicisi `/api/health/ready`'yi 1–5 dk aralıkla çağırmalı.
- **Prisma client:** `lib/db/prisma.ts` — süreç başına tek istemci (production dahil `globalThis`), `lib/db/connection-policy.ts` bağlantı politikası ile genişletilmiş (2026-12-07, GÖREV 01):
  - `buildDatasourceUrl`: env'de açıkça yoksa `pgbouncer=true` ve `max_idle_connection_lifetime=60` ekler. `connection_limit` / `pool_timeout` değiştirilmez (production'da Prisma varsayılanı: limit 5, timeout 10 sn — hata mesajlarından).
  - Ölçülen Prisma 6.19.3 davranışı (yerel PostgreSQL 16): varsayılan modda ölü bağlantı `findFirst`/`findMany`/`create`/ham sorgu hatasında havuzdan **atılmıyor** (istemci kalıcı P1017); `pgbouncer=true` modunda ilk hatada atılıyor.
  - Yalnızca P1017'de havuz `SELECT 1` sondalarıyla temizlenir (en fazla 10, single-flight); P1001'de sonda/tekrar yok. Yalnızca okumalar bir kez yeniden denenir. Yazmalar ve `$transaction` asla tekrar edilmez. P2024 tekrar edilmez.
  - Log: `[db] connection_error {"code","model","operation","durationMs","retry","healProbes","healthy"}` — Vercel loglarında bu metinle aranır.
  - `ensureDbConnection()` artık no-op (127 dosya / 321 çağrı duruyor; envanter ve temizlik ROADMAP P2).
  - Entegrasyon testleri: `npm run test:integration` (yalnızca yerel DB; `DB_INTEGRATION_URL` + `DATABASE_URL`).
- **Neon/Prisma uyumluluk denetimi (GÖREV 01.1, resmi Prisma ve Neon dokümanları + yerel ölçüm):**

| Konu | Durum |
|---|---|
| Pooled URL | Production `DATABASE_URL` Neon `-pooler` adresi (build logundan; değer okunmadı). Neon pooler = PgBouncer, transaction mode, `max_client_conn=10000`, `default_pool_size=0.9×max_connections`, `max_prepared_statements=1000`, `query_wait_timeout=120` |
| Direct URL | Migration `scripts/migrate-deploy.ts`: `DIRECT_DATABASE_URL` ya da `-pooler` ve `pgbouncer` çıkarılarak türetilir; `buildDatasourceUrl` migration'da kullanılmaz → `pgbouncer=true` direct/migration bağlantısına uygulanmaz |
| `pgbouncer=true` | Çalışma zamanı istemcisine eklenir (env'de yoksa). Prisma dokümanı ≥1.21'de önermiyor; ölçüm nedeniyle korunuyor (`docs/DECISIONS.md`). Etkisi: prepared statement önbelleği kapalı |
| Prepared statements / statement cache | `pgbouncer=true` ile Prisma isimsiz statement kullanır, önbellek yok; `statement_cache_size=0` ölçümde kurtarmaya etki etmedi |
| `connection_limit` / `pool_timeout` | Prisma varsayılanı (5 / 10 sn); değiştirilmedi. Fluid Compute'ta instance başına havuz; toplam bağlantı = instance × 5, PgBouncer önünde sorun değil |
| `connect_timeout` | Prisma varsayılanı 5 sn; env'de verilip verilmediği BLOCKED (değer okunmadı) |
| `max_idle_connection_lifetime` | 60 sn (env'de yoksa) |
| SSL | Neon `sslmode=require` zorunlu; URL'de olduğu varsayılıyor, BLOCKED (değer okunmadı) |
| Neon compute autosuspend, aktif bağlantı, yavaş sorgu | BLOCKED (Neon MCP yetkilendirilmedi) |

- **Rollback planı (GÖREV 02/03 → production; 2026-12-08, kullanıcı kararı):**
  - Birincil rollback hedefi: GÖREV 01 sürümü `83f6044` / `dpl_DsJFRuDgxmx2PvQ8Hnap7Z4NiPsE` (af01792'ye doğrudan dönülmez).
  - **Finansal veriler silinmez:** `payment_captures`, `payment_refunds`, `payment_refund_items`, `provider_*` mutabakat tabloları, enum'lar, audit kayıtları ve `_prisma_migrations` satırları rollback'te KORUNUR. Tablo/enum DROP, migration geçmişini elle silme, `migrate reset`, `db push --force-reset` YOK. Düzeltme yalnızca ileri yönlü, veri kaybı olmayan migration ile.
  - 83f6044 yeni tabloları okumaz/yazmaz → şema ile uyumlu; ancak rollback sonrası yeni kayıtlar işlenmez: (1) açık `pending/processing` iadeler `markStaleRefunds` olmadan kalır → finans ekibi iyzico panelinden kontrol eder, kayıtlar sonra yeni sürümle kanıtla kapatılır; (2) `captured`/`refund_required` tahsilatlar beklemede kalır (para kaybolmaz, defterde görünür); (3) GÖREV 03 cron'u eski kodda yoktur (`vercel.json` eski deployment'ınki geçerli) → kendiliğinden durur; (4) callback ucu eski sürümde de aynı token tabanlı doğrulamayı kullanır → uyumlu.
  - Başarısız/yarım migration: kilit alınamazsa transaction geri alınır, build başarısız olur, production eski sürümde kalır. Kurtarma Prisma v6 resmi yöntemi: `prisma migrate resolve --rolled-back <migration>` sonra yeniden deploy (https://www.prisma.io/docs/orm/v6/prisma-migrate/workflows/patching-and-hotfixing). Uygulanmış migration geri alınmaz.
  - Ön koşul: Neon PITR/geri yükleme penceresi doğrulanmadan finansal migration içeren deploy yapılmaz (şu an BLOCKED).
- **Rollback planı (GÖREV 01 → production):**
  - Şu anki production: `dpl_8JLwdRHpQseHy1Dxt3MJZkRYD3Qu` (commit `af01792`, rollback candidate; 2026-12-07 GÖREV 01.2'de yeniden doğrulandı). Aday: dalın merge commit'i (yeni migration yok → şema geri alma gerekmez).
  - **Rollback yalnızca kodu geri alır:** deploy sonrası oluşan siparişler, ödemeler, biletler, faturalar, gönderilen e-posta/push ve DB satırları geri alınmaz. Rollback kararı sonrası bu kayıtlar ayrıca (salt okunur sorgularla) incelenir.
  - Bu sürümle değişen build ayarı: `vercel.json` `installCommand: npm ci` (rollback eski deployment'ı kullandığı için etkilenmez).
  - Yöntem: Vercel "Instant Rollback" (dashboard ya da Vercel MCP `request_rollback`) ile `dpl_8JLwdRH…`'a; ardından `main`'de revert commit'i. Kod geri alınınca DB'de geri alınacak değişiklik yok (yalnızca `feed_views` satırları ve sayaç artışları kalır).
  - Rollback koşulları (trafiğe göre normalize; önceki taban: 90 günde 12 P1017/P2024 olayı ≈ 0,13/gün): 5xx oranı deploy öncesi 24 saatlik ortalamanın 2 katını aşarsa; herhangi bir ödeme callback'inde 500 (`callback_failed` audit logu) veya bilet üretilmemiş ödenmiş sipariş; `[db] connection_error` içinde `healthy:false` tekrarlanırsa ya da P2024 1 saatte 3'ü geçerse; cron 300 sn zaman aşımı; feed/etkinlik sayfalarında p95 yanıt süresi 2 katına çıkarsa.
  - Gözlem: **15 dk** — deploy READY, **`/api/health/ready` → `"environment":"production"` ve `"database":"ok"`** (değilse canlı ödeme korumasının ödemeleri reddedeceği anlamına gelir → anında rollback), loglarda `BF_LIVE_OPERATION_BLOCKED` / `BF_PREVIEW_READ_ONLY` olmamalı, organizatör panelindeki zengin metin editörü açılmalı (tiptap güncellemesi), ana sayfa/etkinlik/feed/giriş 200, runtime errors boş, `[db] connection_error` araması. **1 sa** — 5xx oranı, P1017/P2024 sayısı, `/api/feed/*/view` 2xx/429 oranı, varsa ödeme callback'leri. **24 sa** — 07:00 ve 15:00 UTC hatırlatma cron'ları, `expire-orders`, `gate-open-reminders`, gece muhasebe cron'u süreleri. **7 gün** — P1017/P2024 toplamı (hedef: tabandan düşük), `healProbes` dağılımı, maliyet (Fluid Active CPU, ISR Writes). İzleme sürekli değildir: bu kontroller elle (Vercel logları/MCP) yapılır.
- **Neon MCP bağlantısı (BLOCKED — kullanıcı işlemi gerekir):**
  1. claude.ai → Ayarlar → Bağlayıcılar (Connectors) → Neon → Bağlan; OAuth ekranında yalnızca BiletFeed'in Neon projesini/organizasyonunu seçin. Bu oturumda Neon eklentisi "kimlik doğrulama gerekiyor" durumunda.
  2. En düşük yetki: Neon MCP OAuth hesap düzeyinde yetki verir (proje oluşturma/silme dahil araçlar içerir). İlk aşama için önerilen: MCP'yi yalnızca okuma araçlarıyla kullanmak ve her yazma aracını onaysız çalıştırmamak; mümkünse Neon'da yalnızca bu projeye erişimi olan ayrı bir üye/organizasyon. Veritabanı düzeyinde ayrıca salt okunur rol: `CREATE ROLE bf_readonly LOGIN PASSWORD '…'; GRANT pg_read_all_data, pg_monitor TO bf_readonly;` (`pg_monitor` → `pg_stat_activity`/`pg_stat_statements` okuma). Rol parolası sohbete yazılmaz.
  3. Erişim sonrası salt okunur kontrol listesi: PostgreSQL sürümü (`SHOW server_version`), compute boyutu/autoscaling ve autosuspend süresi (konsol/API), aktif bağlantılar (`SELECT state, count(*) FROM pg_stat_activity GROUP BY 1`), uzun sorgular (`… WHERE state<>'idle' AND now()-query_start > interval '30 s'`), yavaş sorgular (`pg_stat_statements` varsa `ORDER BY mean_exec_time DESC LIMIT 20`), `connect_timeout`/`sslmode` (URL parametreleri, değer raporlanmadan), DB boyutu (`pg_database_size`), index kullanımı (`pg_stat_user_indexes` idx_scan=0) ve eksik index (`email_deliveries(order_id, template)`), kaynak tüketimi ve günlük/aylık maliyet (Neon konsolu → Billing/Usage).
  4. Ödeme tutarlılığı (salt okunur, GÖREV 03 öncesi envanter; hiçbir kayda müdahale edilmez):
     - Ödenmiş ama biletsiz: `SELECT id, created_at, payment_provider FROM orders o WHERE status='paid' AND deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM purchased_tickets t WHERE t.order_id=o.id);`
     - Tahsil edilmiş olabilecek iptaller: `SELECT id, created_at FROM orders o WHERE status='cancelled' AND payment_id IS NOT NULL AND deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM purchased_tickets t WHERE t.order_id=o.id);` → her biri iyzico panelinden (retrieve) doğrulanmalı.
- **Preview için izole veritabanı (öneri, onay bekliyor):** Neon branch (copy-on-write; production'dan anlık kopya). Maliyet: branch'in yalnızca farklılaşan verisi depolama olarak, compute'u çalıştığı süre kadar ücretlenir; Neon planındaki branch kotası içinde kalır (plan/kota konsolda doğrulanmalı). **KVKK:** normal branch gerçek müşteri verisini (e-posta, telefon, sipariş) içerir → Preview'a doğrudan verilmemeli. Önerilen: *schema-only branch* (veri kopyalamaz) + sentetik test verisi (`npm run db:seed`), ya da branch üzerinde anonimleştirme. Bağlandıktan sonra Preview kapsamında `DATABASE_URL` ve `PREVIEW_DB_ISOLATED=true` tanımlanır (production değişkenlerine dokunulmaz).
- **Preview DB izolasyonu — kurulum adımları (GÖREV 02 AŞAMA 3; Neon erişimi BLOCKED, kullanıcı işlemi):**
  1. Maliyet kontrolü: Neon konsolunda planın branch/compute kotasını kontrol edin; ek ücret çıkacaksa önce onay.
  2. Neon → Branches → *Create branch* → **Schema only** (veri kopyalanmaz; KVKK). Ad: `preview`. Compute: en küçük boyut, autosuspend açık.
  3. Branch'te ayrı bir rol oluşturun (ör. `preview_app`); production rolünün parolası Preview'a verilmez. Pooled bağlantı adresini alın.
  4. Şema: migration'lar baseline varsaydığından boş DB'ye `migrate deploy` çalışmaz (yerelde doğrulandı: "organizers does not exist"). Schema-only branch şemayı zaten taşır; değilse `prisma db push` + tüm migration'lar için `prisma migrate resolve --applied` (GÖREV 04 baseline bunu düzeltecek).
  5. Sentetik veri: kullanıcı, organizatör, etkinlik, bilet tipi, sipariş, ödeme — `npm run db:seed` veya ayrı sentetik betik; gerçek müşteri verisi kopyalanmaz.
  6. Vercel → Environment Variables → **yalnızca Preview** kapsamı: `DATABASE_URL` (branch), `PREVIEW_DB_ISOLATED=true`. Production kapsamına dokunulmaz; Preview'da production DB/migration kimlik bilgisi kalmamalı (ör. paylaşılan "All Environments" kayıtları Preview'dan ayrılmalı).
  7. Doğrulama: Preview `/api/health/ready` → `environment: preview`, `database: ok`; bir yazma akışı (giriş) çalışmalı; production'da yeni satır oluşmamalı.
  - **Öneri (kod, onaysız uygulanmadı):** izolasyon yalnızca `PREVIEW_DB_ISOLATED` bayrağına dayanmasın; production DB host'u ayrı bir değişkende tutulup Preview'da `DATABASE_URL` host'u bununla eşleşirse bayrak yok sayılsın (yanlış yapılandırmada salt okunur kalır).
  - **Neon salt okunur denetim rolü (AŞAMA 11 için):** `CREATE ROLE audit_ro LOGIN ...; GRANT CONNECT ...;` ve yalnızca kişisel veri içermeyen görünümlere `SELECT` (ör. `orders(id, status, total, paid_at, payment_provider)`, `purchased_tickets(order_id, status)`, `payment_captures`, `payment_refunds`); tablolara doğrudan izin verilmez. Rapor yalnızca toplam sayılar.
  - **Entegrasyon kapsamı (Preview):** Firebase Auth — aynı proje (oturum açma okunur; yazma izole DB'ye); Storage — Admin SDK yüklemeleri Preview'da DB salt okunurken kayıt oluşmaz, izole DB'de ayrı bucket/önek önerilir; e-posta (Resend) ve FCM — `PREVIEW_OUTBOUND_MESSAGES` olmadan gönderilmez; AI (Tavily/LLM) — Preview kapsamındaki anahtarlar ücret doğurabilir, ayrı/limitli anahtar önerilir; cron — Vercel cron yalnızca production'da çalışır; webhook/callback — iyzico callback'i Preview URL'sine yalnızca sandbox ödemesiyle gelir.
- **Şema:** 66 model, 36 enum (`prisma/schema.prisma`; GÖREV 02 dalında 68 model, 38 enum). Migration'lar `prisma/migrations` altında, 38 adet (GÖREV 02 dalında 39). Baseline yok; temel tablolar `db push` ile kurulmuş.
- **Yerel geliştirme:** `docker-compose.yml` (Postgres 16) ve `.env.local`.
  - `npm run db:push`, `db:migrate`, `db:seed`, `db:studio`: hepsi `dotenv -e .env.local` ile çalışıyor.
- **Erişim durumu (2026-12-07):** Neon MCP yetkilendirmesi bekliyor (claude.ai bağlayıcı ayarları); canlı DB incelenemedi. Önceki not: Neon MCP'ye bağlanılamadı. Proxy'nin reddettiği istek için mcp.neon.tech ve console.neon.tech'e izin veren "biletfeed" ortamı oluşturuldu; yeni oturumda Neon MCP ile salt okunur şema ve istatistik incelemesi yapılabilir.

## Storage (medya)
- **Altyapı:** Firebase Storage, bucket `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET` (veya `FIREBASE_STORAGE_BUCKET`).
- **Sunucu tarafı yükleme:** `lib/firebase/admin-storage.ts`, Admin SDK ile çalışıyor; URL'ler public download-token ile üretiliyor. Fonksiyonlar ve yolları:

| Fonksiyon | Yol |
|---|---|
| `uploadEventCoverFromBuffer` | `events/{platform}/{eventId}/cover.*` (scraper; şu an hiçbir yerden çağrılmıyor) |
| `uploadUserAvatarFromBuffer` | `users/{userId}/avatar.*` (`app/api/users/profile/avatar`) |
| `uploadOrganizerEventCover` | `events/organizer/org-{id}-{rand}/cover.*` (`app/api/organizer/upload-image`) |
| `uploadAdminImage` | events, feed, banners (`app/api/admin/upload-image`) |
| `uploadAdminFeedMedia` | `app/api/admin/feed/upload`; 30 MB video, Vercel'in 4,5 MB gövde sınırı nedeniyle başarısız olur |
| Sanatçı görseli | `app/api/artists/[id]/image` |
| Mekan haritası | `app/api/organizer/venue-map` |

- **İstemci tarafı:** `lib/firebase/storage.ts` → `uploadEventImage` (client SDK).
- **Doğrulama:** `lib/security/image-upload.ts` dosyası 5 MB sınırı ve magic-byte kontrolü uyguluyor. Feed görselleri sharp ile WebP'ye çevriliyor.
- **Storage kuralları:** `firebase/storage.rules` (repodaki sürüm).
  - Production'daki yayınlı kural (2026-12-06 Firebase'den okundu): **tüm yollar kapalı**. Repo dosyası bununla eşitlendi. Yüklemeler Admin SDK ile (kuralları atlar), görseller download token'lı URL ile sunulur; istemci SDK'sı Storage kullanmaz. İstemciden yükleme eklenirse kural açılıp `firebase deploy --only storage` ile yayınlanmalı.
  - Production'a yayınlanmış kuralların bu dosyayla aynı olup olmadığı Firebase erişimi olmadığı için doğrulanamadı.
- **Harici görseller:** Scraper görselleri kaynak sitelerden doğrudan bağlanıyor (hotlink). `next.config.ts` `remotePatterns` Bubilet, Biletix, Passo, Biletino, S3, Unsplash, Cloudinary ve Imgur'a izin veriyor.
- **Next Image:** AVIF/WebP, `minimumCacheTTL` 7 gün.
