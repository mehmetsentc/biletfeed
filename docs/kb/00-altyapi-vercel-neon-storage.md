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
- **Prisma client:** `lib/db/prisma.ts`, tekil (singleton) instance. Ayrıca `ensureDbConnection()` var: kopan bağlantıyı `SELECT 1` ile yokluyor, gerekirse `$disconnect`/`$connect` yapıyor (Neon idle timeout sonrası).
  - `connection_limit` ve `pool_timeout` ayarlanmamış; Prisma varsayılanı kullanılıyor ve runtime'da limit 5 görülüyor.
- **Şema:** 66 model, 36 enum (`prisma/schema.prisma`). Migration'lar `prisma/migrations` altında, 38 adet. Baseline yok; temel tablolar `db push` ile kurulmuş.
- **Yerel geliştirme:** `docker-compose.yml` (Postgres 16) ve `.env.local`.
  - `npm run db:push`, `db:migrate`, `db:seed`, `db:studio`: hepsi `dotenv -e .env.local` ile çalışıyor.
- **Erişim durumu:** Bu oturumda Neon MCP'ye bağlanılamadı. Proxy'nin reddettiği istek için mcp.neon.tech ve console.neon.tech'e izin veren "biletfeed" ortamı oluşturuldu; yeni oturumda Neon MCP ile salt okunur şema ve istatistik incelemesi yapılabilir.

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
