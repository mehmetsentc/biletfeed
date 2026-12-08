# Değişiklik Günlüğü

## 2026-12-08 — GÖREV 06.4 keşif motorunun tamamlanması (dal `feat/gorev-06-discovery-engine`, production'a ALINMADI, release BLOCKED)
- İzmir pilotu izole yerel DB'de gerçek API ile (`scripts/discovery/isolated-pilot.ts`); kesme işareti onarımı, lisanssız görsel yerine kategori yer tutucusu.
- Onaylı etkinlikte önemli değişiklik yeniden editoryal onaya (`seo.pendingRevision`), atlama koruması, satılmış bilette satış şekli kilidi, onaylı değişiklikte bilet sahibi duyurusu.
- Acil iptal/erteleme bildirimi (organizatör paneli + API), sistem duyuruları organizatörce silinemez.
- Admin onay ekranında bekleyen değişiklikler.
- Açık temada resmî `logo-mono-black` (bilet PDF/e-posta/JSON-LD dahil), `brandAssetsVersion` 24.
- Testler: 528 birim (42 atlanan = DB'siz entegrasyon dosyaları), 42 entegrasyon.


## 2026-12-08 — GÖREV 06.3 izinli kaynaklar (dal `feat/gorev-06-discovery-engine`, production'a ALINMADI)
- Kaynak envanteri v2: tür/lisans/atıf/görsel hakkı/kullanıcı onayı; izin teknik etkinleştirmeden ayrı (`sourceGate`, `publishGate`).
- İzmir BB açık veri adapter'ı (`lib/discovery/adapters/izmir.ts`), CC BY 4.0 atfı, görsel kopyalanmaz; gerçek API fetch_only doğrulaması.
- Ticketmaster Discovery API adapter'ı (anahtarsız pasif, sayfalama, pencere tabanlı artımlı senkron, kota/önbellek, affiliate yalnız yapılandırılmış tabanla).
- Devam eden etkinlik (`notEndedWhere`, `isPubliclyListable`), CTA çözümleyici (`lib/events/cta.ts`), kaynak atıf bileşeni, "Fiyat kaynakta".
- Organizatör satışsız listeleme modları + güvenli link kontrolü; admin editoryal etkinlik API'si (tekilleştirme 409).
- Admin kaynak merkezi: ayrık durum rozetleri, lisans/izin sütunu; dış linkli dahili etkinlik CTA düzeltmesi.
- Migration yeniden adlandırma `20261208000000` → `20261210000000` (finansal önek çakışması) + `20261210010000` enum ekleme.
- Marka: uygulama/mağaza ikonları Neon Lime/siyah, `logo-mono-black` varyantı.
- Testler: 515 birim, 37 entegrasyon (yerel PostgreSQL), yerel Playwright kontrolleri.


## 2026-12-08 — GÖREV 06.2 keşif motoru sertleştirme (dal `feat/gorev-06-discovery-engine`, production'a ALINMADI)
- Konum: kanıt öncelikli çözümleyici (`lib/discovery/location.ts`), İstanbul varsayılanı kaldırıldı, konumsuz kayıt → inceleme.
- Kaynaklar: envanter + izin durumu (`lib/discovery/sources.ts`), güvenli HTTP katmanı (`lib/discovery/http.ts`), kaynak bütçesi/yalıtım, çalıştırma kilidi (`run-lock.ts`), modlar `fetch_only/dry_run/import`.
- Güncellik v2, seans duyarlı eşleştirme (`dedupe-match.ts`), çok kaynaklı etkinlik kaydı.
- Migration `20261208000000_discovery_sources_review`: `event_external_sources`, `discovery_review_items` (yalnız ekleme).
- Admin: `/admin/etkinlikler/kaynaklar`, `/admin/etkinlikler/kapsama`, inceleme API'si.
- Güvenli dış bilet linki + "satıcı değildir" notu; doğrulanmamış fiyatta JSON-LD offers yok.
- 81 il şehir seçimi, İstanbul saat dilimli 16 keşif ön ayarı, boş il sayfası noindex.
- Düzeltme: tarama işi iç etkinliklerin kategorisini değiştiriyordu (`recategorizePublishedEvents({ externalOnly })`).
- Düzeltme: `fetchHtml` istemci paketine `node:async_hooks` sızdırıyordu → `lib/scraper/fetch-html.ts`.
- Testler: yeni birim testleri + `lib/scraper/sync.integration.test.ts` (yerel PostgreSQL).

## 2026-12-08 — Production release'ları ve GÖREV 06 başlangıcı

### Production (main)
- `f2cd70f` iyzico V1 iade hotfix — `dpl_4cczo3ux6dVabw7TfKeaGoxCKGNu`
- `95d5252` GÖREV 05 marka/design system — `dpl_HDSCjgCLb3LDdZzt8p1cVeucfoWq`
- `7835bcb` purge-all finansal veri koruması — `dpl_EJyt11Cmz6Xgf9y9sAqh87wJePkX`
- Üçünde de build logu "No pending migrations to apply", `/api/health/ready` ok. Ayrıntı: `docs/kb/06-gorev-06-kesif-motoru.md`.

### GÖREV 06 (dal `feat/gorev-06-discovery-engine`, production'a ALINMADI)
- `lib/discovery/`: 81 il sözlüğü + ilçe eşlemesi, yazma öncesi etkinlik doğrulaması, kaynakta kaybolan etkinlikler için güvenli güncellik planı (varsayılan `dry_run`).
- `sync.ts` entegrasyonu; rapor `scrape_runs.platform_stats._discovery`.
- 14 yeni birim testi.

## 2026-12-08 — GÖREV 05 marka kimliği, dal `feat/gorev-05-brand-design-system` (production'a ALINMADI)

- Resmi renkler merkezi tokenlara işlendi: Neon Lime `#D9F61A`, siyah `#000000`, beyaz `#FFFFFF` (`app/theme.css` v3, `lib/config/design-tokens.ts` → `brandColors`, `neonAlpha()`).
- Yeni semantik tokenlar: `surface`, `primary-hover/active`, `hover`, `active`, `focus-ring`, `disabled(-foreground)`, `information`, `error(-foreground)`, `*-foreground` durumlar, `accent-ink` (vurgu metni: açıkta siyah, koyuda neon).
- Koyu tema zemini tam siyah; koyu temada `accent-foreground` siyah-üstü-siyah hatası düzeltildi; odak halkası açık temada siyah + neon hale.
- Sabit eski renkler (`#DFFF00`, `#FF8A00`, `rgba(223,255,0)`, `rgba(255,138,0)`, `#050505`) kaldırıldı: bilet görseli/PDF/tasarım tokenları, banner motoru, feed kapağı, e-posta, platform teması, manifest, global-error, ödeme ekranlarının yalnız görsel sınıfları (ödeme mantığına dokunulmadı).
- Açık zeminde neon metin: yasal sayfalar, 404, feed etiketi, mobil-uygulama, mekanlar, destek hover → `text-accent-ink` / siyah.
- Favicon seti yeniden üretildi (hareketli "B" bilet, geometri aynı, #D9F61A + siyah zemin): `favicon.png`, `favicon-192.png`, `app/icon.png`, `app/apple-icon.png`, `app/favicon.ico`; `brandAssetsVersion` 23. Üretim betiği `scripts/brand/generate-favicons.py`. Kopya `* 2.png/ico` dosyaları silindi.
- `lib/config/design-tokens.test.ts`: theme.css ↔ TS senkronu ve WCAG AA kontrast testleri (18 test).
- `docs/DESIGN_SYSTEM.md` v3 olarak yeniden yazıldı.

## 2026-12-07 — GÖREV 01.2, dal `claude/dazzling-gates-ob9pb1` (production'a ALINMADI)

### Güvenlik — bağımlılıklar
- `npm audit` (kilit dosyası, tümü): 46 paket girdisi / 23 tekil advisory (2 kritik, 34 high-girdi) → 19 girdi / 17 advisory (0 kritik). Production ağacı: 43 → 19.
- vitest 3.2.7 → 5.1.2 (yalnızca geliştirme): tinypool GHSA-5gmw-xhrv-c9v3, GHSA-85c8-ppgw-ccpr (kritik), @vitest/mocker GHSA-82fw-gwwq-j7x9, GHSA-qxg6-89mg-rqv8. `vitest.config.ts`'e oxc JSX ayarı.
- @tiptap/* 3.27.1 → 3.35.2: GHSA-j95f-988m-3j2f (high, ReDoS), GHSA-cp6q-959q-f8rh; mevcut peer sürüm uyumsuzluğu giderildi.
- Vercel `installCommand`: `npm install` → `npm ci`.
- Kalan (ana sürüm gerektiren, production'da istek yoluyla erişilemeyen): postcss (next'in derleme bağımlılığı; GHSA-6g55-p6wh-862q, GHSA-r28c-9q8g-f849, GHSA-fxqj-rqcc-2cmp, GHSA-qx2v-qp2m-jg93), @grpc/grpc-js 1.9 (firebase istemci SDK'sı; GHSA-m9gg-hp2v-232j, GHSA-f596-whhp-79r4), effect / deepmerge-ts (Prisma CLI config; GHSA-7589-6fvf-x4pw, GHSA-ggr8-5vv4-36mx), qs / uuid (iyzipay → postman-request; GHSA-q8mj-m7cp-5q26, GHSA-x5fp-wj9c-mxmx, GHSA-4mjr-xmp4-gh2g, GHSA-6pq8-jhm2-2vcw, GHSA-w5hq-g745-h8pq), glob / minimatch (google-gax → rimraf; çalışma zamanında yüklenmiyor; GHSA-3g3m-2fjr-6pw4, GHSA-c6wh-w8c3-cv3g, GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4).

### Ortam izolasyonu
- `lib/runtime/deployment-env.ts`: `VERCEL_ENV` tabanlı, fail-closed korumalar. Preview/yerelde canlı ödeme, iade ve e-fatura reddedilir (iyzico yalnızca sandbox); Preview'da e-posta/push gönderilmez ve Prisma salt okunurdur (`PREVIEW_DB_ISOLATED`, `PREVIEW_OUTBOUND_MESSAGES` ile açılır). Production davranışı değişmez.
- `/feed` her render'da kategori upsert'i yapmıyor (yalnızca fark varsa).

### Sağlık
- `/api/health` (liveness) ve `/api/health/ready` (DB readiness; önbellek, single-flight, zaman aşımı, rate limit; hassas bilgi yok).

### Dokümantasyon
- STATUS, ROADMAP (finansal risk P1'leri, bildirim sistemi P1, analitik mimarisi ve kişiselleştirme P2, dağıtık rate limit P2), DECISIONS (ortam izolasyonu, feed metrik tanımı, bağımlılık politikası), KB 00 (env kapsamları, Neon MCP talimatı, Preview DB önerisi, health, rollback), KB 02 (iyzico sandbox kurulumu, ortam koruması).

## 2026-12-07 — GÖREV 01.1, dal `claude/dazzling-gates-ob9pb1` (production'a ALINMADI)

### Veritabanı
- Havuz temizliği ve okuma tekrarı yalnızca **P1017**'de; P1001'de (DB ulaşılamıyor) sonda yok, hata hemen döner. Temizlik **single-flight** (eşzamanlı istekler tek temizliği bekler). DB kapalıyken 50 istek: 500 sonda → 1 sonda.
- `pgbouncer=true` kararı gerçek PgBouncer 1.22 ile yeniden ölçüldü ve korundu (Prisma dokümanından bilinçli sapma, `docs/DECISIONS.md`).

### Ödeme
- **Düzeltme:** `failPendingOrder` artık siparişi `FOR UPDATE` ile kilitleyip durumu kilit sonrası okuyor; gecikmiş başarısız callback eşzamanlı ödenen siparişi iptal edemiyor. İptal güncellemesi yalnızca `pending` siparişlere.
- Entegrasyon testleri: başarısız callback, iptal sonrası geç tahsilat, fail/success yarışı, işlem sırasında bağlantı kopması, iki BELGELEME testi (mutabakat gerektiren durumlar).

### Dokümantasyon
- STATUS, ROADMAP (hatırlatma kapsama boşluğu, ESLint, ensureDbConnection envanteri, feed sayaç politikası), DECISIONS, KB (Neon/Prisma uyumluluk tablosu, rollback planı).

## 2026-12-07 — GÖREV 01, dal `claude/dazzling-gates-ob9pb1` (production'a ALINMADI)

### Veritabanı (P1)
- **Bağlantı politikası** (`lib/db/connection-policy.ts`): `pgbouncer=true` + `max_idle_connection_lifetime=60` (env'de açıkça verilmedikçe); P1017/P1001'de havuz temizleme; yalnızca okumalarda tek tekrar; yazma ve `$transaction` asla tekrar edilmez; P2024 tekrar edilmez; `[db] connection_error` yapılandırılmış log.
- Prisma singleton production'da da `globalThis`'te.
- `ensureDbConnection()` no-op (her isteğe ek `SELECT 1` ve eşzamanlı istekleri kesen `$disconnect` kaldırıldı).
- Feed görüntülenme sayacı ISR render'ından `POST /api/feed/[id]/view` uç noktasına taşındı.
- Hatırlatma cron'ları sıralı; push bildirimi beklenir (fail-soft); `gate-open-reminders` N+1 sorgusu kaldırıldı.
- Entegrasyon testleri: `npm run test:integration` (yerel PostgreSQL; bağlantı kesme, havuz dolması, eşzamanlı ödeme callback'leri).

### Dokümantasyon
- `docs/PROJECT_INSTRUCTIONS.md` (kalıcı proje talimatları), `docs/DECISIONS.md` (karar kaydı). Resmi marka rengi kararı: `#D9F61A`.

## 2026-12-06 — dal `claude/beautiful-goldberg-saldk7` (production'a alındı)

### Güvenlik
- **P0:** Doğrulanmamış e-posta ile mevcut hesaba (misafir alıcı, organizatör, admin) bağlanma engellendi; bootstrap süper admin yalnızca doğrulanmış e-postaya. İstemci doğrulama e-postası gönderir; kayıtta da gönderilir.
- **P0:** Kapı kodu artık `scope: 'scanner'` taşıyan, en fazla 24 saatlik, yalnızca tarama yetkili oturum açar. Panel/organizatör API'leri, custom-token ve admin yolları bu oturumu reddeder.
- next 15.5.29, zod 4.6.7, sharp 0.35.6 ve semver uyumlu audit düzeltmeleri (kritik: 2 → 0).
- JSON-LD `</script>` kaçışı; kapı terminali redirect sanitizasyonu; sanatçı düzenlemede sahiplik kontrolü.
- Tosla callback: zorunlu imza alanları, imzasız `echo`/`Amount`'a güvenmeme, timing-safe karşılaştırma.
- Admin: tüm sayfalarda sayfa düzeyi izin kontrolü (döngüsüz yönlendirme).
- Firebase Storage kuralları: repo dosyası production'daki "tamamen kapalı" kuralla eşitlendi (eski repo dosyası daha gevşekti; yayınlanmadı).
- Banner render ve bilet PDF görsel indirmede SSRF koruması.

### Ödeme
- `fulfillPaidOrder` sipariş satırı kilidi (çift bilet önleme).
- İadede atomik bilet sahiplenme (çift PSP iadesi önleme), hata durumunda geri alma.
- Kupon kullanım sayacı doğru kupona (organizatör + etkinlik) yazılıyor.
- Sona ermiş etkinliğe ve satışı başlamamış bilete satış yok.
- e-Fatura: production'da sessiz mock kaldırıldı.

### Site / UX
- Feed marka kapaklarında gömülü Noto Sans (tofu düzeltmesi).
- Gerçek 404 durum kodları; dinamik sitemap; geçmiş etkinlikte "Etkinlik sona erdi" ve JSON-LD'de teklif yok.
- `panel./sifremi-unuttum`, `destek./cerezler` vb. ana siteye yönleniyor.
- Ana sayfa boş durum; yanıltıcı metinler düzeltildi; marka adı "BiletFeed"; çift H1 ve başlık tekrarı; kırık şehir görselleri; uygulama modalı → alt banner; hero etiket kontrastı; `/profil` → `/giris`; konum izni.

### Feed
- **Günlük otomasyon** (her gün 07:00 TR, `feed-discovery` cron): yeni kaynak keşfi, AI editörle taslak, aynı haberlerin elenmesi (sanatçı + başlık benzerliği sezgisi ve AI editör kontrolü), görselsiz haberlerin elenmesi, en yeni 10 uygun haberin yayınlanması. Yayında tekrar eden haberler arşivlenir (ilk yayınlanan kalır). 3 günden eski bekleyen kuyruk öğeleri kapatılır, yayınlanmamış AI taslakları ve elenen tekrarlar silinir (soft delete; elle yazılan taslaklara dokunulmaz). Admin → Feed'de "Günlük otomasyonu şimdi çalıştır". Kapatma: `FEED_DAILY_AUTOPUBLISH=off`; kota: `FEED_DAILY_PUBLISH_LIMIT`.
- Harici (ör. Instagram CDN) kapaklar Firebase'e aynalanıyor; görsel indirme SSRF korumalı.
- Admin → Feed: "Son 30 günü oluştur ve yayınla" — son 30 günün bekleyen kuyruğu AI ile taslağa çevrilir, kapaklı taslaklar yayınlanır (kapaksızlar beklemede kalır).

### Altyapı
- Migration yalnızca production build'inde (Preview prod şemasını değiştirmez); advisory lock korunarak yeniden deneme.

### Dokümantasyon
- `CLAUDE.md`, `STATUS.md`, `ROADMAP.md`, `CHANGELOG.md`, `docs/kb/` eklendi; README yeniden yazıldı.
