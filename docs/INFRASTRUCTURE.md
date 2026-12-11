# BiletFeed — Altyapı envanteri (2026-12-08)

Bu dosya mevcut altyapının **salt okunur** envanteridir. Hiçbir servis/proje oluşturulmadı, silinmedi veya yapılandırması değiştirilmedi. Sır değerleri yazılmaz; yalnızca değişken **adları**. Ayrıntılı tarihçe: `docs/kb/00-altyapi-vercel-neon-storage.md`.

Durum etiketleri: **DOĞRULANDI** (bu oturumda araçla/HTTP ile görüldü) · **KODDAN** (repodan çıkarıldı, canlıda doğrulanmadı) · **BLOCKED** (erişim yok — aşağıda nasıl açılacağı yazılı).

## 1. Firebase

| Konu | Durum | Bilgi |
|---|---|---|
| Production proje ID | DOĞRULANDI (herkese açık JS paketi, `GoogleService-Info.plist`) | `biletfeed`; authDomain `biletfeed.firebaseapp.com`; sender `716083711362` |
| Uygulamalar | KODDAN | Web; iOS `com.biletfeed.app`, `com.biletfeed.giris` (Capacitor) |
| Auth sağlayıcıları | KODDAN | E-posta/şifre, Google, Apple (`lib/firebase/google-auth.ts`, `apple-auth.ts`). Konsoldaki etkin liste, authorized domains, şablonlar: **BLOCKED** |
| Sunucu doğrulaması | KODDAN | ID token REST `accounts:lookup` (`lib/auth/verify-id-token.ts`) + kendi HMAC oturum çerezi |
| Admin SDK | KODDAN | `lib/firebase/admin.ts` — `FIREBASE_ADMIN_*` / servis hesabı env'leri (custom token, avatar, kullanıcı servisi, Storage yükleme) |
| Storage bucket | DOĞRULANDI (paket) | `biletfeed.firebasestorage.app` |
| Test / staging Firebase projesi | **YOK** (bilinen) | Ayrı proje görülmedi. Yeni proje açılmadı (talimat) |
| Emulator | DOĞRULANDI (yerel) | `demo-biletfeed-auth` demo projesi — buluta hiç bağlanmaz, ücretsiz, hesap gerektirmez. `docs/testing/auth-emulator.md` |

**Erişim (BLOCKED):** Firebase MCP / CLI oturum açmamış. Salt okunur erişim için:
1. Firebase Console → Proje ayarları → Kullanıcılar ve izinler → bir Google hesabına **Viewer** (Görüntüleyici) rolü verin (Owner/Editor gerekmez).
2. Bu hesapla `firebase login` (Claude Code masaüstü/yerel oturumda) veya Firebase eklentisinin oturum açma adımı. Bulut oturumunda tarayıcı yoksa `firebase login --no-localhost`.
3. Görüntülenecekler: Authentication → Sign-in method (sağlayıcılar), Settings → Authorized domains, Storage → Rules (yayınlı kural == `firebase/storage.rules` mi).

## 2. Neon PostgreSQL

