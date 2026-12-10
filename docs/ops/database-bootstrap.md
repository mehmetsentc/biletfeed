# Veritabanı bootstrap ve felaket kurtarma

## Sorun

`prisma migrate deploy` boş bir PostgreSQL veritabanında ilk migration'da durur:

```
20260623000000_organizer_panel_full — ERROR: relation "organizers" does not exist
```

Proje migration'lara geçmeden önce şema `prisma db push` ile kurulmuştu. İlk migration
(`17cfe23`, 2026-06-23) temel tabloların var olduğunu varsayar. Zincirde bir baseline yok.

## İki ayrı senaryo

### A. Mevcut veritabanının güncellenmesi (production dahil)

Değişmedi. Yalnız `scripts/migrate-deploy.ts` → `prisma migrate deploy` çalışır; bu yol
yalnız Vercel **production** build'inde etkindir.

- `prisma/bootstrap/` dizini `prisma/migrations/` altında **değildir**; Prisma onu görmez.
- Production `_prisma_migrations` tablosuna elle INSERT, UPDATE veya DELETE yapılmaz.
- Uygulanmış migration dosyaları ve checksum'ları değişmez.

### B. Sıfırdan boş veritabanı (felaket kurtarma, yeni ortam)

Önce mümkünse Neon zaman noktasına geri dönüş (PITR) veya yedekten geri yükleme tercih
edilir; veri yalnız oradan gelir. Bu yöntem **şemayı** kurar, veri getirmez.

```bash
# Önce karar (hiçbir şey yazmaz)
BOOTSTRAP_DATABASE_URL=postgresql://... npx tsx scripts/db/bootstrap-empty-database.ts --dry-run
# Uygula
BOOTSTRAP_DATABASE_URL=postgresql://... npx tsx scripts/db/bootstrap-empty-database.ts --confirm
```

Adımlar:

1. **Durum okunur:** `public` şemasındaki tablo sayısı ve `_prisma_migrations` varlığı/satır sayısı.
2. **Karar verilir** (`lib/db/bootstrap-plan.ts`):

| Durum | Karar |
|---|---|
| Hiç tablo yok, geçmiş yok | `prisma/bootstrap/00-baseline.sql` (tek transaction) → `prisma migrate deploy` |
| `_prisma_migrations` var | Yalnız `prisma migrate deploy` (production ile aynı yol; bekleyen yoksa DDL çalışmaz) |
| Tablo var, geçmiş yok | **Reddedilir** (çıkış 2); hiçbir şey yazılmaz |
| Geçmiş tablosu boş, tablo yok | **Reddedilir** (yarım kurulum; veritabanını yeniden oluşturun) |

3. **Güvenlik:**
   - `VERCEL_ENV=production` ise reddedilir.
   - Hedef, uygulamanın `DATABASE_URL` değeriyle aynı veritabanıysa reddedilir (`-pooler` farkı dahil).
   - Hedef ayrı değişkende verilir: `BOOTSTRAP_DATABASE_URL`.

`00-baseline.sql` içeriği:

- Migration öncesi şema: `17cfe23^` sürümündeki `prisma/schema.prisma`'dan `prisma migrate diff --from-empty` ile üretildi.
- Prisma'nın standart, **boş** `_prisma_migrations` tablosu. Satırları `migrate deploy` kendisi ekler; checksum'ları Prisma hesaplar.
- `DROP`, `DELETE`, `TRUNCATE` veya `UPDATE` içermez.
- G02/G03 içermez; onlar bu dalda olmayan, onay bekleyen migration'lardır.

## Doğrulama (izole PostgreSQL 18.7, yerel; production'a dokunulmadı)

| Senaryo | Sonuç |
|---|---|
| Boş DB, `--dry-run` | Karar: baseline + deploy; yazma yok |
| Boş DB, `--confirm` | 39 migration uygulandı; 39 satır, 39 tamamlandı, 0 geri alınmış |
| Checksum'lar | 39/39 migration dosyasının SHA-256 değeriyle aynı |
| Tekrar çalıştırma | "No pending migrations"; `pg_dump --schema-only` özeti değişmedi |
| Production kopyası benzetimi (tam geçmiş + sentetik veri) | Yalnız deploy; şema ve veri değişmedi |
| Geçmişsiz dolu DB | Reddedildi (çıkış 2); mevcut tablo yerinde |
| Hedef = `DATABASE_URL` | Reddedildi |
| `VERCEL_ENV=production` | Reddedildi |
| Entegrasyon paketi, bootstrap edilmiş DB'de | 85/85 |

## Bilinen ve ayrı tutulan konu: `schema.prisma` ↔ migration farkı

Bootstrap edilen şema ile `prisma/schema.prisma` arasında `prisma migrate diff` 50 ifadelik fark verir:

- Eski `feed_*` indeksleri ve yabancı anahtarları.
- `organizer_rule_templates.customRules` / `custom_rules`.
- Bazı `id` / `updated_at` varsayılanları.

Bu fark, production için daha önce kayda geçen 49 satırlık farkla aynı kategorilerdedir. Bootstrap'ın sonucu
değil, migration dosyaları ile `schema.prisma`'nın ayrışmasından gelir. Bootstrap, production'ın migration
geçmişinin ürettiği şemayı yeniden üretir; o farkı düzeltmez ve düzeltmeye çalışmaz.

Farkın giderilmesi ayrı bir onaylı migration işidir.

Birebir eşitlik production şemasının okunmasıyla doğrulanmadı. Kategoriler, önceki production ölçümüyle karşılaştırıldı.
