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

### Bilinen eksikler / sonraki aşamalar
- `normalize.ts` `resolveCitySlug` boş girdide hâlâ İstanbul döndürüyor; doğrulama bilinmeyen şehri yakalar ama boş girdiyi yakalayamaz → adaptörlerde boş şehir için `null` dönüşü (2. aşama).
- Adaptör başına zaman bütçesi (300 sn cron limiti) ve paralel tarama.
- Şehir/kategori kapsama raporu (admin): il başına yaklaşan etkinlik, platform sağlığı geçmişi.
- Biletix/Biletimo/Gecce adaptörleri listede değil (yalnız Bubilet, Passo, Biletino aktif).
- Canlı scraper davranışı bu dalda çalıştırılmadı (production DB'ye yazacağı için); doğrulama birim testleriyle.
