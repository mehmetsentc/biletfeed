# BiletFeed — Güncel Durum

**Son güncelleme:** 2026-12-09 (LAUNCH EXECUTION 01). Önceki: 2026-12-07 (GÖREV 01 + 01.1 + 01.2 güvenlik/izolasyon, dal `claude/dazzling-gates-ob9pb1`, production'a ALINMADI — kullanıcı onayı bekliyor)

> GÖREV 02 dalı: 2026-12-07 — GÖREV 01/01.1/01.2 **production'da** (`83f6044`, GÖREV 01.3). GÖREV 02 (finansal bütünlük) dal `claude/gorev-02-finansal-butunluk` üzerinde, **production'a ALINMADI** (ayrı onay + migration onayı gerekir).

> **GÖREV 07.2 (2026-12-08, dallar `feat/gorev-07-2-editorial-recovery` + `fix/gorev-07-2-ssrf-dns-pinning`, production'a ALINMADI):** 720 haber kesin kapsamla doğrulandı (720/720 yayında, publishedAt eşleşiyor; A 706 / B 14). Dry-run + grup bazında onaylı toplu `review`'a alma hazır — **uygulanmadı, onay bekliyor**. Production'da herkese açık feed kapısında durum kısıtının ezildiği bir hata bulundu ve düzeltildi (release ile gelir). Kapsam dışı: aynı 06.12 toplu işleminden 548 haber daha (ayrı karar). DNS rebinding penceresi IP sabitleme ile kapatıldı. Ayrıntı: `docs/reports/feed-kurtarma-dry-run-2026-12-08.md`, `docs/security/ssrf-dns-pinning.md` (SSRF dalı).

> **GÖREV 07.1 (2026-12-08):** Production'da `FEED_DAILY_AUTOPUBLISH=off` + main yeniden dağıtım ile onaysız otomatik yayın ve cron görsel aynalaması **durduruldu** (`dpl_5AtyK6GCNQ5hKGrxFYeeJoTqx6CX`). Önceki "72 haber" sayısı yanlıştı: yayında **720** onaysız haber var (706'sı 06.12'de admin toplu işlemiyle). Salt okunur inceleme: `docs/reports/feed-icerik-incelemesi-2026-12-08.md` — içerik değiştirilmedi, karar kullanıcıda. Kod sertleştirmesi dalda (AI yayın yasağı, onay parmak izi, hak matrisi, bütçe rezervasyonu, cron AI pasif, SSRF/prompt injection). Ayrıntı: KB 05 → GÖREV 07.1.

> **GÖREV 07 (2026-12-08, dal `feat/gorev-07-ai-entertainment-feed`, production'a ALINMADI):** Feed AI haber motoru editoryal onay kapısı, izin sınıfları, AI bütçesi ve kaynak merkeziyle yeniden yapılandırıldı; migration yok. **Production bulgusu:** mevcut production AI haberlerini onaysız otomatik yayınlıyor (12-06: 58, 12-07: 6, 12-08: 8) ve üçüncü taraf görsellerini kopyalıyor; `FEED_DAILY_AUTOPUBLISH=off` önerilir. Ayrıntı: `docs/kb/05-feed-haber-motoru.md`.

> **LAUNCH EXECUTION 01 (2026-12-09):** Ticari açılış durumu: 20 zorunlu kriterden 6 PASS (QR ve biletleme/muhasebe yalnızca yerel), 2 aday hazır, 7 BLOCKED, 4 NOT TESTED, 1 NOT_IMPLEMENTED (etkinlik iptalinde toplu iade). **Canlı satış hâlâ güvenli değil:** GÖREV 02 production'da değil, iyzico Sandbox doğrulaması yok. Main ile uyumlu adaylar: `fix/launch-01-security` (çıkış temizliği, session no-store, iletişim formu, kabul testi; auth E2E 32 PASS/5 NA), `feat/launch-01-editorial-ops` (C grubu + SSRF logu, migration yok), GÖREV 02 `f5a6521` (hotfix korumaları taşındı, kart iadesi varsayılan kapalı), GÖREV 03 `e9322d1`. Production `14f0585`'te 38 migration uygulanmış, bekleyen yok. Engeller: Neon bağlayıcısı, iyzico Sandbox ortamı, tarayıcı (S1–S8), PG18 yerel sunucusu (izin), MERSİS numarası. Rapor: `docs/reports/launch-execution-01-2026-12-09.md`.

Durum etiketleri: **ÇALIŞIYOR (doğrulandı)** · **UYGULANDI, DOĞRULANMADI** · **KISMİ** · **PLANLI** · **EKSİK** · **BOZUK**

> `npm test` birim testleridir (vitest 5); `npm run test:integration` yalnızca yerel PostgreSQL ile çalışan DB/ödeme entegrasyon testleridir (E2E yok). "Doğrulandı" yalnızca birim testi olan saf mantık veya canlıda gözlenen davranış için kullanılır.

## GÖREV 08 — Mobil, SEO, performans (2026-12-08, Preview, production'a alınmadı)
- Dal `feat/gorev-08-mobile-seo-performance`, Preview `dpl_Hhm5mBjuuUj6ryJz1vj5cTpv7wN4` READY. Migration yok.
- Doğrulandı (lab): ana sayfa CLS düzeltmesi, mobil TBT düşüşü (ör. sanatçı 410→199 ms), bot dili `tr`, gizli sayfalar noindex.
- **Production'da açık:** ana sayfa masaüstü CLS 0.974; botlar İngilizce HTML alıyor; Upstash eski istemcisi her soğuk başlatmada uyarı veriyor (`lib/redis.ts` `redis` dışa aktarımı yanlış env adlarını okuyor).
- Saha verisi (Speed Insights/Search Console) bu turda okunmadı.

## Canlı ortam (2026-12-06 gözlemi)
- biletfeed.com ayakta; alt alanlar (panel, giris, admin, destek) yanıt veriyor.
- **Satışta yaklaşan etkinlik yok** (sitemap'te 3 etkinlik, hepsi geçmiş). Site fiilen içerik bekliyor.
- Feed içeriği Eylül'den beri yayınlanmamış (AI keşif taslakları admin onayı bekliyor olabilir; içeriden doğrulanmadı).
- Runtime hataları: Prisma havuz zaman aşımı (P2024) ve bağlantı kopması (P1017), son 7 günde 13 olay.

## GÖREV 01.3 — Production release (2026-12-07)
| Konu | Sonuç |
|---|---|
| Release | `main` = `83f6044` (af01792'den fast-forward). Production deployment `dpl_DsJFRuDgxmx2PvQ8Hnap7Z4NiPsE`, READY, biletfeed.com'a atandı (~23:36 UTC) |
| Rollback hedefi | `dpl_8JLwdRHpQseHy1Dxt3MJZkRYD3Qu` (af01792). Rollback kod geri alır; DB/finansal değişiklikleri geri almaz (bu sürümde migration yok) |
| Sağlık | `/api/health` 200, `/api/health/ready` → `environment: production`, `database: ok`; ana sayfa, keşif, feed, giriş, organizatör ve admin rotaları 200/yönlendirme; ilk 30 dakikada runtime hatası 0, P1017/P2024 0; yanıt süreleri ~0,3–1,6 sn |
| Feed görüntülenme sayım yöntemi | **2026-12-07 ~23:36 UTC** itibarıyla ziyaretçi sekmesi başına (POST ucu). Bu tarihten önceki ve sonraki sayılar karşılaştırılamaz |
| Önceden var olan uyarılar | Upstash "url/token missing" (eski deployment'ta da var; `lib/redis.ts` eski `redis` export'u, rate limit bellek içine düşüyor) — ROADMAP P3. Loglarda bölge `iad1`, `vercel.json` `fra1` — doğrulanacak (ROADMAP P2) |
| Durum | **GÖREV 01 kod teslimi TAMAMLANDI.** 7 günlük gözlem süresi AÇIK (2026-12-14'e kadar). Otomatik/sürekli izleme YOK; kontrol elle yapılmalı (Vercel runtime errors: P1017, P2024, 5xx) |

## GÖREV 02 — Finansal bütünlük (dalda, production'a ALINMADI)
Amaç: tahsil edilmiş hiçbir ödeme sahipsiz kalmasın. Mimari ve durum makinesi: [`docs/kb/02-odeme-sistemi.md`](docs/kb/02-odeme-sistemi.md#görev-02--finansal-bütünlük).
| Konu | Durum |
|---|---|
| `payment_captures` / `payment_refunds` tabloları (additive migration `20261208000000_payment_captures_and_refunds`) | UYGULANDI; yerel prod-benzeri simülasyonda yalnızca bu migration uygulandı, drift yok. **Production'da çalıştırılmadı** |
| Callback: her doğrulanmış tahsilat önce kaydedilir; bilet üretilemezse `refund_required` / `manual_review` / `retry_later` | UYGULANDI, yerel gerçek PostgreSQL ile doğrulandı |
| İade defteri (ledger): tekil kayıt, tutar/para birimi/tavan kontrolü, önceki kısmi iadeler, eşzamanlılık kilidi, PSP çağrısı sırasında kilit yok, zaman aşımı = `unknown` (yeniden gönderilmez) | UYGULANDI, doğrulandı (yerel) |
| Mutabakat cron'u (`/api/cron/expire-orders`): PSP'ye sorarak bekleyen siparişi iptal etmeden önce doğrular, `captured` tahsilatları yeniden dener, takılı iadeleri `unknown` yapar | UYGULANDI, yerel doğrulandı |
| Otomatik iade | PASİF (`AUTO_REFUND_ENABLED` tanımsız; yalnızca production + `true` ile açılır). Açılması ayrı onay gerektirir |
| Admin: İade işlemleri sayfasında finansal inceleme kuyruğu (özet, biletsiz tahsilat, açık/belirsiz iade, son iadeler) | UYGULANDI; `orders.refund` izni, audit log |
| iyzico idempotency / iade sorgulama | **Doğrulanamadı** (resmi doküman bu ortamdan erişilemedi); bu yüzden belirsiz sonuçlar manuel incelemeye gider. Sandbox doğrulaması gerekir |
| Testler | 25 finansal entegrasyon senaryosu + 7 iyzico iade birim testi; toplam entegrasyon 43/43, birim 264/264 |

## GÖREV 01 — DB bağlantı stabilizasyonu (2026-12-07, production'da)
Vercel runtime hataları (son 90 gün, 2 küme, 12 olay): P1017 ve P2024, çoğu `feedView.create` (rotalar `/`, `/etkinlik/[slug]`, `/mekanlar/[slug]`, `/feed/[slug]`...), ayrıca `event.groupBy` ve `ensureDbConnection` içindeki `$queryRaw`.
| Kök neden | Kanıt | Çözüm | Durum |
|---|---|---|---|
| P1017: Prisma 6.19 varsayılan modda ölü bağlantıyı havuzdan atmıyor | Yerel PG16 ölçümü + `BELGELEME` entegrasyon testi | `pgbouncer=true`, `max_idle_connection_lifetime=60`, havuz temizleme sondası, okumada tek tekrar | UYGULANDI, yerelde doğrulandı; production'da doğrulanmadı |
| P2024/P1017: ISR sayfasında `void recordFeedView` (yanıt sonrası DB yazması) | Hata kümesindeki `feedView.create`, farklı rotalarda görünmesi | Görüntülenme `POST /api/feed/[id]/view` ile istek içinde | UYGULANDI, yerelde doğrulandı |
| P2024: hatırlatma cron'larında 100-200 beklenmeyen paralel bildirim | `app/api/cron/event-reminders*` kodu | Sıralı işlem, push beklenir | UYGULANDI (cron canlıda çalıştırılmadı) |
| `ensureDbConnection` her istekte `SELECT 1` + eşzamanlı istekleri kesen `$disconnect` | Kod incelemesi; P1017 mesajını yakalamıyordu | No-op | UYGULANDI |
| Singleton production'da `globalThis`'e yazılmıyordu | Kod incelemesi | Her ortamda tek istemci | UYGULANDI |

Doğrulanamayan: production `DATABASE_URL` parametreleri (değer okunmadı), Neon compute askıya alma ayarı, canlı DB metrikleri (Neon MCP yetkisi yok).

## GÖREV 01.2 — Güvenlik denetimi ve ortam izolasyonu (2026-12-07)
| Konu | Sonuç | Durum |
|---|---|---|
| Bağımlılık açıkları | `npm audit` (kilit dosyası): 46 paket girdisi / 23 tekil advisory (2 kritik) → 19 / 17 (0 kritik). Kritikler yalnızca geliştirme aracı (vitest → tinypool); vitest 5 ile giderildi. Tiptap 3.35.2 ile 2 advisory giderildi. Kalanlar production'da istek yoluyla erişilebilir değil (ayrıntı: CHANGELOG / ROADMAP P1) | DÜZELTİLDİ (kritik), KALAN: ana sürüm gerektiren 17 advisory |
| "Kritik 0" çelişkisi | 2026-12-06 kaydı `npm audit fix` sonrası doğruydu; kilit dosyası o günden beri değişmedi → fark, sonradan yayımlanan advisory'lerden (tinypool vb.). Advisory yayım tarihleri doğrulanamadı (GitHub/OSV API bu ortamdan erişilemedi) | AÇIKLANDI |
| Vercel kurulumu | `npm install` → `npm ci` (audit edilen ağaç = deploy edilen ağaç) | UYGULANDI |
| Ortam izolasyonu | `VERCEL_ENV` tabanlı korumalar: Preview'da canlı ödeme/iade/fatura reddedilir, e-posta/push gönderilmez, DB salt okunur. Production'da davranış değişmez | UYGULANDI; yerelde doğrulandı (14 birim + 2 gerçek DB testi, Preview benzetimi 110 rota 0×5xx) |
| Preview ayrı DB / iyzico sandbox | Kullanıcı işlemi ve onayı gerekiyor (KB 00 ve 02) | BLOCKED |
| DB health | `/api/health` (liveness), `/api/health/ready` (readiness, önbellekli, zaman aşımlı) | UYGULANDI |
| Son Preview (`b2e9416`) GET taraması | 20×2xx, 2 beklenen 404, 0×5xx; `/api/health/ready` → `environment: preview`, `database: ok` (çalışma zamanında ortam doğru algılanıyor); son 3 saatte runtime hatası yok | DOĞRULANDI |
| `/feed` GET sırasında yazma | Her render'da 6 kategori upsert'i → yalnızca fark varsa yazar | DÜZELTİLDİ |

## GÖREV 01.1 — Production readiness doğrulaması (2026-12-07)
Ayrıntılı ölçümler: [`docs/kb/00-altyapi-vercel-neon-storage.md`](docs/kb/00-altyapi-vercel-neon-storage.md) (Neon/Prisma, rollback planı).
| Konu | Sonuç | Durum |
|---|---|---|
| Preview (dal deployment'ı) | Tüm genel/oturum gerektiren sayfalar 200 veya doğru yönlendirme; runtime hatası yok. Preview **production verisini** kullanıyor → yalnızca GET testi yapıldı | ÇALIŞIYOR (GET) |
| `pgbouncer=true` | Prisma resmi dokümanı PgBouncer ≥1.21'de önermiyor. Gerçek PgBouncer 1.22 (Neon ayarlarıyla) ölçümü: pooler yeniden başlatılınca varsayılan modda yazmalar 6/6 P1017'de kaldı; `pgbouncer=true` + politika ile ilk hatadan sonra düzeldi → bilinçli sapma, karar kaydında | UYGULANDI, yerelde doğrulandı |
| Bağlantı kurtarma | 10/50/100 eşzamanlı okuma (sunucu tarafı kesinti ve pooler yeniden başlatma): %100 başarılı, 5 sonda. Karışık 100 okuma/yazma: 98 başarılı, 2 yazma P1017 (bilinçli, tekrar yok). DB tamamen kapalı: 50 istek 64 ms'de P1001 ile döndü, 1 sonda (önceki: 500 sonda). DB geri gelince 20/20 okuma + yazma başarılı | UYGULANDI, yerelde doğrulandı |
| Cron bildirim süresi | Bildirim başına 3 sorgu, doğrusal. Sahte FCM 30 ms ile 200 bildirim 7,3 sn, 1000 bildirim 36 sn, 0 hata (`maxDuration` 300 sn) | Ölçüldü (yerel) |
| Feed görüntülenme ucu | Geçersiz id 400, yabancı origin 403, taslak/silinmiş/olmayan haber sayaç artırmaz, 100 eşzamanlı istek → tam 100 artış, aynı IP 120/dk sonra 429 | ÇALIŞIYOR (yerel) |
| Ödeme regresyonu | 6 eşzamanlı callback → 1 set bilet; aynı ödeme kimliği idempotent; başarısız callback; işlem sırasında bağlantı kopması → yarım bilet yok, PSP tekrarında 1 set; DB kapalıyken callback hızlı hata, geri gelince 1 set | ÇALIŞIYOR (yerel) |
| **Yeni bulunan ve düzeltilen:** gecikmiş başarısız-ödeme callback'i eşzamanlı ödenen siparişi `cancelled` yapıyordu (main'de de var) | `failPendingOrder` aynı `FOR UPDATE` kilidini alıyor | DÜZELTİLDİ (dalda) |

## Bu dalda düzeltilenler (2026-12-06'da production'a alındı)
| Konu | Önceki durum | Şimdi |
|---|---|---|
| E-posta doğrulamasız hesap birleştirme (P0) | BOZUK | Doğrulanmamış e-posta mevcut hesaba bağlanamaz; birim testli |
| Kapı kodu tam organizatör oturumu (P0) | BOZUK | Yalnızca tarama yetkili, ≤24 saat oturum; birim testli |
| Next.js / zod / sharp güvenlik açıkları | BOZUK | 15.5.29 / 4.6.7 / 0.35.6; kritik audit bulgusu 0 |
| Migration Preview build'lerinde çalışıyordu | BOZUK | Yalnızca production build |
| JSON-LD XSS, scanner open redirect, sanatçı IDOR, Tosla hash, admin sayfa izinleri, storage kuralları, SSRF | BOZUK/KISMİ | Düzeltildi (storage: prod kuralı zaten tamamen kapalı) |
| Çift bilet (eşzamanlı callback), çift iade, kupon eşleme, satış tarihi, e-Fatura sahte mock | KISMİ/EKSİK | Düzeltildi |
| Feed kapak fontu (□□□), soft-404, geçmiş etkinlik "satışta", kırık linkler, sabit sitemap | BOZUK | Düzeltildi |
| Boş durum, yanıltıcı metinler, marka adı, çift H1, kırık şehir görselleri, uygulama modalı, konum izni | — | Düzeltildi |

Ayrıntı: [`CHANGELOG.md`](CHANGELOG.md).

## Özellik durumu (özet)
| Alan | Durum | Not |
|---|---|---|
| Firebase Auth + HMAC oturum | UYGULANDI, DOĞRULANMADI | Oturum iptali (revocation) yok — stateless 5 gün |
| Admin paneli (24 sayfa, 25 izin) | UYGULANDI, DOĞRULANMADI | Sayfa izinleri artık tüm sayfalarda; `ayarlar` "yakında" |
| Organizatör paneli | UYGULANDI, DOĞRULANMADI | |
| Onay sonrası etkinlik düzenleme moderasyonu | BOZUK | Yayındaki etkinlik onaysız değişebiliyor |
| Gizli etkinlik / erişim şifresi | BOZUK | Yazılıyor ama okunmuyor; şifre düz metin |
| Arama | KISMİ | 400 kayıt + istemci tarafı filtre |
| Harici etkinlik kaynakları (scraper) | Devre dışı | `SCRAPER_ENABLED` kapalı |
| Biletleme / stok | KISMİ | Production'da: ödeme sonrası stok yetmezse otomatik iade yok. GÖREV 02 dalında tahsilat `refund_required` kuyruğuna düşer (otomatik iade pasif) |
| Koltuk kilidi | KISMİ | Ücretsiz sipariş ve davetiyede kilit yok |
| iyzico | UYGULANDI, DOĞRULANMADI | Mutabakat cron'u GÖREV 02 dalında (production'da yok); sandbox doğrulaması yok |
| Tosla | Pasif yedek | Callback doğrulaması sıkılaştırıldı |
| e-Fatura (Paraşüt/GİB) | UYGULANDI, DOĞRULANMADI | Otomatik yeniden deneme yok |
| QR imza / kapı doğrulama | UYGULANDI, DOĞRULANMADI | Birim testli |
| Çevrimdışı tarama | EKSİK | `enqueueScan` kullanılmıyor |
| Web push (FCM) | BOZUK | Service worker dosyası yok |
| Mobil push | EKSİK | |
| Video yükleme (30 MB) | BOZUK | Vercel gövde sınırı 4,5 MB |
| Wallet pass, PayTR/Stripe, AI asistan | PLANLI | |
| Light tema | KISMİ | Logo/neon vurgular beyaz zeminde zayıf |
| DB bağlantı dayanıklılığı | UYGULANDI, production'da gözlemde | GÖREV 01; 7 günlük gözlem 2026-12-14'e kadar |
| Feed görüntülenme sayacı | UYGULANDI (prod, 2026-12-07 ~23:36 UTC) | Ziyaretçi sekmesi başına bir kez; öncesiyle karşılaştırılamaz |

## Bilinen açık riskler
- **Feed (GÖREV 07):** production'da AI haberleri editör onayı olmadan yayınlanıyor ve kaynak görselleri izin kontrolsüz kopyalanıyor (dal production'a alınınca kapanır; o zamana kadar `FEED_DAILY_AUTOPUBLISH=off` önerilir). Haber kaynaklarının kullanım izinleri değerlendirilmedi; tüm üçüncü taraf kaynaklar kapalı/sinyal. Sanatçı-etkinlik ilişkisi yalnızca tam ad eşleşmesiyle; AI maliyetleri tahmini.
- **Storage kuralları:** production'da (`biletfeed`) yayınlı kural zaten "her şey kapalı"; repo dosyası bununla eşitlendi (2026-12-06 Firebase'den doğrulandı). İstemci Storage kullanmıyor; yeni istemci yüklemesi eklenirse kural da açılmalı.
- **Mevcut bozuk feed kapakları** yeniden üretilmeli (admin → feed → kapak yeniden üret; `force`).
- **Daha önce verilmiş kapı kodu oturumları** (eski tam yetkili token'lar) en fazla 5 gün geçerli kalır; acil iptal için `NEXTAUTH_SECRET` rotasyonu tüm oturumları düşürür.
- **Kapı kodu iptali** (`fix/scanner-code-revocation`, production'a alınmadı): iptal/silme o koddan açılmış scanner oturumlarını bir sonraki istekte düşürür (yerel PostgreSQL entegrasyon testli). Bu sürüm öncesi (`gid`'siz) scanner oturumları ≤24 saat, etkinlikte aktif kod kaldıkça geçerli; tek bir kodun iptali bunları düşürmez, etkinliğin tüm kodlarının iptali düşürür.
- Para alanları Float; baseline migration yok.
- **Marka rengi:** resmi Neon Lime `#D9F61A` (2026-12-07 kararı). GÖREV 05 dalı (`feat/gorev-05-brand-design-system`) tokenları, favicon setini ve sabit renkleri taşıdı; production onayı bekliyor. Açık: açık temada orijinal logo görselindeki neon "feed" (marka kararı).
- `gate-open-reminders`: e-posta bildirimi kapalı kullanıcılar aynı etkinlik için 2 uygulama içi bildirim alabilir (20 dk pencere / 10 dk cron); `email_deliveries.order_id` index'i yok.
- Her sayfada oturumsuz ziyaretçi için 2 adet 401 (`/api/auth/me`, `panel-me`) — API sözleşmesi değişmeden düzeltilemedi.
- **24 saat hatırlatması kapsama boşluğu (main'de de var):** cron 07:00 ve 15:00 UTC'de, 23–25 saat penceresiyle çalışıyor → yalnızca ertesi gün 06–08 ve 14–16 UTC'de başlayan etkinlikler hatırlatma (e-posta + uygulama içi) alıyor. Ayrıca bildirim sipariş başına (aynı etkinlikte 2 siparişi olan kullanıcı 2 bildirim alır) ve `take` (200/100) üstü sessizce atlanır; yarıda kesilen çalıştırmanın kalanı telafi edilmez. ROADMAP P1.
- **Ödeme — production'da hâlâ açık (GÖREV 02 dalında düzeltildi, yayımlanmadı):** ödeme alınıp bilet üretilemezse para sahipsiz kalır; iptal edilmiş sipariş tahsil edilir ve kullanıcının aynı etkinlikte başka ödenmiş siparişi varsa ödeme sessizce yutulur; aynı siparişe ikinci tahsilat yutulur; ikinci kısmi iade tavanı aşabilir; iade zaman aşımında bilet tekrar iade edilebilir hale gelir; v1 iade yalnızca ilk kalemi iade eder; kaybolan callback'te ödenmiş sipariş iptal edilebilir. **Canlı satış bu nedenle GÖREV 02 yayınına kadar güvenli kabul edilmemelidir.**
- **Preview ortamında IYZICO ve PARASUT değişkenleri tanımlı** ve Preview production DB'sini kullanıyor. GÖREV 01.2 kod korumaları (canlı işlem reddi + salt okunur DB + e-posta/push kapalı) artık main'de; 83f6044'ten önceki commit'lerden üretilen Preview'lar korumasızdır. Kalıcı çözüm: Preview'a izole DB + sandbox anahtarları (ROADMAP P1, Neon erişimi BLOCKED).
- **Bağımlılık açıkları:** kritik 0 (GÖREV 01.2). 17 advisory (high/moderate/low) ana sürüm yükseltmesi gerektiriyor ve production'da istek yoluyla erişilebilir değil; ROADMAP P1.
- **Feed görüntülenme sayısı** artık ziyaretçi sekmesi başına bir kez; önceki sayaç yalnızca ISR yeniden üretiminde artıyordu → yayın sonrası sayılarda sıçrama beklenir (ürün davranışı değişikliği, kullanıcı onayı gerekir). Rate limit bellek içi (instance başına); başlık sahteleyen istemci sayacı/`trendingScore`'u şişirebilir. `feed_views.user_id` hiç doldurulmuyor (main'de de) → kişiselleştirmedeki "görülmüş" sıralaması fiilen çalışmıyor.
- **DB readiness ucu var** (`/api/health/ready`) ama henüz bir uptime izleyicisine bağlı değil.
- **Preview salt okunur:** Preview'da giriş, sepet, favori gibi yazma gerektiren akışlar bilinçli olarak hata verir (izole DB bağlanana kadar).
- Doğrulanamayanlar: Firebase konsol ayarları, Neon (MCP yetkilendirmesi bekliyor), iyzico panel ayarları, admin içi akışlar (giriş yapılmadı).
