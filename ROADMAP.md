# BiletFeed — Yol Haritası

Öncelik: **P0** acil güvenlik/veri · **P1** yüksek · **P2** orta · **P3** düşük. Tamamlananlar [`CHANGELOG.md`](CHANGELOG.md)'de.

## LAUNCH 01 — Ticari açılış (hedef 15.12 kontrollü, 23.12 profesyonel)
- [ ] `fix/launch-01-security` production (onay)
- [ ] `feat/launch-01-editorial-ops` production (onay); C uygulaması ayrı hash + onay
- [ ] Neon bağlayıcısı → schema-only staging (maliyet onayı) → GÖREV 02 + 03 migration provası (PG18)
- [ ] İzole staging Preview + iyzico Sandbox → 16 senaryo + FAZ 12 uçtan uca kabul
- [ ] Gerçek sağlayıcı auth S1/S2/S5/S7/S8 (tarayıcı bağlantısı)
- [ ] GÖREV 02 production migration (ayrı açık onay) → GÖREV 03
- [ ] MERSİS (`COMPANY_MERSIS_NO`), mali müşavir listesi, hukuk listesi (rapor §7–8)
- [ ] Pilot için manuel etkinlik iptal/erteleme + iade prosedürü (üründe toplu iade yok)
- [ ] QR çevrimdışı davranışı gerçek cihazda (uçak modu) doğrula
- [ ] Web'de `isCapacitor()` true dönüyor (Google/Apple web girişi) — S1/S2 ile birlikte
- Açılış sonrası: müşteri fatura sayfası, self-servis iade, etkinlik erteleme akışı, fatura/hakediş için DB tekillik kısıtı, Excel dışa aktarma

## Yayına alma (bu dal)
- [x] `claude/beautiful-goldberg-saldk7` → `main` (production, 2026-12-06)
- [ ] Bozuk feed kapaklarını yeniden üret (admin)
- [x] ~~Admin → Feed → "Son 30 günü oluştur ve yayınla" çalıştır~~ — GÖREV 07.1: bu işlem 06.12'de 706 haberi onaysız yayınladı; artık yalnızca taslak üretir. ÇALIŞTIRMAYIN (editör onayı olmadan).
- [ ] Production'da `EINVOICE_PROVIDER` değerini doğrula (gib + kimlik bilgisi yoksa faturalar artık "skipped")

## GÖREV 08 sonrası (onay bekliyor)
- [ ] GÖREV 08 dalının production'a alınması (kullanıcı onayı)
- [ ] P1 Firebase Auth SDK'sını kök layout'tan tembel yüklemeye almak (her sayfada ~40–45 KiB gzip; auth + native regresyon testi şart)
- [ ] P2 Upstash eski `redis` dışa aktarımını kaldır (`lib/subdomains.ts`, `lib/eventjoy/invitations.ts` → `getRedisClient()`)
- [ ] P2 Web font stratejisi (Inter alt küme önyükleme / `display: optional`) — tasarımla
- [ ] P2 Neon bölgesini doğrula (fra1 fonksiyonlarla aynı bölge mi)
- [ ] P2 Search Console Alan mülkü + sitemap gönderimi (sahibi)

