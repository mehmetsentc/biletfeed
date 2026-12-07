# 00 — Altyapı: Vercel, Neon, Storage (2026-12-06 itibarıyla)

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
- **Rollback:** Vercel'de önceki production deployment'lar "rollback candidate" olarak işaretli. Promote ve rollback dashboard'dan veya Vercel MCP ile yapılabilir (onay gerekir).

## Neon PostgreSQL
- **Bağlantı:** Tek env `DATABASE_URL` (Neon pooler URL). Şemada `directUrl` yok.
  - Migration script'i pooler URL'inden `-pooler` kısmını çıkararak direct URL türetiyor (`scripts/migrate-deploy.ts:31-37`) ya da `DIRECT_DATABASE_URL` kullanıyor.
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

- **Rollback planı (GÖREV 01 → production):**
  - Şu anki production: `dpl_8JLwdRHpQseHy1Dxt3MJZkRYD3Qu` (commit `af01792`, rollback candidate). Aday: dalın merge commit'i (yeni migration yok → şema geri alma gerekmez).
  - Yöntem: Vercel "Instant Rollback" (dashboard ya da Vercel MCP `request_rollback`) ile `dpl_8JLwdRH…`'a; ardından `main`'de revert commit'i. Kod geri alınınca DB'de geri alınacak değişiklik yok (yalnızca `feed_views` satırları ve sayaç artışları kalır).
  - Rollback koşulları (trafiğe göre normalize; önceki taban: 90 günde 12 P1017/P2024 olayı ≈ 0,13/gün): 5xx oranı deploy öncesi 24 saatlik ortalamanın 2 katını aşarsa; herhangi bir ödeme callback'inde 500 (`callback_failed` audit logu) veya bilet üretilmemiş ödenmiş sipariş; `[db] connection_error` içinde `healthy:false` tekrarlanırsa ya da P2024 1 saatte 3'ü geçerse; cron 300 sn zaman aşımı; feed/etkinlik sayfalarında p95 yanıt süresi 2 katına çıkarsa.
  - Gözlem: **15 dk** — deploy READY, ana sayfa/etkinlik/feed/giriş 200, runtime errors boş, `[db] connection_error` araması. **1 sa** — 5xx oranı, P1017/P2024 sayısı, `/api/feed/*/view` 2xx/429 oranı, varsa ödeme callback'leri. **24 sa** — 07:00 ve 15:00 UTC hatırlatma cron'ları, `expire-orders`, `gate-open-reminders`, gece muhasebe cron'u süreleri. **7 gün** — P1017/P2024 toplamı (hedef: tabandan düşük), `healProbes` dağılımı, maliyet (Fluid Active CPU, ISR Writes). İzleme sürekli değildir: bu kontroller elle (Vercel logları/MCP) yapılır.
- **Şema:** 66 model, 36 enum (`prisma/schema.prisma`). Migration'lar `prisma/migrations` altında, 38 adet. Baseline yok; temel tablolar `db push` ile kurulmuş.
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
