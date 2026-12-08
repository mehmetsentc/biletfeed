# KB 06 — GÖREV 06: Türkiye geneli etkinlik keşif motoru

> Durum: geliştirme dalı `feat/gorev-06-discovery-engine` (main `7835bcb` tabanlı). Production'a ALINMADI. Migration yok.

## Production release kaydı (2026-12-08)
| Release | Commit (main) | Deployment | Doğrulama |
|---|---|---|---|
| iyzico V1 iade hotfix | `f2cd70f` | `dpl_4cczo3ux6dVabw7TfKeaGoxCKGNu` | READY, "No pending migrations", `/api/health/ready` ok, runtime hatası 0; `IYZICO_V1_REFUND_ENABLED` kapalı |
| GÖREV 05 marka/design system | `95d5252` | `dpl_HDSCjgCLb3LDdZzt8p1cVeucfoWq` | READY, "No pending migrations", health ok, manifest `theme_color #D9F61A`, favicon/icon 200, runtime hatası 0 |
| purge-all finansal veri koruması | `7835bcb` | `dpl_EJyt11Cmz6Xgf9y9sAqh87wJePkX` | READY, "No pending migrations", health ok (salt okunur kontrol; uç noktaya istek atılmadı) |

Geri dönüş: Vercel Instant Rollback (yeniden build yok). Finansal migration'lar (`20261208000000`, `20261209000000`) ve GÖREV 02/03 main'de DEĞİL. Canlı satış ve otomatik iade kapalı.

## Mevcut akış (değişmeyen)
`/api/cron/scrape-events` (18:00 UTC, `SCRAPER_ENABLED`) → `runEventScrapeJob` (`lib/scraper/sync.ts`): adaptörler (Bubilet, Passo, Biletino) → isteğe bağlı AI dedupe → hash ile toplu dedupe → upsert (internal etkinlikle çakışan atlanır, platform önceliği) → AI editör → öne çıkarma → kategori düzeltme → `scrape_runs`.

## GÖREV 06 — 1. aşama (bu dal)
| Bileşen | Dosya | Ne yapar |
|---|---|---|
| 81 il sözlüğü | `lib/discovery/provinces.ts` | Plaka, slug (mevcut `cities.slug` ile uyumlu; Afyonkarahisar = `afyon`), Türkçe ad, bölge; ilçe/bölge → il (Bodrum, Çeşme, Kapadokya…); yurt dışı/online; `resolveLocation` bilinmeyende `null` (sessizce İstanbul YOK) |
| Doğrulama | `lib/discovery/validate.ts` | Yazmadan önce: başlık, kaynak kimliği, https + platformun kendi alan adı, geçmiş/2 yıldan ileri/okunamayan tarih, bitiş < başlangıç düzeltmesi, fiyat, ücretsiz-fiyat çelişkisi, şehir normalizasyonu/ret, kapak görseli uyarısı |
| Güncellik | `lib/discovery/freshness.ts` | Kaynakta 3 gündür görünmeyen yayındaki harici etkinlik → `draft` adayı. Yalnızca sağlıklı taranan platform (hata 0, ≥10 kayıt); adaylar platformun %30'unu aşarsa işlem yok (tarayıcı kırık olabilir). Silme yok. |
| Entegrasyon | `lib/scraper/sync.ts` | Doğrulama raporu ve güncellik planı `scrape_runs.platform_stats._discovery`; şehir adları 81 il tablosundan; güncelleme yolunda normalize açıklama |

### Ortam değişkenleri
| Değişken | Varsayılan | Anlam |
|---|---|---|
| `DISCOVERY_FRESHNESS_MODE` | `dry_run` | `dry_run` yalnızca raporlar; `apply` taslağa alır; `off` hiç çalışmaz. **`apply` ayrı kullanıcı onayı ister.** |

### 1. aşama eksikleri → 2. aşamada (06.2) kapatıldı
Boş girdide İstanbul varsayılanı, kaynak başına bütçe, kapsama raporu, kaynak envanteri — aşağıda.

## GÖREV 06.2 — 2. aşama (bu dal, production'a ALINMADI)

### Konum (İstanbul varsayılanı yok)
- `lib/discovery/location.ts`: kanıt öncelikli çözümleyici. Kanıt sırası: yapılandırılmış alan → adres → schema.org → mekan adresi → ilçe → bilinen mekan → sayfa metni → liste URL şehri. Sonuç `verified | inferred | ambiguous | conflict | unknown`.
- Yalnızca `verified`/`inferred` yayınlanabilir; diğerleri `location_unknown` / `location_ambiguous` / `location_conflict` koduyla **inceleme kuyruğuna** düşer, hiçbir şehre atanmaz.
- Çok illi bölgeler (Kapadokya, Trakya, Saros, Karadeniz, Ege…) tek ile çözülmez. Belirsiz kelimeler (van, batman, ordu, side…) yalnız metinden il sayılmaz.
- `resolveCitySlug('')` artık `{slug:'', name:''}` döner.

