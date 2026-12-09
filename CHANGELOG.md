# Değişiklik Günlüğü

## 2026-12-09 — LAUNCH EXECUTION 01 (production'a ALINMADI)

- `fix/launch-01-security` (main tabanlı, migration yok):
  - çıkışta uid'e bağlı cihaz verisi siliniyor;
  - `/api/auth/me` ve `panel-me` için `no-store`;
  - `/iletisim` formu artık ad, e-posta ve mesajı URL'ye yazmıyor, destek adresine e-posta taslağı açıyor;
  - ticari kabul entegrasyon testi eklendi (sipariş → bilet → muhasebe → QR eşzamanlı çift okutma);
  - `docs/INFRASTRUCTURE.md` eklendi.
- `feat/launch-01-editorial-ops` (main tabanlı): C grubu (548) ayrı işlem grubu ve SSRF yapılandırılmış logu. Uygulama yapılmadı.
- GÖREV 02 main ile birleştirildi (`f5a6521`), production iade hotfix korumaları korundu:
  - `IYZICO_V1_REFUND_ENABLED` varsayılan kapalı;
  - sağlayıcı iade geçmişi kontrolü (`PROVIDER_HISTORY_UNVERIFIED`);
  - bu durumda banka iadesine otomatik düşülmüyor.
- GÖREV 03 GÖREV 02 ile birleştirildi (`e9322d1`); migration checksum'ları değişmedi.
- Rapor: `docs/reports/launch-execution-01-2026-12-09.md`.

## 2026-12-08 — GÖREV 07.2 Editoryal kurtarma + DNS rebinding (dallar `feat/gorev-07-2-editorial-recovery`, `fix/gorev-07-2-ssrf-dns-pinning`; production'a ALINMADI, migration yok)

- **Güvenlik (production hatası):** `publishedWithImageWhere` üst düzey OR taşıdığı için arama/kategori/ilgili haber sorgularında durum kısıtı eziliyordu; `review`/`archived` haberler bu yüzeylerde görünebiliyordu. Kapı `status IN + NOT` ile yeniden yazıldı.
- 720 haber için sabit manifest (706 A + 14 B), salt okunur dry-run (karar + gerekçe + içerik hash'i + planHash), grup bazında onaylı uygulama (`published → review`, iyimser kilit, parti, idempotent, kaldığı yerden devam), audit/önceki durum `aiMetadata.recovery`'de; hard-delete yok.
- Yeniden değerlendirme: 5 maddelik kontrol listesi + not ile aynı slug ve orijinal tarihle yeniden yayın veya arşiv; kontrol listesi tamamlanmadan publish/schedule/admin güncelleme yeniden yayını reddeder.
- Admin `/admin/feed`: inceleme merkezi (gerçek KPI, dry-run indir, grup seçimi, filtreler, haber başına kaynak/görsel/geçmiş/aksiyonlar).
- Rapor: `docs/reports/feed-kurtarma-dry-run-2026-12-08.md`; kapsam dışı 548 haber listesi (aynı 06.12 toplu işlemin ilk kısmı).
- SSRF: IP sabitlemeli HTTPS istemcisi (`lib/security/pinned-fetch.ts`), tüm DNS sonuçlarının doğrulanması, IPv4/IPv6 özel/metadata blokları, kaynak bazlı host izin listesi, og:image çekicisindeki korumasız `fetch` kapatıldı.
- Testler: birim 406 (editoryal dal) / 450 (SSRF dalı); entegrasyon 40/40 yerel PostgreSQL.

## 2026-12-08 — GÖREV 08 Mobil, SEO ve performans (dal `feat/gorev-08-mobile-seo-performance`, production'a ALINMADI, migration yok)

- Ana sayfa masaüstü CLS: şehir barı aktif şehir yokken render edilmiyor (production lab 0.974; production koşulunda Playwright 0.195 → ≤0.024).
- Çerez bandı SSR'da; seçim yapılmışsa ilk boyamadan önce gizlenir (mobil LCP'nin istemci render gecikmesi kalktı). Kök layout çerez okumuyor.
- Hero `<picture>` art direction + mobil LCP görselinde `fetchpriority=high`.
- Feed videoları tıkla-yükle (ilk çizimde üçüncü taraf iframe yok); istemci oynatıcı sunucu modüllerini çekmiyor (`lib/feed/embed-constants.ts`).
- SEO: başlıksız (bot) istekler Türkçe HTML alır (önceden `lang="en"`); kişisel/gizli belirteçli sayfalar noindex.
- PWA manifest: sahte ekran görüntüleri ve yanlış maskable beyanı düzeltildi.
- `npm run perf:budget` JS paket bütçesi; yeni testler: noindex, tıkla-yükle, şehir barı CLS, dil çözümleme (409 test).
- Rapor: `docs/reports/gorev-08-mobil-seo-performans-2026-12-08.md` (önce/sonra, bölge, Upstash kök nedeni, DB sorgu sayıları).

