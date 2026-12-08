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
`prisma/migrations/20261208000000_discovery_sources_review`: `event_external_sources`, `discovery_review_items`. Yalnız ekleme (CREATE IF NOT EXISTS, FK'ler DO bloğunda). Production benzeri tabanda (main şeması + eski migration'lar uygulanmış) `migrate deploy` ile uygulandı, tekrar çalıştırılabilir, `migrate diff` boş. Tablolar yoksa kod sessizce atlar (P2021).

### Ortam değişkenleri (06.2)
| Değişken | Varsayılan | Anlam |
|---|---|---|
| `DISCOVERY_IMPORT_MODE` | `dry_run` | `fetch_only` / `dry_run` / `import`. **`import` ayrı onay ister.** |
| `DISCOVERY_FRESHNESS_MODE` | `dry_run` | `apply` yalnız `import` ile etkin. **Ayrı onay.** |
| `DISCOVERY_SOURCES_ENABLED` | boş | Virgüllü kaynak kimlikleri; izni olmayan kaynak yalnız buradaysa çalışır |
| `SCRAPER_ENABLED` | değişmedi | Cron ana anahtarı |

### Testler
- Birim: konum (35), HTTP/kaynaklar, güncellik, eşleştirme, bilet linki (15), ön ayarlar (8).
- Entegrasyon (yerel PostgreSQL, `npm run test:integration`): `lib/scraper/sync.integration.test.ts` — kilit/eşzamanlılık, fetch_only/dry_run yazmaz, import + seans ayrımı + içerik kopyalamama, konumsuz kayıt incelemeye, iç etkinlik değişmez, eksik taramada taslağa alma yok, finansal tablolar değişmez.
- Entegrasyon testi iki gerçek hata buldu: tarama işi iç etkinliklerin kategorisini değiştiriyordu (düzeltildi); migration index adı Prisma'nın beklediğinden farklıydı (düzeltildi). Build ayrıca `node:async_hooks`'un istemci paketine sızdığını gösterdi (`fetchHtml` → `lib/scraper/fetch-html.ts`).

### Production'a alma koşulları
1. Kullanıcı onayı; `main` merge = production deploy + migration (`20261208000000`, yalnız ekleme). Öncesinde Neon yedek/restore noktası.
2. Merge sonrası varsayılan mod `dry_run` olduğu ve hiçbir kaynağın izni olmadığı için **production cron yeni etkinlik içe aktarmayı durdurur**. Bu bilinçli bir karardır; içe aktarma için kaynak izni + `DISCOVERY_SOURCES_ENABLED` + `DISCOVERY_IMPORT_MODE=import` ayrı onay ister.
3. `DISCOVERY_FRESHNESS_MODE=apply` ayrı onay.
4. Gerçek kaynak doğrulaması (ağ erişimi olan ortamda, izinli kaynakla) yapılmadan "çalışan kaynak" denmez.

### Açık
- Gerçek kaynak doğrulaması BLOCKED (bu ortamdan siteler erişilemez).
- İzinler: tüm ticari kaynaklar yazılı izin / iş ortaklığı gerektiriyor.
- Biletix Discovery API adaptörü ve İzmir açık veri adaptörü yazılmadı.