### Kaynak envanteri (`lib/discovery/sources.ts`)
| Kaynak | Durum | İzin | Not |
|---|---|---|---|
| Bubilet | PERMISSION_REQUIRED | gerekli | Koşullar bot/scraping yasaklıyor |
| Passo | PERMISSION_REQUIRED | gerekli | Yazılı muvafakatsiz kopyalama yasak; iç API belgelenmemiş |
| Biletino | PERMISSION_REQUIRED | gerekli | Otomatik erişim yasak |
| Biletix | API_AVAILABLE | gerekli | Ticketmaster Discovery API / affiliate; adaptör yok |
| Biletimo | INACTIVE | bilinmiyor | Alan adı satılık; biletimGO ile karışabilir |
| Gecce | NOT_IMPLEMENTED | – | Bilet satıcısı değil (magazin) |
| Biletinial, BUGECE, Mobilet | NOT_IMPLEMENTED | gerekli/bilinmiyor | Adaptör yok |
| İzmir BB açık veri | CONFIGURATION_REQUIRED | verildi (lisans) | Veri seti güncelliği doğrulanmadı |

İzin durumu kullanım koşullarının arama özetlerinden derlendi; siteler bu ortamdan erişilemedi (canlı doğrulama **BLOCKED**). İzni olmayan kaynak yalnızca `DISCOVERY_SOURCES_ENABLED` listesindeyse çalışır.

### HTTP katmanı ve yalıtım (`lib/discovery/http.ts`)
Kaynak bağlamı (AsyncLocalStorage): yalnız https, izinli alan adı listesi, yönlendirmeler elle denetlenir, istek zaman aşımı + kaynak bütçesi + toplam bütçe (230 sn), 429/5xx için sınırlı yeniden deneme, 401/403 → `blocked` (aşılmaz), istek sayısı sınırı, iptal sinyali, sağlık sayaçları. Kaynaklar sırayla çalışır; biri düşerse diğerleri etkilenmez. Sonuç: `success | partial | failed | timeout | blocked | skipped`.

### Çalıştırma kilidi ve modlar
- `lib/discovery/run-lock.ts`: `pg_advisory_xact_lock` + "running" kontrolü; 10 dk'dan eski çalışma `failed` kapatılır. Admin "Şimdi çek" çakışmada 409.
- Preview'da (`PREVIEW_DB_ISOLATED` yoksa) tarama hiç başlamaz, kaynağa gidilmez.
- Modlar: `fetch_only` (yazma yok), `dry_run` (plan + rapor, yazma yok — **varsayılan**), `import` (yazar). Güncellik `apply` yalnız `import` ile etkin.

### Güncellik v2 (`lib/discovery/freshness.ts`)
Yalnız eksiksiz + başarılı taramada; hacim medyanın %50'sinin altına düştüyse işlem yok; ≥2 sağlıklı kaçırma + 3 gün; çok kaynaklı etkinlik başka kaynakta görülüyorsa korunur; %30 oran ve düşük hacimde en fazla 2 sınırı. Eylem yalnız `draft` (geri alınabilir); bilet/siparişe dokunulmaz.

### Tekilleştirme ve seans
`lib/discovery/dedupe-match.ts`: `same | ambiguous | different_session | different` (±15 dk, İstanbul günü). Aynı gün iki seans iki kayıt. Belirsiz eşleşme incelemeye. BiletFeed iç etkinliği ile eşleşen dış kayıt oluşturulmaz ve iç kayıt değiştirilmez.

### İçerik ve link güvenliği
- İzni olmayan kaynağın açıklaması ve afişi kopyalanmaz: olgusal açıklama + yer tutucu görsel.
- `lib/discovery/safe-url.ts` + `lib/events/ticket-url.ts`: dış bilet linki yalnız https, izinli alan adı, kimlik bilgisi/IDN/açık yönlendirme parametresi yok. Güvensiz linkte etkinlik sayfasına, asla ödeme sayfasına gidilmez. `rel="noopener noreferrer nofollow"`, "BiletFeed bu etkinliğin satıcısı değildir" notu (tr/en/de/ru). Fiyat doğrulanmamışsa JSON-LD `offers` yok.