## 2026-12-08 — GÖREV 07.1 Feed güvenlik hotfix'i (dal `feat/gorev-07-ai-entertainment-feed`, migration yok)

- **Production acil:** `FEED_DAILY_AUTOPUBLISH=off` (production) + main `7835bcb` yeniden dağıtım (`dpl_5AtyK6GCNQ5hKGrxFYeeJoTqx6CX`); cron'un keşif/AI/yayın/görsel aynalaması durdu.
- AI üretimi içerik hiçbir otomasyonla yayınlanamaz; otomatik yayın yalnızca tam `on` + production.
- Onay parmak izi: önemli değişiklikte zamanlanmış onay düşer; zamanlanmış haber onaysız görünmez; istemci onay alanı yazamaz.
- Kaynak hak matrisi (9 hak + saklama süresi), gerekçe + audit, admin kaynak merkezinde hak düğmeleri.
- AI bütçesi atomik rezervasyon; başarısız çağrının tahmini maliyeti defterde kalır.
- Cron'da AI varsayılan pasif (`FEED_DAILY_AI_DRAFTS=on`); kuyruk atomik sahiplenme, en fazla 2 deneme, yarıda kalan öğe kurtarma; iç etkinliklerde günlük tekrar haber yok; yetersiz kaynakta AI taslağı yok.
- RSS SSRF koruması (`fetchPublicText`), DOCTYPE/ENTITY reddi, bağlantı protokol doğrulaması; özel kaynakta IP/iç ağ/port reddi.
- İstemler: kaynak verisi ayraçlı ve güvenilmez; asgari uzunluk yok; yorum olgudan ayrı. Olgu kontrolüne ay/fiyat/şehir/satış durumu eklendi, sınırlar belgelendi.
- Feed gövdesinde `**kalın**` artık strong (91 haberde ham işaret görünüyordu); admin "Son 30 günü…" etiketi gerçek davranışa göre düzeltildi.
- 720 yayındaki haberin salt okunur incelemesi (`docs/reports/`); veri değiştirilmedi.
- Testler: 7835bcb tabanı 347 → 427 (80 yeni; değişen 3 entegrasyon testi; silinen yok); entegrasyon 29/29 yerel PostgreSQL.

## 2026-12-08 — GÖREV 07 Feed AI eğlence haber motoru, dal `feat/gorev-07-ai-entertainment-feed` (production'a ALINMADI, migration yok)

- AI kullanım defteri ve günlük/aylık bütçe kapısı (`lib/ai/usage.ts`), sağlayıcı token kullanımı okunuyor.
- Editör istemleri olgulara bağlandı (uydurma yok, en fazla 3 H2, sıcaklık 0.4); olgu/telif kontrolü (`lib/feed/fact-check.ts`).
- İzinli kaynak kaydı (`lib/feed/news-sources.ts`), kapsam ön filtresi (`lib/feed/scope.ts`), URL/başlık/sanatçı penceresi tekilleştirme ve güncelleme tespiti.
- Yayın politikası: editoryal onay zorunlu, otomatik yayın opt-in ve production'a özel (`lib/feed/publish-policy.ts`); izinsiz kaynak görseli kopyalanmıyor.
- Cron: kira kilidi, son tarihler, bütçe kapısı, zamanlanmış yayın adımı, tekrarlar silinmeden `rejected`.
- Sanatçı/etkinlik eşleşmesi (yalnızca tam ad), sanatçı ve etkinlik sayfalarında ilgili haberler.
- Güvenli video gömme (youtube-nocookie, Vimeo dnt, Spotify), VideoObject, NewsArticle yazar = Organization, editoryal şeffaflık notu.
- Admin: `/admin/feed/kaynaklar` (kaynak merkezi + AI maliyet paneli), feed panosunda onay/zamanla/reddet/alternatif başlık/olgu-temelli taslak.
- Düzeltmeler: arama + kategori filtresi birlikte çalışıyor; sitemap yalnızca görünür haberler.
- Testler: 9 yeni birim test dosyası + `lib/services/feed-engine.integration.test.ts` (yerel PostgreSQL).

## 2026-12-08 — GÖREV 05 marka kimliği, dal `feat/gorev-05-brand-design-system` (production'a ALINMADI)