| Konu | Durum | Bilgi |
|---|---|---|
| Bağlantı | KODDAN + build logu | Tek `DATABASE_URL` (Neon `-pooler`), migration için direct adres türetilir (`scripts/migrate-deploy.ts`) |
| Proje / plan | KULLANICI DOĞRULADI (2026-12-09, Neon Console) | `biletfeed`, plan **Launch** |
| PostgreSQL / bölge | KULLANICI DOĞRULADI | **PostgreSQL 18**, AWS Europe Central 1 (Frankfurt) — Vercel fra1 ile aynı bölge, değişiklik gerekmez |
| Branch'ler | KULLANICI DOĞRULADI | Yalnızca `production` (ilk kontrol); snapshot / otomatik snapshot planı yok |
| Compute | KULLANICI DOĞRULADI | 0.25–2 CU |
| History retention (PITR) | KULLANICI DOĞRULADI | **7 gün** (6 saatten yükseltildi, Backup & Restore ekranında doğrulandı — tekrar yapılmayacak) |
| Boyut | KULLANICI DOĞRULADI | ~126 MB |
| Migration geçmişi (production) | DOĞRULANDI (build logu `dpl_C2xrJWfaXceFsNru342fewTp36VH`) | 38 migration, bekleyen yok. Repo geçmişi boş DB'den başlatılamaz (ilk migration mevcut tabloları varsayar); provalar main şemasından başlatılır |
| Araçla erişim | **BLOCKED** | Neon MCP OAuth bekliyor (yerel testler PG16; PG18 ikilisi hazır, yerel sunucu izni bekliyor) |
| Migration geçmişi | KODDAN | `prisma/migrations` (yalnızca production build'inde uygulanır) |
| dev/test/staging branch | DOĞRULANDI (Neon MCP, 2026-12-11) | `staging-launch-03` (schema-only, sentetik veri) ve `g02-prova-20261210` (production kopyası, Preview'a verilmez). `neon.timeline_id`: production `58c682ea…`, staging `af449a13…` — farklı |
| Preview ↔ DB | DOĞRULANDI (kod + Vercel env adları) | Yalnız `staging/launch-03` dalına özel `DATABASE_URL` + `PREVIEW_DB_ISOLATED=true` var. Genel Preview'ın `DATABASE_URL` hedefi Vercel yanıtı kırpıldığı için okunamadı; **production varsayılır** → salt okunur. FAZ 7.1'den itibaren `PREVIEW_DB_ISOLATED=true` yalnız beyandır: ilk yazmadan önce `neon.timeline_id` okunur, production ise veya okunamıyorsa yazma engellenir (`lib/db/prisma.ts`). İsteğe bağlı `PREVIEW_EXPECTED_DB_TIMELINE` (staging kimliği) ile yalnız beklenen branch'e yazılır. Production branch'i geri yüklenip yeni timeline alırsa `KNOWN_PRODUCTION_DB_TIMELINES` / `PREVIEW_FORBIDDEN_DB_TIMELINES` güncellenmeli |
| Test branch'ini yeniden kullanma | Öneri | Varsa *schema-only* branch + sentetik veri. Gerçek müşteri verisi içeren branch Preview'a verilmez (KVKK). Bu oturumda tüm DB testleri **yerel PostgreSQL 16**'da yapıldı |

**Erişim (BLOCKED):** claude.ai → Ayarlar → Bağlayıcılar (Connectors) → Neon → Bağlan; OAuth'ta yalnızca BiletFeed organizasyonu/projesi. İlk kullanımda yalnızca okuma araçları (proje/branch listesi, `SHOW server_version`, PITR ayarı). DB düzeyinde salt okunur rol önerisi KB'de (parola sohbete yazılmaz).

## 3. Storage

| Konu | Durum | Bilgi |
|---|---|---|
| Bucket | DOĞRULANDI | `biletfeed.firebasestorage.app` (tek bucket; test/production ayrımı **yok**) |
| Klasörler | KODDAN | `events/…`, `users/{id}/avatar.*`, `feed/…`, `banners/…`, sanatçı ve mekan haritası yolları (`lib/firebase/admin-storage.ts`) |
| Kurallar | Repo: tümü kapalı; canlı eşitlik **BLOCKED** | Yüklemeler Admin SDK ile; sunum download-token URL'leriyle |
| Emulator | Kullanılmadı | Auth E2E'de Storage kapalı tutuldu (preflight demo bucket ister) |

## 4. Vercel (proje `biletfeed`, ekip `shenteam1`, fra1)

Env karşılaştırması — `filter_project_envs` (decrypt=false) **2026-12-08**: 100 kaydın yalnızca adı okunabilenler. Yanıt kısaltıldı; `DATABASE_URL`, `FIREBASE_*`, `NEXT_PUBLIC_FIREBASE_*`, `NEXTAUTH_SECRET`, `CRON_SECRET`, `RESEND_API_KEY` kapsamları **okunamadı** (tam tablo: Vercel → Settings → Environment Variables).

| Değişken (ad) | Production | Preview | Development |
|---|:-:|:-:|:-:|
| `UPSTASH_REDIS_REST_URL` | ✓ | ✓ | ✓ |
| `UPSTASH_REDIS_REST_TOKEN` | ✓ | ✓ | — |
| `IYZICO_*`, `TOSLA_*`, `PARASUT_*` (9), `PAYMENT_PROVIDER` | ✓ | ✓ | — |
| `EINVOICE_ENABLED/SANDBOX/FAIL_SOFT/EFATURA_*`, `ACCOUNTING_VAT_RATE`, `COMPANY_IBAN` | ✓ | ✓ | — |
| `EINVOICE_USERNAME`, `EINVOICE_PASSWORD` | ✓ | — | — |
| `EINVOICE_PROVIDER` | — | ✓ | — |
| `FEED_DAILY_AUTOPUBLISH` | ✓ | — | — |
| `GEMINI_API_KEY`, `GEMINI_MODEL`, `AI_ENABLED` | — | ✓ | ✓ |
| `SCRAPER_AI_ENABLED` | — | ✓ | — |
| `TAVILY_API_KEY`, `NEXT_PUBLIC_ADMIN_URL`, `NEXT_PUBLIC_GIRIS_URL` | ✓ | ✓ | — |

Hangi ortam neyi kullanıyor:

| | Firebase projesi | Bucket | Veritabanı | Redis |
|---|---|---|---|---|
| Production | `biletfeed` | `biletfeed.firebasestorage.app` | Neon production (pooler) | Upstash (paylaşımlı) |
| Preview | `biletfeed` (aynı — ayrı proje görülmedi) | aynı | **aynı Neon DB, salt okunur koruma** | **aynı Upstash** |
| Development (yerel) | `.env.local`'e bağlı | — | docker-compose Postgres 16 | opsiyonel |
| Auth E2E (bu oturum) | `demo-biletfeed-auth` (emulator) | demo, kapalı | yerel PostgreSQL | yok |

**Riskler (değiştirilmedi, karar bekliyor):** Preview, production Redis'ini ve DB'sini paylaşıyor. DB yazmaları kodla engelli; Redis için böyle bir koruma yok (EventJoy production'da kapalı olduğundan şu an etkisi yok). Emulator değişkenleri Production/Preview'a **eklenmedi**; eklenirse build kasıtlı olarak başarısız olur (`assertNoEmulatorOnVercel`).

## 5. Eksik erişimler ve nasıl verilir (en az yetki)

| Ne | Neden | Nasıl |
|---|---|---|
| Firebase **Viewer** | Sağlayıcılar, authorized domains, yayınlı Storage kuralı | Console → Users and permissions → Viewer; ardından `firebase login` |
| Neon bağlayıcısı | Branch/PITR/PG sürümü envanteri | claude.ai → Ayarlar → Connectors → Neon (OAuth), yalnızca okuma araçları |
| Tarayıcı (Claude in Chrome veya masaüstü uygulaması) | Gerçek sağlayıcı (Google/Apple) giriş testleri, konsol ekranları | Chrome eklentisini bağlayın ya da oturumu Claude masaüstü uygulamasında açın; bulut oturumunda bilgisayar bağlı değildi |
| Vercel env tam listesi | MCP yanıtı kısaltıyor | Dashboard → Settings → Environment Variables ekran görüntüsü (değerler gizli) ya da `vercel env ls` |

Production yetkisi (yazma) **istenmez**; önce salt okunur erişim yeterlidir.

## 6. Oturum araçları (2026-12-09, bulut oturumu)

| Araç | Durum |
|---|---|
| Terminal, git, GitHub (`mehmetsentc/biletfeed`) | Var |
| Vercel MCP | Var (deployment, log, env adları — değerler okunmaz) |
| Firebase MCP | Oturum açılmamış (OAuth kodu gerekir) |
| Neon MCP | Kayıtlı, yetkilendirilmemiş (claude.ai bağlayıcı ayarı) |
| Bilgisayar / Chrome / Claude masaüstü tarayıcısı | **Yok** (bağlı bilgisayar yok) |
| Yerel PostgreSQL 16 + Firebase Auth Emulator + Playwright Chromium | Var (konteyner içi) |
| Yerel PostgreSQL 18 | İkili hazır; başlatma izin denetiminde reddedildi |
