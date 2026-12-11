# Veritabanı felaket kurtarma (DR) planı — Neon production

> Durum: **PLAN.** Bu belge hiçbir production ayarını değiştirmez. Her adım ayrı kullanıcı onayı ister.
> Tarih: 2026-12-11 · Kapsam: FAZ 7.1 §19

## Mevcut durum (salt okuma ile doğrulandı)

| Konu | Değer |
|---|---|
| Neon proje | `wandering-cake-65664818` |
| Production dalı | `br-flat-mud-asoz5fcu`, timeline `58c682ea…` |
| Staging dalı | `staging-launch-03` (`br-solitary-cake-asvtjyfn`), timeline `af449a13…`, yalnız şema + sentetik veri |
| Prova dalı | `g02-prova-20261210` (`br-rough-boat-asp04azm`): production kopyası + G02 migration |
| PITR geçmiş saklama | 7 gün |
| Production dalı korumalı mı | **Hayır** (`protected: false`) |
| Son uygulanan migration | `20261207000000_auth_session_revocation` |

## Riskler

1. Korumasız production dalı yanlışlıkla silinebilir, sıfırlanabilir (reset from parent) ya da geri yüklenebilir.
2. PITR 7 gün: bir hata 7 günden geç fark edilirse veri geri alınamaz.
3. Geri yükleme hiç prova edilmedi; süresi (RTO) bilinmiyor.
4. Migration geri alma (down) yok. Düzeltmeler yalnız ileri yönlü yapılabilir.

## Önerilen adımlar (her biri ayrı onay)

| # | Adım | Etki | Maliyet |
|---|---|---|---|
| D1 | Production dalını **protected** yap | Silme/reset engellenir. Uygulama bağlantısı değişmez. | Yok (plan özelliği; planda yoksa ücretli olabilir; kontrol edilmeli) |
| D2 | PITR saklama süresini gözden geçir (7 → 14/30 gün) | Depolama artar | **Ücretli olabilir.** Abonelik/ödeme ayarı olduğu için yalnız açık talimatla. |
| D3 | Finansal migration'dan **hemen önce** adlandırılmış snapshot veya dal (`pre-g02-YYYYMMDD`) | Anlık geri dönüş noktası | Depolama (küçük) |
| D4 | Restore provası: PITR ile *yeni bir dala* geri yükle (production'a değil) | Production'a dokunmaz | Geçici compute |
| D5 | Prova dalında doğrulama: satır sayıları, son sipariş/bilet, `_prisma_migrations` | — | — |
| D6 | RTO/RPO'yu ölç ve bu belgeye yaz; prova dalını sil | — | — |

## Restore provası (D4–D6): çalıştırma adımları

1. Zaman noktası seç: örneğin 1 saat önce.
2. Neon'da bu noktadan **yeni dal** oluştur: `dr-prova-YYYYMMDD`. Production dalında restore **yapılmaz**.
3. Yeni dala salt okunur bağlan ve şunları karşılaştır:
   - `SELECT count(*) FROM orders / purchased_tickets / invoices / payment_captures`
   - `SELECT max(created_at) FROM orders` → seçilen zaman noktasından önce olmalı
   - `SELECT migration_name, checksum FROM _prisma_migrations ORDER BY finished_at DESC LIMIT 5` → production'la aynı olmalı
   - `SELECT current_setting('neon.timeline_id', true)` → production'dan farklı olmalı
4. Geçen süreyi kaydet (RTO). Kaybedilen pencereyi kaydet (RPO = seçilen nokta ile olay anı arası).
5. Prova dalını sil. Bu adım yalnız oluşturan kişi tarafından, adı doğrulanarak yapılır.

## Gerçek olayda geri dönüş

- **Uygulama hatası, veri sağlam:** Vercel'de önceki production deployment'ına geri al. DB'ye dokunulmaz. Yeni migration'lar yalnız ekleme yaptığı için eski kod yeni tablolarla çalışır.
- **Veri bozulması:** (1) satışı durdur (`PAID_CHECKOUT_ENABLED` kapalı kalır); (2) bozulma öncesine yeni dal aç; (3) farkı oradan çıkarıp **elle, inceleyerek** düzelt. Production dalını toptan geri yükleme son çaredir ve sonrasında gelen ödemeleri kaybettirir; sağlayıcı mutabakatı (G03) ile tamamlanmalıdır.
- Production'da `_prisma_migrations` elle düzenlenmez. Uygulanmış migration dosyaları ve checksum'lar değiştirilmez.

## Finansal migration öncesi kontrol listesi

- [ ] D1 tamam (dal korumalı)
- [ ] D3 snapshot/dal alındı, adı kayıtlı
- [ ] Prova dalında (`g02-prova-…` güncel kopya) tüm yeni migration'lar uygulandı, `migrate diff` boş
- [ ] PR #26 (drift / baseline) **ayrı** tutuldu; bu sürümle birleştirilmedi
- [ ] `PAID_CHECKOUT_ENABLED`, `WALLET_ENABLED`, `RECON_CRON_MODE` kapalı