- Resmi renkler merkezi tokenlara işlendi: Neon Lime `#D9F61A`, siyah `#000000`, beyaz `#FFFFFF` (`app/theme.css` v3, `lib/config/design-tokens.ts` → `brandColors`, `neonAlpha()`).
- Yeni semantik tokenlar: `surface`, `primary-hover/active`, `hover`, `active`, `focus-ring`, `disabled(-foreground)`, `information`, `error(-foreground)`, `*-foreground` durumlar, `accent-ink` (vurgu metni: açıkta siyah, koyuda neon).
- Koyu tema zemini tam siyah; koyu temada `accent-foreground` siyah-üstü-siyah hatası düzeltildi; odak halkası açık temada siyah + neon hale.
- Sabit eski renkler (`#DFFF00`, `#FF8A00`, `rgba(223,255,0)`, `rgba(255,138,0)`, `#050505`) kaldırıldı: bilet görseli/PDF/tasarım tokenları, banner motoru, feed kapağı, e-posta, platform teması, manifest, global-error, ödeme ekranlarının yalnız görsel sınıfları (ödeme mantığına dokunulmadı).
- Açık zeminde neon metin: yasal sayfalar, 404, feed etiketi, mobil-uygulama, mekanlar, destek hover → `text-accent-ink` / siyah.
- Favicon seti yeniden üretildi (hareketli "B" bilet, geometri aynı, #D9F61A + siyah zemin): `favicon.png`, `favicon-192.png`, `app/icon.png`, `app/apple-icon.png`, `app/favicon.ico`; `brandAssetsVersion` 23. Üretim betiği `scripts/brand/generate-favicons.py`. Kopya `* 2.png/ico` dosyaları silindi.
- `lib/config/design-tokens.test.ts`: theme.css ↔ TS senkronu ve WCAG AA kontrast testleri (18 test).
- `docs/DESIGN_SYSTEM.md` v3 olarak yeniden yazıldı.
## 2026-12-08 — GÖREV 03.1 (production'a ALINMADI)

### Hotfix dalı `fix/iyzico-v1-refund-item-transactions` (`454a798`, `83f6044` tabanlı)
- iyzico Refund V1: kırılım `itemTransactions`'tan okunur (eski kod var olmayan `paymentItems`'ı okuyordu); yalnızca tek kalemli, SUCCESS, aynı paymentId, TRY, tutarı tutarlı ödemede ve kalem tutarını aşmayan iade gönderilir; `paymentId` ile V1 yedeği kaldırıldı.
- Önceki iade/iptal veya banka iade talebi olan siparişte otomatik para iadesi yapılmaz (oransal tutar ikinci kısmi iadede sipariş tutarını aşabiliyordu).
- Belirsiz sonuçta bilet sahiplenmesi korunur, banka iadesine düşülmez, `refund.uncertain` audit kaydı; güvenlik reddinde banka iadesine otomatik düşülmez.

### Dokümantasyon / araç (GÖREV 03 dalı)
- `docs/kb/05-gorev-03-1-release-unblock.md`: branch ilişkisi, hotfix, migration içeriği + sha256, FK silme davranışları, promote riski, Neon A/B/C/D adımları, izole Preview DB, Sandbox env tablosu, imza geçiş planı, cron saat dilimi, gözlem.
- `scripts/audit/prod-finance-readonly.sql`: canlı şemaya göre salt okunur, kişisel veri seçmeyen finansal denetim sorguları.

## 2026-12-08 — GÖREV 03, dal `claude/dazzling-gates-ob9pb1` (production'a ALINMADI)

### Veritabanı (additive migration `20261209000000_provider_reconciliation`, production'da çalıştırılmadı)
- `provider_recon_runs`, `provider_recon_checkpoints`, `provider_transactions`, `provider_recon_findings`, `provider_recon_locks`. Mevcut tablolara dokunulmaz, FK yok.

### Ödeme mutabakatı
- iyzico raporlama (gün/sayfa listesi + ödeme detayı) ile yerel tahsilat/iade defteri karşılaştırması; 18 bulgu türü (siparişsiz ödeme, eksik tahsilat, kayıp callback, iptal siparişte tahsilat, biletsiz ödeme, mükerrer ödeme, tutar/para birimi farkı, doğrulanamayan ödeme, panelden iade, yerelde olup sağlayıcıda olmayan iade, iade tutarı farkı, belirsiz iade…).
- Modlar: `dry_run` (varsayılan), `reconciliation` (kuyruk), bulgu bazlı REPAIR (kapalı). Para hareketi yok.
- Günlük cron `/api/cron/provider-reconciliation` (06:40 İstanbul), manuel çalıştırma (günlük, tarih aralığı, sipariş, ödeme no, iade).

### Admin
- İade işlemleri sayfasındaki finans paneli "Finansal kontrol merkezi" olarak genişletildi: metrikler, filtreler, mutabakat bulguları ve çalıştırmaları. Negatif küçük tutarlarda işaret kaybı giderildi.