### Admin
- `/admin/etkinlikler/kaynaklar`: kaynak kontrol merkezi (envanter, izin, son çalışmalar, sağlık, inceleme kuyruğu; onay/ret, payload'a denetim kaydı).
- `/admin/etkinlikler/kapsama`: il × kategori × platform kapsama, 81 ilin tamamı, filtreler, "veri yok".

### Kullanıcı tarafı ve SEO
- Şehir seçimi 81 il. `lib/discovery/presets.ts`: 16 hızlı keşif ön ayarı, Europe/Istanbul gün sınırları, diğer filtrelerle VE, `?kesif=`.
- Yaklaşan etkinliği olmayan il sayfası `noindex,follow` ve sitemap dışı; DB erişilemezse eski davranış.

### Veritabanı (migration gerekli)
`prisma/migrations/20261210000000_discovery_sources_review` (06.3'te `20261208000000`'dan yeniden adlandırıldı, bkz. 06.3): `event_external_sources`, `discovery_review_items`. Yalnız ekleme (CREATE IF NOT EXISTS, FK'ler DO bloğunda). Production benzeri tabanda (main şeması + eski migration'lar uygulanmış) `migrate deploy` ile uygulandı, tekrar çalıştırılabilir, `migrate diff` boş. Tablolar yoksa kod sessizce atlar (P2021).

### Ortam değişkenleri (06.2)
| Değişken | Varsayılan | Anlam |
|---|---|---|
| `DISCOVERY_IMPORT_MODE` | `dry_run` | `fetch_only` / `dry_run` / `import`. **`import` ayrı onay ister.** |
| `DISCOVERY_FRESHNESS_MODE` | `dry_run` | `apply` yalnız `import` ile etkin. **Ayrı onay.** |
| `DISCOVERY_SOURCES_ENABLED` | boş | Virgüllü kaynak kimlikleri; izni olmayan kaynak yalnız buradaysa çalışır |
| `SCRAPER_ENABLED` | değişmedi | Cron ana anahtarı |

### Testler
- Birim: konum (35), HTTP/kaynaklar, güncellik, eşleştirme, bilet linki (15), ön ayarlar (8).
- Entegrasyon (yerel PostgreSQL, `npm run test:integration`): `lib/scraper/sync.integration.test.ts` — kilit/eşzamanlılık, fetch_only/dry_run etkinlik ve finansal verilere yazmaz (yalnız operasyonel `scrape_runs` kaydı — salt okunur DEĞİL), import + seans ayrımı + içerik kopyalamama, konumsuz kayıt incelemeye, iç etkinlik değişmez, eksik taramada taslağa alma yok, finansal tablolar değişmez.
- Entegrasyon testi iki gerçek hata buldu: tarama işi iç etkinliklerin kategorisini değiştiriyordu (düzeltildi); migration index adı Prisma'nın beklediğinden farklıydı (düzeltildi). Build ayrıca `node:async_hooks`'un istemci paketine sızdığını gösterdi (`fetchHtml` → `lib/scraper/fetch-html.ts`).

### Production'a alma koşulları
1. Kullanıcı onayı; `main` merge = production deploy + migration'lar (`20261210000000` + `20261210010000`, yalnız ekleme). Öncesinde Neon yedek/restore noktası.
2. Merge sonrası varsayılan mod `dry_run` olduğu ve hiçbir kaynağın izni olmadığı için **production cron yeni etkinlik içe aktarmayı durdurur**. Bu bilinçli bir karardır; içe aktarma için kaynak izni + `DISCOVERY_SOURCES_ENABLED` + `DISCOVERY_IMPORT_MODE=import` ayrı onay ister.
3. `DISCOVERY_FRESHNESS_MODE=apply` ayrı onay.
4. Gerçek kaynak doğrulaması (ağ erişimi olan ortamda, izinli kaynakla) yapılmadan "çalışan kaynak" denmez.

### Açık
- Gerçek kaynak doğrulaması BLOCKED (bu ortamdan siteler erişilemez).
- İzinler: tüm ticari kaynaklar yazılı izin / iş ortaklığı gerektiriyor.
- Biletix Discovery API adaptörü ve İzmir açık veri adaptörü → 06.3'te yazıldı.

## GÖREV 06.3 — İzinli kaynaklar: açık veri, iş ortağı API'si, organizatör ve editoryal giriş (bu dal, production'a ALINMADI)

İlke: yeni kazıyıcı yok. Yalnızca **izinli** kaynaklar: açık veri (lisanslı), resmî iş ortağı API'si, organizatör gönderimi, admin editoryal girişi.

### Kaynak envanteri v2 (`lib/discovery/sources.ts`)
- Her kaynak: `kind` (OPEN_DATA / PARTNER_API / ORGANIZER_SUBMISSION / MANUAL_EDITORIAL / COMMERCIAL_SITE), resmî URL, `legal` (lisans, ticari kullanım, atıf metni+linkleri, görsel hakkı, saklama, son doğrulama tarihi/yöntemi), `technicalAccess`, `credentialsEnv`, `publishAllowed`, `userApproval`.
- **İzin ≠ etkinleştirme.** `sourceGate`: izin `granted` olmalı; `DISCOVERY_SOURCES_ENABLED` / `DISCOVERY_SOURCES` yalnız teknik anahtardır, izin yerine geçmez. Kimlik bilgisi ayrıca kontrol edilir.
- **Yayın kapısı** `publishGate` = izin + `publishAllowed` + `userApproval.approved`. Kodda İzmir ve Ticketmaster `approved=false` → import modunda bile etkinlik yazılmaz (`approvalBlocked`).
- Harici etkinlikler yalnızca kaynağı yayın kapısından geçiyorsa herkese görünür (`publishableExternalPlatforms`, `buildPublicListingFilter`). Onaylı kaynak yokken sorgular 06.2 ile aynıdır.

### İzmir BB açık veri pilotu (`lib/discovery/adapters/izmir.ts`)
- API: `https://openapi.izmir.bel.tr/api/ibb/kultursanat/etkinlikler` (liste) + `/etkinlik/{id}` (detay, seanslar). zod sözleşmesi, null-güvenli; kaynak etkinlik kimliği saklanır.
- Lisans: CC BY 4.0 (İzmir BB Açık Veri Lisansı, resmî sayfa 2026-12-08 okundu). Ticari kullanım serbest, atıf zorunlu.
- Atıf (`components/events/event-source-attribution.tsx`): "Etkinlik verileri: İzmir Büyükşehir Belediyesi Açık Veri Portalı — CC BY 4.0. Veriler BiletFeed tarafından biçimlendirilmiştir…" + veri seti ve lisans linkleri + "resmî ortağı değildir" notu.
- Görseller: hakları doğrulanmadı (afişler kultursanat.izmir.bel.tr'de, sanatçı/organizatör hakları olabilir) → **kopyalanmaz**, kategori varsayılan görseli.
- Mekan/ilçe: "İlçe Çok Amaçlı Salonlar" gibi toplu adlar tek mekana/ilçeye atanmaz; konum kanıtı yoksa inceleme kuyruğu.
- **Gerçek API doğrulaması (fetch_only, salt okuma, production DB yok):** `scripts/discovery/fetch-only.ts` ile 2026-12-08'de canlı liste **2 güncel kayıt** döndürdü; zod sözleşmesi geçti. Bilinmeyen kimlik detayı 200 + tüm alanlar null döner (adapter atlar). Etkinlik sayfası URL biçimi (SPA) doğrulanamadı → `eventPageVerified=false`, resmî sayfa linki yalnızca API verirse.

### Ücretsiz / biletsiz / devam eden etkinlikler
- CTA çözümleyici `lib/events/cta.ts` (`resolveEventCta`): Bilet Al · Ücretsiz Etkinlik · Rezervasyon Yap · Resmî Etkinlik Sayfası · Etkinliği İncele. Link **uydurulmaz**; dış linkte "BiletFeed ödeme almaz / satıcı değildir" notu; fiyat yoksa "Fiyat kaynakta".
- Zaman: `lib/discovery/event-timing.ts` (Europe/Istanbul) — yaklaşan / devam eden / bitmiş / çok günlü / uzun sergi / seanslı. Saat yoksa saat uydurulmaz.
- `notEndedWhere(now)` = `endDate >= now OR startDate >= now`. Harici etkinlikte listeleme kuralı "bitmemiş" (devam eden sergi görünür); iç satışlar hâlâ `isUpcomingEvent`.

### Ticketmaster Discovery API (`lib/discovery/adapters/ticketmaster.ts`)
- Anahtar yoksa **pasif** (`credentials_required`). `countryCode=TR`; tüm etkinliklerin Biletix olduğu varsayılmaz (sağlayıcı etiketi `saglayici-*`).
- Sayfalama (`size*page < 1000` derin sayfa sınırı), artımlı senkron: API'de `updatedSince` yok → `startDateTime…endDateTime` penceresi + kaynak kimliği. Asgari istek aralığı, önbellek, günlük kota, zaman aşımı/yeniden deneme (yalnız okuma).
- İptal/ertelenmiş/TBA/TR dışı atlanır; yalnız TRY fiyat aralığı; satış kapalıysa link yok.
- Affiliate linki **yalnızca** yapılandırılmış Impact tabanıyla (`TICKETMASTER_AFFILIATE_BASE`); yoksa resmî URL, sahte izleme linki yok. Hata mesajlarında anahtar maskelenir (`redactUrl`).
- Env (yalnız isimler): `TICKETMASTER_API_KEY`, `TICKETMASTER_API_BASE`, `TICKETMASTER_PAGE_SIZE`, `TICKETMASTER_MAX_PAGES`, `TICKETMASTER_WINDOW_DAYS`, `TICKETMASTER_MIN_INTERVAL_MS`, `TICKETMASTER_CACHE_TTL_SEC`, `TICKETMASTER_DAILY_QUOTA`, `TICKETMASTER_AFFILIATE_BASE`. Varsayılan kota 5000/gün, 2–5 istek/sn (resmî doküman).
- Koşullar: içerik makul süreden uzun saklanmaz; hak sahibi isterse 24 saatte kaldırılır; ticari gelir yalnızca affiliate sözleşmesiyle.
- Test: sentetik fixture'lar (`ticketmaster-page0/1.json`), 17 birim testi. **Gerçek yanıtla doğrulanmadı** (anahtar yok).

### Diğer açık veri kaynakları (araştırma, 2026-12-08)
| Kaynak | Bulgu | Karar |
|---|---|---|
| İBB Açık Veri (data.ibb.gov.tr, Kültür Daire Bşk.) | İBB Açık Veri Lisansı; veri setleri çoğunlukla **istatistik** (etkinlik tür/sayıları XLSX, Bulgur Palas, Şehir Tiyatroları, kütüphane sayıları) — canlı takvim değil | Eklenmedi (istatistik etkinlik kaynağı sayılmaz) |
| kultursanat.istanbul | Lisanslı açık veri/API bulunamadı | Eklenmedi; izin gerekli |
| Ankara BB (acikveri.ankara.bel.tr, kultursanat.ankara.bel.tr) | Etkinlik için açık API/lisanslı veri seti bulunamadı | Eklenmedi |
| Kadıköy Bld. açık veri | Yeldeğirmeni Sanat Merkezi etkinlik/katılımcı **sayıları** | Eklenmedi (istatistik) |
| İzmir BB eski CSV (acikveri.bizizmir.com "kultur-sanat-etkinlikleri") | Son güncelleme 2021 → tarihsel | API sürümü kullanıldı |
| Kültür ve Turizm Bakanlığı / Devlet Tiyatroları | Açık etkinlik veri seti/API bulunamadı (veriseti.gov.tr doğrudan doğrulanamadı) | Eklenmedi; resmî talep yazılabilir |
Ticari bilet siteleri (Bubilet, Passo, Biletino, Biletinial, Bugece, Mobilet): kullanım koşulları otomatik erişimi/kopyalamayı yazılı izin olmadan yasaklıyor → yalnızca yazılı iş ortaklığıyla. Biletix için tek resmî kanal Ticketmaster affiliate + Discovery API.

### Organizatör satışsız listeleme (`lib/events/listing-mode.ts`)
- Akış: Organizatör → Etkinlik ekle (yeni "Satış şekli" bölümü) → editoryal onay → yayın. Yeni panel yok.
- Modlar: `sell` (mevcut satış, canlı satış kapalı kalır) · `free_entry` · `external_ticket` · `reservation` · `info`. Mod `erisim-<mod>` etiketi olarak, link `Event.externalUrl`'de saklanır; `listingType` iç kalır (şema değişikliği yok).
- Satışsız modda bilet türü oluşturulmaz. Kullanıcı `erisim-*` etiketi giremez; güncellemede sistem etiketleri korunur.
- `checkOrganizerLink`: yalnız https; kimlik bilgisi, standart dışı port, IP, özel ağ, punycode, kısaltıcı, biletfeed alanı, yönlendirme parametresi ve aşırı uzunluk reddedilir (taklit/oltalama önlemi).
- Bilinen ürün kararı: onay sonrası organizatör içerik düzenlemeleri yeniden onaysız yayına girer (3f503ae, mevcut davranış). Satış şekli etiketleri korunur.

### Admin editoryal etkinlik (`lib/services/editorial-events.ts`, `POST /api/admin/events`)
- `events.manage` izni + `guardAdminMutation` (aynı köken). Alanlar: ad, sanatçı, il+ilçe, mekan, organizatör, başlangıç/bitiş, kategori, seanslar, fiyat/ücretsiz, dış bilet linki, resmî kaynak, görsel izni, editoryal açıklama, yayın durumu.
- `sell` modu editoryalde yok; görsel yalnızca hak beyanıyla. Tekilleştirme: olası kopya varsa **409 + adaylar**; `confirmDuplicate` ile bilinçli geçiş. Denetim izi `seo.editorial`.

### Mevcut harici etkinliklere geçiş planı
1. Silme yok. Finansal ilişkili (sipariş/bilet) hiçbir kayıt silinmez.
2. Harici etkinlikler 06.2'de de kamu listelerinde/detayda gösterilmiyordu (sorgular `listingType: 'internal'`). 06.3 bunu yalnızca yayın kapısı açık kaynaklar için açar; diğerleri DB'de kalır, admin görür, herkese gösterilmez.
3. İzinsiz kaynaktan yeni toplama yapılmaz (`sourceGate`).
4. Bayat kayıt: güncellik planı `dry_run` (yalnız rapor); `DISCOVERY_FRESHNESS_MODE=apply` ayrı onay.
5. Doğrulanamayan link: dış CTA yalnızca güvenli link kontrolünden geçerse; aksi halde "Etkinliği İncele".

### Çalıştırma modları ve kilit
- `dry_run` / `fetch_only`: **yalnızca `scrape_runs` satırı** yazılır; etkinlik/mekan/şehir/kategori/organizatör/bilet türü/kaynak tablolarında değişiklik yok (entegrasyon testi sayaçlarla doğrular).
- Kilit: `pg_advisory_xact_lock` yalnızca kısa "kontrol + running satırı ekle" işleminde tutulur; `scrape_runs` 'running' satırı 10 dk kira (lease) işlevi görür. İşlem kapsamlı kilit PgBouncer/Neon havuzuyla güvenlidir (oturum kilidi kullanılmaz).

### Migration'lar (yalnız ekleme)
| Dosya | SHA256 | Satır |
|---|---|---|
| `20261210000000_discovery_sources_review/migration.sql` | `91bbe62b97a20eedfea3ded7c167155b8afebbd0eb717c7991c56cdb198fac34` | 61 |
| `20261210010000_discovery_open_data_platforms/migration.sql` | `579d6ef284e7b12f256887c197be0f87e8ab960283ddcd970d7f7fa13f5ab17a` | 6 |

- Yeniden adlandırma: 06.2'deki `20261208000000_discovery_sources_review`, finansal dalın `20261208000000_payment_captures_and_refunds` (BLOCKED) ile aynı öneki taşıyordu → `20261210000000`. Hiçbir ortamda uygulanmadığından güvenli. Finansal `20261209000000_provider_reconciliation` da BLOCKED; keşif migration'ları ondan sonra sıralanır.
- İkinci migration: `ALTER TYPE "ExternalPlatform" ADD VALUE IF NOT EXISTS 'IZMIR_ACIK_VERI'` / `'TICKETMASTER'` (tekrar çalıştırılabilir).
- Yerel PostgreSQL'de main şeması (son migration `20260916150000`) üzerine `migrate deploy` + `migrate diff` boş (exit 0).

### Admin ekranları ve tarayıcı testi
- `/admin/etkinlikler/kaynaklar`: ayrık durum rozetleri (Teknik olarak hazır · Açık lisans doğrulandı · API anahtarı bekliyor · Kullanım izni bekliyor · Gerçek kaynak testi bekliyor · Pasif · İnceleme bekliyor · Aktif) + "Lisans / izin" sütunu. `/admin/etkinlikler/kapsama`: IZMIR_ACIK_VERI ve TICKETMASTER sütunları.
- Yerel Playwright (yerel PostgreSQL, sentetik veri): anonim → /giris; rozetler beklenen; boş gövde 400, çapraz köken 403, editoryal kopya 409, kötü link 400; ücretsiz sergi "Ücretsiz Etkinlik"; harici konser "Bilet Al" (`_blank`, `nofollow`, "ödeme almaz" notu); onaysız İzmir etkinliği 404; sistem etiketleri gizli. Bulunan hata (iç etkinlikte dış link CTA'sı görünmüyordu) düzeltildi.

### İş ortaklığı e-postası şablonu (GÖNDERİLMEDİ — yalnızca şablon)
Gönderim kullanıcı kararıdır; kaynak başına alıcı ve koşullar doğrulanmalı.

> Sayın Yetkili,
>
> Türkiye genelinde etkinlik keşfi, organizatör yönetimi ve dijital biletleme alanlarında faaliyet gösteren Biletfeed.com olarak platformunuzla karşılıklı fayda sağlayabilecek bir iş ortaklığı geliştirmek istiyoruz.
>
> Biletfeed, kullanıcıların farklı şehirlerde düzenlenen konser, festival, tiyatro, kültür-sanat ve eğlence etkinliklerini merkezi bir platform üzerinden keşfetmesini amaçlamaktadır.
>
> İş ortaklığımız kapsamında, platformunuzda satışta bulunan etkinliklerin izinli bir veri entegrasyonu aracılığıyla Biletfeed üzerinde listelenmesini ve bilet satın almak isteyen ziyaretçilerin doğrudan resmî satış sayfalarınıza yönlendirilmesini hedefliyoruz.
>
> Bu doğrultuda aşağıdaki konularda bilgi almak isteriz:
> - Etkinlik verilerinin API, XML, JSON veya diğer veri paylaşım yöntemleriyle sağlanması.
> - Etkinlik bilgilerinin ve görsellerinin kullanım koşulları.
> - Affiliate veya yönlendirme iş ortaklığı programları.
> - Satış ve yönlendirme takibi.
> - Potansiyel komisyon ve ticari iş birliği modelleri.
>
> Amacımız, platformunuzun satış süreçlerine müdahale etmek değil, etkinliklerinize ek görünürlük kazandırmak ve yeni potansiyel müşteriler yönlendirmektir.
>
> Konuyla ilgili değerlendirmelerinizi ve mevcut iş ortaklığı seçeneklerinizi paylaşmanızı rica ederiz.
>
> Saygılarımızla,
> Biletfeed İş Geliştirme
> Web: https://biletfeed.com · E-posta: destek@biletfeed.com

### Marka (06.3)
- `biletfeed_App_icon.png` ve `playstore-assets/biletfeed_icon_512.png`: geometri korunarak #000000 zemin + #D9F61A bilet/B (`scripts/brand/recolor-app-icons.py`); orijinaller `*-orange-original.png`. Mağazaya yükleme yapılmadı.
- Açık zemin için `public/brand/logo-mono-black(.png|-sm.png)` — `logo-dark` ile birebir aynı alfa (geometri), tamamen siyah (`scripts/brand/generate-logo-mono.py`). Mevcut logolar ve hareketli-B favicon değişmedi; kullanım yerleri değiştirilmedi (marka kararı).

### Production'a alma koşulları (06.3)
1. Kullanıcı onayı + Neon yedek/restore noktası; `main` merge = production deploy + iki migration.
2. Merge sonrası onaylı harici kaynak olmadığı için kamu sorguları bugünkü production ile aynıdır (yalnız dahili etkinlikler) ve cron içe aktarmaz (bilinçli).
3. İzmir için: kodda `userApproval.approved=true` (kullanıcı kararı) + `DISCOVERY_SOURCES_ENABLED` + önce Preview/izole DB'de `fetch_only` → `dry_run` raporu → `DISCOVERY_IMPORT_MODE=import` ayrı onay.
4. Ticketmaster: affiliate kabulü + `TICKETMASTER_API_KEY` + `fetch_only` gerçek yanıt doğrulaması + onay.
5. `DISCOVERY_FRESHNESS_MODE=apply` ayrı onay.

## GÖREV 06.4 — Keşif motorunun tamamlanması (bu dal, production'a ALINMADI — release BLOCKED)

Release durumu: **BLOCKED** — Neon production şeması/migration geçmişi/geri yükleme doğrulaması ve izole (Neon branch) test DB erişimi sağlanana kadar. Production migration onayı yok.

### İzmir pilotu — izole veritabanında gerçek kaynakla
Kullanıcı kararı (2026-12-08): İzmir BB açık veri ilk pilot kaynak olarak **kaynak stratejisi** düzeyinde onaylandı (production import/migration/cron onayı DEĞİL). Kodda `userApproval.approved=false` kalır.

`scripts/discovery/isolated-pilot.ts` (yalnız `localhost` DB kabul eder; onay yalnız süreç belleğinde açılır). Yerel kopya DB `biletfeed_izmir_pilot`, gerçek API, 2026-12-08:

| Adım | Sonuç | Etkinlik | Mekan | Bilet türü | Sipariş | İnceleme | Kaynak kaydı | scrape_runs |
|---|---|---|---|---|---|---|---|---|
| fetch_only | 2 kayıt alındı | 0 | 0 | 0 | 0 | 0 | 0 | +1 |
| dry_run | plan: 2 oluştur | 0 | 0 | 0 | 0 | 0 | 0 | +1 |
| import (1.) | 2 oluşturuldu | +2 | +1 | 0 | 0 | 0 | +2 | +1 |
| import (2.) | 2 güncellendi | 0 | 0 | 0 | 0 | 0 | 0 | +1 |

- Normalizasyon: başlıktaki "SERGİ:" öneki ayrıldı; kaynakta Word kaynaklı bozuk kesme işareti (`İzmir"in`) onarıldı (`İzmir'in`).
- Devam eden etkinlik: 6583 (11.12.2025–13.12.2026) ve 6835 (02.04–31.12.2026) sergileri başlamış ama bitmemiş → listelenebilir.
- Ücretsiz: her ikisi `ucretsiz` etiketi, fiyat 0; kaynakta bilet/bilgi linki yok → `externalUrl` boş, **link uydurulmadı**, CTA "Ücretsiz Etkinlik".
- Konum: 6835 "İlçe Çok Amaçlı Salonlar" + "Çırpı, Ören, Kemalpaşa vb." → mekan/ilçe atanmadı (uyarı raporlandı), şehir İzmir (kaynağın kendisi).
- Görsel: kaynak görseli kopyalanmadı; kategori yer tutucusu (kategoriye atanmış BiletFeed görseli, yoksa marka görseli).
- Atıf: kaynak kaydı `IZMIR_ACIK_VERI` → etkinlik sayfasında CC BY 4.0 atfı, veri seti/lisans linki ve "biçimlendirilmiştir" notu (06.3 bileşeni).
- Mükerrer: 2. import yeni kayıt oluşturmadı; `external_event_id` başına tek satır.
- **"Salt okunur" değil:** fetch_only/dry_run etkinlik, mekan, bilet türü ve finansal tablolara yazmaz; operasyonel `scrape_runs` satırı (+ kilit) yazar.

### Organizatör düzenleme moderasyonu
- Kural: `lib/events/edit-moderation.ts`. Yayındaki onaylı etkinlikte önemli alanlar (ad, sanatçı, mekan, şehir, tarih/seans, satış/rezervasyon linki, satış şekli, ücretli/ücretsiz, kategori, çevrim içi, görseller, niteliği değiştiren açıklama) **revizyona** gider; canlı satır onaya kadar eski sürümü gösterir. Yazım düzeltmesi (başlıkta ≤%10 karakter, açıklamada ≤%10 kelime, rakamlar aynı) doğrudan uygulanır.
- Veri modeli: yeni tablo yok — `events.seo.pendingRevision` (patch + alanlar + gönderen) ve `events.seo.moderationLog` (son 50, kullanıcı kimliği).
- Atlama koruması: onaylı ama yayında olmayan (taslak/iptal) etkinlikte önemli değişiklik `approvedAt`'i düşürür → yeniden yayın yalnız onay kuyruğuyla. Organizatör `approvedAt` değiştiremez.
- Satılmış bilet varken: satış şekli/ücret modeli/link değişikliği reddedilir (destek). Tarih/mekan/şehir/ad/sanatçı değişikliği onaylanınca etkinlik sayfasına sistem duyurusu eklenir.
- Acil iptal/erteleme: `POST /api/organizer/events/[id]/urgent-notice` (onay kutusu zorunlu) — beklemeden duyuru; iptal `cancelled` yapar, erteleme `ertelendi` etiketi ekler; yeni tarih ayrıca revizyona gider; **iade başlatmaz**. Denetim izine yazılır.
- Sistem duyuruları negatif sıralıdır; organizatörün kural/duyuru kaydı bunları silemez.
- Admin: `/admin/etkinlik-onay` → "Yayındaki etkinliklerde bekleyen değişiklikler" (onayla/reddet + not), `POST /api/admin/events/[id]/revision` (`events.approve`).
- Açık: bilet sahiplerine e-posta/push bildirimi otomatik gönderilmez (yalnız sayfa duyurusu); ROADMAP'te.

### Marka kararı (resmî)
Light Mode → `logo-mono-black`; Dark Mode → orijinal beyaz + Neon Lime; favicon: hareketli B (siyah + Neon Lime). Uygulama/mağaza ikonları kabul edildi; mağazaya otomatik yükleme yok.

### Migration güvenliği ve birleştirme sırası
- Eski ad `20261208000000_discovery_sources_review` yalnızca `feat/gorev-06-discovery-engine` dalının git geçmişinde (commit `81b960f`) bulunur; uzak dalların hiçbiri (main dahil) bu dosyayı içermez.
- Production'a yalnız `main` deploy edilir ve migration yalnız production build'inde çalışır (`scripts/migrate-deploy.ts`: Vercel Preview'da atlanır). Dal hiç merge edilmediği için production `_prisma_migrations` eski adı içeremez (son uygulanan: `20260916150000`, 2026-12-08 production build logları "No pending migrations").
- Yerel silinebilir DB'ler tarandı (`biletfeed_test`, `mig_sim`, `biletfeed_m31`, `biletfeed_m31a`, `biletfeed_brand`, `biletfeed_disc_it`, `biletfeed_izmir_pilot`): hiçbirinde eski ad yok.
- Doğrulanamayan: Neon production `_prisma_migrations` tablosu doğrudan okunamadı (Neon erişimi yok). Release öncesi: `SELECT migration_name FROM _prisma_migrations WHERE migration_name LIKE '202612%';` boş dönmeli.
- Birleştirme sırası: finansal `20261208000000_payment_captures_and_refunds`, `20261209000000_provider_reconciliation` (BLOCKED) ve keşif `20261210000000`, `20261210010000` farklı tablolara dokunur. Önerilen sıra ada göre: önce finansal, sonra keşif. Keşif önce giderse `prisma migrate deploy` sonradan gelen daha eski adlı finansal migration'ları yine uygular (bekleyenleri sırayla uygular). Uygulanmış hiçbir migration dosyası değiştirilmez/yeniden adlandırılmaz.

### Testler
- Birim: 528 geçti, 42 atlandı. Atlananların tamamı veritabanı gerektiren 5 entegrasyon dosyası (DB yoksa `describe.skip`): `prisma.integration` 9, `orders.integration` 9, `sync.integration` 12, `editorial-events.integration` 7, `event-revisions.integration` 5.
- Eski "18 atlanan" = yalnız `prisma` 9 + `orders` 9. Artış, 06.2–06.4'te eklenen entegrasyon dosyalarıdır; hiçbir test özellik başarılı görünsün diye atlanmadı.
- Entegrasyon (yerel PostgreSQL, `npm run test:integration`): 42/42 geçti.