## Görev sırası (kullanıcı onaylı, 2026-12-07)
- [x] **GÖREV 01** — P2024/P1017 DB stabilizasyonu (production, 2026-12-07)
- [x] **GÖREV 01.1** — Production readiness doğrulaması (production, 2026-12-07)
- [x] **GÖREV 01.2** — Güvenlik denetimi, ortam izolasyonu, release gate (production, 2026-12-07)
- [x] **GÖREV 01.3** — Release kontrolleri + production deploy `83f6044` (7 günlük gözlem 2026-12-14'e kadar açık)
- [ ] **GÖREV 02 / 02.1** — Finansal bütünlük (dal `claude/gorev-02-finansal-butunluk`, `f20fa9a`; kod hazır, **release BLOCKED**)
  - [ ] **Engel:** Neon geri yükleme/PITR ve yedek politikası doğrulaması (Neon MCP yetkisi veya kullanıcı panel ekran görüntüsü/eşdeğer güvenli yöntem)
  - [ ] Değişen migration içeriği (`20261208000000`, kuruş + kırılım tabloları) kullanıcı tarafından yeniden değerlendirilsin → onay
  - [ ] iyzico sandbox: ödeme (`itemTransactions`, imza), v1 tek/çok kırılım iadesi, kısmi iade, zaman aşımı, aynı `conversationId` ile tekrar gönderim
  - [ ] Sandbox sonrası sırayla: `IYZICO_SIGNATURE_MODE=enforce`, `IYZICO_MULTI_ITEM_REFUND_ENABLED`, `IYZICO_REFUND_API=v2`+`IYZICO_REFUND_V2_VERIFIED`, `CAPTURE_REFUND_ENABLED`; `AUTO_REFUND_ENABLED` en son ve ayrı onayla
  - [ ] Yayın sonrası izleme: readiness, P2024, P1017, 5xx, callback hataları, `captured`/`refund_required`/`manual_review` sayıları, `unknown` iadeler, ödendi-biletsiz, cron süreleri
  - [ ] Neon erişimi gelince salt okunur üretim denetimi (ödendi-biletsiz, iptal-tahsil, çift tahsilat; yalnızca toplam sayılar)
- [ ] **GÖREV 03** — iyzico mutabakatı + finansal kontrol merkezi (dal `claude/dazzling-gates-ob9pb1`, GÖREV 02'ye zincirli; kod hazır, production ayrı onay)
  - [ ] GÖREV 02 yayınından sonra; migration `20261209000000_provider_reconciliation` onayı
  - [ ] Sandbox: raporlama API'si saat dilimi, `transactionStatus`/`paymentStatus`/`refundStatus` kod anlamları, sayfa boyutu, hız sınırı, iade `transactionId` = detay `refundTxId` eşitliği
  - [ ] İlk production modu `dry_run` (varsayılan); birkaç gün temiz çıktıdan sonra `RECON_CRON_MODE=reconciliation`; `RECONCILIATION_REPAIR_ENABLED` ayrı onay
  - [ ] Geçmiş farklar otomatik düzeltilmez; bulgu kuyruğundan tek tek incelenir
  - [ ] Muhasebe sayfasındaki eski "Mutabakat (eşleşen)" etiketini (tahmini komisyon kaydı) yeniden adlandır
  - [ ] SDK `reportingTransactionDetails` paymentId eşlemiyor: siparişsiz ödeme için paymentId ile detay sorgusu gerekirse resmi API istemcisi değerlendir
- [ ] **GÖREV 04** — Baseline migration ve şema güvenliği
- [~] **GÖREV 05** — Marka kimliği ve merkezi design system standardizasyonu (P2, aşağıda) — dal hazır, production onayı bekliyor
- [ ] **GÖREV 06** — Harici etkinlik toplama, güncelleme ve doğrulama
- [~] **GÖREV 07** — Feed AI eğlence haber motoru — dal `feat/gorev-07-ai-entertainment-feed` hazır (migration yok), Preview + production onayı bekliyor
  - [x] Production'da `FEED_DAILY_AUTOPUBLISH=off` (GÖREV 07.1, 2026-12-08; `dpl_5AtyK6GCNQ5hKGrxFYeeJoTqx6CX`)
  - [x] GÖREV 07.1 güvenlik hotfix'i: AI yayın yasağı, onay parmak izi, hak matrisi, bütçe rezervasyonu, cron AI pasif, SSRF, prompt injection
  - [x] **720 yayındaki haber için karar:** kullanıcı geçici yayından kaldırma + editoryal inceleme onayladı; dry-run ve araç hazır (GÖREV 07.2)
  - [ ] **P0 — 07.2 release onayı** (görünürlük düzeltmesi + kurtarma servisi + SSRF dalı), ardından production dry-run → grup A uygulama onayı → grup B uygulama onayı
  - [ ] **Kapsam dışı 548 haber** (06.12 17:54–17:55, `docs/reports/feed-kapsam-disi-548-2026-12-06.csv`): ayrı inceleme ve karar
  - [ ] Token'lı Firebase kapak URL'leri yayından kalksa da erişilebilir: token iptali / karantina / değiştirme için ayrı rapor + onay
  - [ ] Aynalanmış üçüncü taraf kapakların marka kapağıyla değiştirilmesi (onaydan sonra; Firebase dosyası silinmeden önce referans kontrolü)
  - [ ] **Basın bülteni akışı boşluğu:** organizatör/PR için bülten gönderme yolu yok; bülten yalnızca admin "yeni haber"/brief ile girilebiliyor. Yeni organizatör paneli YAPILMADI (kapsam dışı); öneri: admin'de "bülten" kaynak türü + görsel hakkı beyanı alanı. GÖREV 06'ya bağımlı değil
  - [ ] Production DB doğrulama sorguları (Neon erişimi gelince; KB 05 → GÖREV 07.1)
  - [x] RSS: DNS rebinding penceresi IP sabitlemeli istemciyle kapatıldı (GÖREV 07.2, dal `fix/gorev-07-2-ssrf-dns-pinning`)
  - [ ] GÖREV 06 `discoveryFetch` → `pinnedFetch` entegrasyonu (06 main'e alınırken; `docs/security/ssrf-dns-pinning.md`)
  - [ ] Haber kaynakları için kullanım koşulu / robots / lisans değerlendirmesi (Türk RSS'leri, Pitchfork, Rolling Stone, NME, Billboard, Variety, MBW, Mixmag, RA, EDM.com, Beatport); ortaklık/lisans görüşmeleri
  - [ ] Basın bülteni gelen kutusu → `press_release` kaynağı
  - [ ] Feed bölüm kategorileri (Elektronik Müzik, Gece Hayatı, Kültür ve Sanat, Videolar, Magazin) admin tarafından açılması; şu an varsayılan kategorilere eşleniyor
  - [ ] Sosyal medya paylaşımı (X, Instagram, TikTok, Threads): yalnızca taslak metin mimarisi var; API anahtarı, hesap izni ve onay akışı gerekiyor
  - [ ] Ticketmaster Discovery API anahtarı (kullanıcı sağlayacak) — GÖREV 06 dalı
  - [ ] Production'dan önce mevcut AI haberlerinin olgu/görsel hakkı açısından gözden geçirilmesi (silme değil, gerekiyorsa arşiv)
- [ ] **GÖREV 08** — Mobil, masaüstü, SEO, erişilebilirlik ve performans denetimi (yalnızca yol haritası; kod başlamadı)
  - [ ] Feed: liste/detay sayfalarında LCP (kapak görseli boyutları, `sizes`), CLS (embed yer tutucuları), mobil tipografi
  - [ ] SEO: NewsArticle/VideoObject şema doğrulaması, arşivlenen haberlerin sitemap ve 410/redirect davranışı, kanonik URL
  - [ ] Erişilebilirlik: admin hak düğmeleri (aria-pressed, kontrast), klavye ile kaynak merkezi
  - [ ] Performans: `/api/feed` imleç sayfalama önbelleği, ISR süreleri, görsel CDN

## GÖREV 03.1 — Release engellerini kaldırma (2026-12-08)
- [x] Bağımsız iyzico V1 iade hotfix'i (`fix/iyzico-v1-refund-item-transactions`, migration yok) — testler yeşil
- [ ] Hotfix production onayı → merge → build logunda "No pending migrations" → `/api/health/ready`
- [ ] Neon kanıtı (KB 05 §4-A): proje, branch, PG sürümü, history window, restore aralığı
- [ ] `scripts/audit/prod-finance-readonly.sql` salt okunur rolle çalıştırılır (38 migration, drift, finansal tutarsızlık)
- [ ] İzole Preview DB (schema-only branch; maliyet onayı) → Preview env → `PREVIEW_DB_ISOLATED=true`
- [ ] iyzico Sandbox anahtarları (yalnızca Preview/Development) → KB 05 §8 test matrisi
- [ ] İmza `enforce` geçiş planı (KB 05 §7) — onaysız production'da açılmaz
- [ ] GÖREV 02 release sırası (12 adım, kullanıcı görevi 03.1 §9) → GÖREV 03 ayrı release, `dry_run`
- [ ] `purge-all` hard-delete yolunu incele (scraped etkinlik siparişleri + transaction/fatura siliniyor)

## Parasal veri tipi göçü (GÖREV 04 sonrası; şimdi UYGULANMAZ)
- **Envanter:** `orders.subtotal/total`, `order_items.unit_price`, `transactions.amount`, `bank_refund_requests.amount`, `payment_reconciliations.*_amount`, `ticket_types.price`, kupon/komisyon/muhasebe tutarları (`accounting_*`, `organizer_payouts`, `revenue_recognition`, fatura satırları) — tam liste `grep -n "Float" prisma/schema.prisma` ile çıkarılır.
- **Seçim:** yeni finansal defter kuruş `INTEGER/BIGINT` (GÖREV 02 ile uyumlu); mevcut tablolarda `*_minor BIGINT` yeni kolon (Decimal yerine — JS'de tam sayı aritmetiği, PSP metne çeviri tek noktada).
- **Hassasiyet:** TRY 2 ondalık; çoklu para birimi gelirse ISO 4217 minor-unit tablosu.
- **Dual-write:** bir sürüm boyunca Float + `_minor` birlikte yazılır; okuma Float'ta kalır.
- **Backfill:** `toMinor` (ondalık metin, 3. hane yuvarlama) ile parti parti, kilit süresi sınırlı, idempotent.
- **Karşılaştırma:** backfill sonrası tablo/organizatör/gün bazında Float toplamı ↔ `_minor` toplamı; fark ≠ 0 ise kayıt listesi, geçiş durur.
- **Yuvarlama politikası:** half-up, kalem bazında; dağıtımda kalan kuruş son kaleme (mevcut sepet davranışı).
- **Doğrulama:** okuma `_minor`'a geçmeden önce 7 gün gölge karşılaştırma.
- **Geri dönüş uyumu:** Float kolonları silinmez (en az bir sürüm); eski kod Float okumaya devam edebilir.

## GÖREV 01 sonrası izleme
- [x] Preview'da smoke test (GET; Preview production verisini kullanıyor)
- [x] Production deploy (2026-12-07 ~23:36 UTC); ilk 30 dk: runtime hatası 0, P1017/P2024 0
- [ ] 1 sa / 24 sa / 7 gün gözlem (elle; otomatik izleme yok) — plan: (`docs/kb/00-altyapi-vercel-neon-storage.md` → Rollback planı); 7 gün Vercel loglarında `[db] connection_error` ve P1017/P2024 sayısını izle (önceki: 90 günde 12 olay)
- [ ] Neon MCP yetkisi gelince: KB `00-altyapi` → "Neon MCP bağlantısı" kontrol listesi (sürüm, compute, autosuspend, bağlantılar, yavaş sorgular, boyut, index, maliyet) ve salt okunur ödeme tutarlılığı sorguları

## P1
- [ ] (GÖREV 02 dalında çözüldü, yayın bekliyor) **Finansal risk 1 — tahsil edilmiş ama biletsiz sipariş** (`status=paid`, bilet yok): otomatik onarılmıyor; callback `alreadyFulfilled` + 0 bilet döner (entegrasyon testinde BELGELEME). Tespit sorgusu ve iyzico `retrieve` ile doğrulama, güvenli bilet üretimi veya iade kararı → **GÖREV 03**. Mevcut production kayıtları: Neon erişimi olmadığı için kontrol edilemedi (BLOCKED).
- [ ] (GÖREV 02 dalında çözüldü, yayın bekliyor) **Finansal risk 2 — tahsil edilmiş ama bilet de iade de oluşmamış sipariş** (iptal edilmiş sipariş PSP'de tahsil edilmiş; kullanıcının aynı etkinlikte başka ödenmiş siparişi var → bilet üretilmiyor, iade işaretlenmiyor; ayrıca ödeme sonrası stok yetersizliği) → güvenli otomatik iade **GÖREV 02**, mutabakat **GÖREV 03**.
- [ ] Bu iki risk giderilip iyzico sandbox ile uçtan uca ödeme testleri tamamlanana kadar canlı bilet satışı "güvenli" olarak onaylanmaz.
- [ ] iyzico mutabakat cron'u: `pending` + ödeme oturumu olan siparişler için `retrieve` — temel sürüm GÖREV 02 dalında; ödenmiş siparişlerin PSP raporlarıyla günlük karşılaştırması GÖREV 03
- [ ] **Preview izolasyonu (kullanıcı onayı, Neon erişimi BLOCKED; adımlar KB 00):** izolasyon yalnızca ortam adından çıkarılmamalı — DB host'unun production host'u olmadığını da doğrulayan ek kontrol (öneri). Preview için Neon schema-only branch + sentetik veri, Preview kapsamında iyzico sandbox anahtarları; ardından `PREVIEW_DB_ISOLATED=true`. Kod koruması (salt okunur + canlı işlem engeli) GÖREV 01.2'de eklendi.
- [ ] **Bildirim/hatırlatma sistemi düzeltmesi** (mimari baştan yazılmadan):
  - 24 saat hatırlatması yanlış pencere: cron 07:00/15:00 UTC + 23–25 saat penceresi → yalnızca 06–08 / 14–16 UTC başlangıçlı etkinlikler; 2 saat (saatlik, 1,5–2,5 saat) ve kapı açılış (10 dk cron, 20 dk pencere → çift bildirim) hatırlatmaları da gözden geçirilecek
  - Europe/Istanbul saat dilimi: gösterim ve "yarın" hesapları; UTC ↔ yerel dönüşümlerinin tek yardımcıdan yapılması
  - Kullanıcı + etkinlik + şablon bazında tekillik (aynı etkinlikte birden fazla siparişi olan kullanıcıya tek bildirim), bildirim idempotency anahtarı
  - 100/200 `take` sınırının üstü için sayfalama; cron yarıda kesilirse kaldığı yerden devam ("gönderildi" kaydı ile)
  - Başarısız bildirimlerin sınırlı ve güvenli tekrarı (yalnızca gönderilmediği kesin olanlar), push/e-posta tercihlerine uyum
  - Bildirim kayıtları, cron çalışma süresi ve sonuç metrikleri (izlenebilirlik)
- [ ] Production'daki kalan bağımlılık açıkları (GÖREV 01.2 değerlendirmesi: hiçbiri production'da istek yoluyla erişilebilir değil) — çözümleri ana sürüm gerektiriyor, kullanıcı onayıyla ayrı görevler: Next.js 16 (postcss), Prisma 7 (effect, deepmerge-ts — yalnızca CLI), firebase istemci SDK'sının @grpc/grpc-js 1.9 bağımlılığı (sunucu tarafında kullanılmıyor), iyzipay → postman-request (qs/uuid; erişilmeyen fonksiyonlar)
- [x] DB havuzu / P2024-P1017 (GÖREV 01 — `connection_limit` bilerek değiştirilmedi; ölçüm sonrası gerekirse ayrıca karar)
- [x] Vercel build açıkları: kritik 2 → 0 (vitest 5), tiptap yaması, `npm ci` (GÖREV 01.2)
- [x] DB readiness ucu `/api/health/ready` (GÖREV 01.2)
- [ ] Uptime izleyicisini `/api/health/ready`'ye bağla (ücretsiz katman yeterli; ücretli servis onayla)
- [ ] Baseline migration + `migration_lock` (temel tablolar `db push` ile kurulmuş) (GÖREV 04)
- [ ] Onay sonrası düzenlemede yeniden onay (moderasyon)
- [ ] Gizli etkinlik / erişim şifresi: uygula (hash'li) veya UI'dan kaldır
- [ ] Bülten: abonelikten çıkış linki + `List-Unsubscribe`
- [ ] İçerik: etkinlik girişi ve feed yayın akışını yeniden başlat (site boş)

## P2
- [ ] **GÖREV 05 — Marka renkleri standardizasyonu.** Resmi: Primary Neon Lime `#D9F61A`, Brand Black `#000000`, Brand White `#FFFFFF`. `#DFFF00` eski/hatalı token; `#FF8A00` eski marka. Turuncunun uyarı/durum gibi semantik kullanımları otomatik değiştirilmeyecek. Kapsam: merkezi token sistemi, `app/theme.css`, `docs/DESIGN_SYSTEM.md`, dijital bilet görselleri, e-posta şablonları, QR bilet tasarımları, light/dark tema, admin ve organizatör panelleri, mobil navigasyon, PWA/favicon, Open Graph görselleri, ödeme arayüzleri. Neon Lime beyaz zeminde metin olarak kullanılmaz (WCAG kontrast).
- [ ] `gate-open-reminders`: uygulama içi bildirim tekrarını önle (notification tablosunda tekillik); `email_deliveries(order_id, template)` index'i (GÖREV 04 ile)
- [ ] Para alanlarını `Decimal` / kuruş `Int`'e taşı; eksik index ve unique kısıtlar
- [ ] Kupon `maxUses` atomikliği; ticketType `sold` birimini (birim vs bilet) tekleştir
- [ ] CSP nonce (unsafe-inline/eval kaldır); Upstash tabanlı merkezi rate limit
- [ ] Banner render için kimlik/önbellek sınırı (CPU DoS)
- [ ] Web push service worker; video yüklemeyi istemciden doğrudan Storage'a
- [ ] Entegrasyon/E2E testleri (checkout, callback, check-in, iade); Sentry + uptime izleme
- [ ] Light tema: logo ve neon vurguların kontrastı; hardcoded renkleri token'lara taşı
- [ ] Oturumsuz ziyaretçide `/api/auth/me` ve `panel-me` 401 çağrılarını kaldır (oturum ipucu çerezi)
- [ ] Oturum iptali (revocation) / oturum sürümü
- [ ] `ensureDbConnection()` no-op çağrılarını kaldır — 127 dosya / 321 çağrı (etkinlik/katalog 53, organizatör 48, admin 46, bilet/davetiye 40, feed 30, muhasebe 20, kullanıcı 18, bildirim/e-posta 15, ödeme 13, auth 11, sipariş 10, QR/kapı 7, cron 3, diğer 7). Hepsi tek başına `await ensureDbConnection();` ifadesi; dönüş değeri kullanan ya da bağlantı garantisine dayanan çağrı yok. Mekanik silme, alan bazında ayrı commit'ler.
- [ ] **ESLint:** Next.js 15.5'te `next lint` kullanımdan kalkıyor; ESLint CLI + flat config. Adımlar: `npm i -D eslint eslint-config-next @eslint/eslintrc`; kökte `eslint.config.mjs` (`FlatCompat` ile `next/core-web-vitals` + `next/typescript`); `package.json` → `"lint": "eslint ."`; önce yalnızca uyarı seviyesinde çalıştırıp mevcut bulguları ayrı commit'lerde temizle, sonra CI/build adımına ekle (`next build` lint'i `eslint.ignoreDuringBuilds` ile kontrol edilir). Kurallar: `react-hooks/exhaustive-deps`, `@next/next/no-img-element`, `no-floating-promises` (typescript-eslint, tip bilgili) — `void` ile DB işi yasağını otomatik yakalar.
- [ ] **Dağıtık rate limit** (feed görüntülenme ve diğer uçlar; şu an instance başına bellek içi). Ücretli servis (Redis vb.) eklemeden önce onay; mevcut `rateLimitOrNullAsync` altyapısı kullanılabilir.
- [ ] **Analitik mimarisi** (şimdi geliştirilmeyecek): olay tipleri — page view, unique view, event view, ticket click, external click, conversion, feed impression, feed engagement, reading time, video watch time, organizatör / kampanya / sponsorlu içerik analitiği.
  - Katmanlar: ham olay tablosu (kısa saklama, örn. 30–90 gün, ay bazında bölümlenmiş) → günlük toplulaştırma tablosu (`entity_type, entity_id, date, metric, count, unique_count`; kalıcı) → panolar toplulaştırmadan okur.
  - KVKK: anonim ziyaretçide kişisel veri yok (IP ham saklanmaz; gerekiyorsa günlük tuzlu hash ve kısa saklama); oturum açmış kullanıcı kimliği yalnızca sunucuda oturumdan alınır; aydınlatma metni ve çerez tercihine bağlılık; saklama süreleri dokümante.
  - `feed_views` maliyeti: ≈150–200 B/satır (indeksler dahil); günde 10 bin görüntülenme ≈ yılda 0,5–0,7 GB → ham kayıt + günlük özet + saklama süresi bu görevde uygulanır. Eski sayaç değerleri (`feed_posts.view_count`) korunur.
- [ ] **Feed kişiselleştirme:** `feed_views.user_id` hiç doldurulmuyor → "görülmüş" sıralaması fiilen çalışmıyor (main'de de). Gelecekte sinyaller: görüntülenen/okunan haberler, takip edilen sanatçı ve organizatörler, favori etkinlikler, tercih edilen şehirler, ilgi kategorileri, izlenen videolar. Kurallar: kullanıcı kimliği yalnızca sunucu tarafında mevcut oturum çerezinden (`verifySessionCookie`) alınır, istemciden gelen `user_id` kabul edilmez; anonim kullanıcı için kişisel veri toplanmaz. Bu aşamada geliştirilmeyecek.
- [ ] Preview'da `robots.txt`/`sitemap.xml` `https://localhost:3000` gösteriyor (site URL değişkeni Preview kapsamında yok; production doğru). Preview kapsamına site URL'si eklenmeli (production'a dokunmadan)
- [ ] `/profil` oturumsuz ziyaretçiye sayfa iskeletini gösteriyor (yönlendirme istemcide); `/biletlerim` gibi sunucu tarafı yönlendirme ile tutarlı hale getir (veri sızıntısı gözlenmedi)
- [ ] `/mekanlar` ≈3,2 MB HTML (sayfalama / istemciye gönderilen veri azaltılmalı) — GÖREV 08
- [ ] İngilizce sayfa başlıkları: `/giris` "Log In", `/kayit` "Sign Up", `/giris-terminal` "Entry Gate" → Türkçe (GÖREV 08)
- [ ] Repo hijyeni: mobileprovision, plist, ekran görüntüleri, ölü `/dashboard`, `lib/auth/bootstrap-admins.ts` içindeki kişisel e-postayı env'e taşı

## P3
- [ ] Upstash "url/token missing" uyarısı: `lib/redis.ts` eski `redis` export'unu kaldır (rate limit şu an bellek içi)
- [ ] Vercel fonksiyon bölgesi: loglarda `iad1`, `vercel.json` `fra1` — proje ayarını doğrula (P2'ye alınabilir; DB Frankfurt ise gecikme)
- [ ] Native iOS/Android projelerini repoya al; mobil push; Wallet pass
- [ ] Sunucu tarafı tam metin arama
- [ ] Scraper'ın hukuki değerlendirmesi (UA, robots.txt)
- [ ] AI asistan