## 2026-12-08 — GÖREV 02.1, dal `claude/gorev-02-finansal-butunluk` (production'a ALINMADI — release BLOCKED)

### Ödeme
- **Hata düzeltmesi:** iyzico ödeme kırılımları resmi `itemTransactions` alanından okunuyor (kod var olmayan `paymentItems` alanını okuyordu → v1 iade isteği `paymentTransactionId` taşımıyordu).
- iyzico CheckoutForm ve iade yanıt imzası doğrulaması (HMAC-SHA256, resmi alan sırası); varsayılan `log`.
- Tutarlar kuruş (tam sayı); tahsilat ve kırılım bazlı iade tavanı; kırılım bazlı iade kaydı (`payment_refund_items`), ilk belirsiz/başarısız kırılımda durma, kısmi başarı `manual_review`.
- Aynı ödeme kimliği ikinci siparişe bağlanmaz (manuel inceleme + denetim kaydı).
- Başarılı iade/tahsilat kapatma için sağlayıcı referansı zorunlu; admin notu tek başına yetmez.
- Doğrulanmamış yollar bayrakla kapalı: çok kırılımlı iade, Refund V2, biletsiz tahsilat iadesi, otomatik iade; kart iadesi acil durdurma anahtarı.

### Veritabanı
- Migration `20261208000000_payment_captures_and_refunds` içeriği değişti (henüz hiçbir ortama uygulanmadı): `amount_minor`, `items`, `payment_refund_items`, `lock_timeout`.

## 2026-12-07 — GÖREV 02, dal `claude/gorev-02-finansal-butunluk` (production'a ALINMADI)

### Veritabanı (additive migration, production'da çalıştırılmadı)
- `payment_captures` (tahsilat defteri; `(provider, provider_payment_id)` tekil) ve `payment_refunds` (iade defteri) tabloları, `PaymentCaptureStatus` / `PaymentRefundStatus` enum'ları. Mevcut tablo/kolon değişmez.

### Ödeme
- Callback: doğrulanmış her tahsilat önce kaydedilir; bilet üretimi başarısızsa ödeme kaybolmaz (`refund_required`, `manual_review` veya geçici hatada `retry_later` + PSP tekrarı).
- İptal edilmiş sipariş tahsil edilirse ve kullanıcının aynı etkinlikte başka ödenmiş siparişi varsa artık o siparişe yönlendirilip yutulmaz; stok varsa biletlenir, `possible_duplicate_purchase` işaretlenir (meşru çoklu alım engellenmez).
- Aynı siparişe farklı ödeme kimliğiyle ikinci tahsilat ve tutar uyuşmazlığı `manual_review`.
- İade defteri: tekil kayıt, tutar ve tavan kontrolü (önceki kısmi/tam iadeler dahil), sipariş kilidi yalnızca kayıt aşamasında (PSP çağrısında kilit yok), zaman aşımı/çözümlenemeyen yanıt `unknown` → yeniden gönderilmez, admin PSP panelinden doğrulayıp işler.
- iyzico iade: v1 çok kalemli ödemede istek gönderilmez (önceden ilk kalemi iade ediyordu); `IYZICO_REFUND_API=v2` seçeneği (sandbox doğrulaması bekliyor).
- Mutabakat cron'u (`/api/cron/expire-orders`): süresi dolan bekleyen siparişi iptal etmeden önce PSP'ye sorar (ödenmişse biletler), `captured` tahsilatları yeniden dener, takılı iadeleri `unknown` yapar. Otomatik iade PASİF.
- Ödeme başarısız sayfası: "ödemeniz alındı, bilet oluşturulamadı, tekrar ödeme yapmayın" durumu (4 dil).

### Admin
- İade işlemleri sayfasına finansal inceleme kuyruğu (özet sayılar, biletsiz tahsilatlar, açık/belirsiz iadeler, son iadeler); `orders.refund` izni, kişisel veri yok, tüm işlemler audit log'da.

### Test
- 25 finansal entegrasyon senaryosu (gerçek PostgreSQL, sahte PSP) + 7 iyzico iade birim testi.

## 2026-12-07 — GÖREV 01.3, production release
- `main` = `83f6044`, deployment `dpl_DsJFRuDgxmx2PvQ8Hnap7Z4NiPsE`. Rollback hedefi `dpl_8JLwdRHpQseHy1Dxt3MJZkRYD3Qu` (af01792).
- **Feed görüntülenme sayım yöntemi değişikliği: 2026-12-07 ~23:36 UTC.** Bu tarihten itibaren sekme başına sayım; öncesiyle karşılaştırılmaz.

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
