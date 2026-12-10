# Ertelenmiş finansal aktivasyon kaydı

Durum tarihi: 10 Aralık 2026. Karar: iyzico, Paraşüt ve finansal migration'lar tasarım
çalışmalarından sonra, en son aktive edilecek. **Canlı satış: NO-GO.**
Kartla ödeme sorunu çözülmüş değildir.

Bu belgede kart bilgisi, parola, bağlantı adresi veya gizli anahtar yoktur ve eklenmez.

## Bekleme modundaki kurallar

Şunlar ayrı onay olmadan yapılmaz:

- iyzico Sandbox veya canlı kart testi, 3D Secure denemesi.
- Gerçek tahsilat, iade veya hakediş ödemesi.
- Paraşüt test veya gerçek faturası, Plus aboneliği.
- G02 / G03 production migration'ı.
- Finansal onarım (repair) işlemi.
- Şema onarımı.
- Sağlayıcı anahtarı değişikliği.

Mevcut ödeme kodu, callback'ler, migration dosyaları, testler ve env yapısı korunur.
Tasarım branch'leri G02/G03 dosyalarını içermez.

## 1. iyzico 3D Secure çerçeve (iframe) sorunu

- Ödeme formu `/odeme/guvenli/[orderId]` sayfasında iyzico CPP iframe'i içinde açılır
  (`components/payments/iyzico-checkout-page-client.tsx`, `lib/services/payment-page.ts`).
- 10.12.2026 canlı 5 TL testlerinde (kullanıcının onayı ve kendi kartıyla) kartla ödeme
  3D Secure adımında Chrome'da "Bu içerik engellenmiştir" hatası verdi.
- Bulunan ilk neden sitenin CSP `frame-src` kuralıydı. `576e2d8` (deploy `dpl_Bj6uZD2N`) yalnızca
  `/odeme/guvenli/*` için `frame-src`'ye `https:` ekledi; diğer sayfalar dar listede.
- Sonraki denemelerden biri SMS adımına ulaştı. Bu deneme, kullanıcının ağındaki DNS
  `sanalpos.halkbank.com.tr` adresini çözemediği için tamamlanamadı (sitenin sorunu değil).
- Bir sonraki denemede çerçeve yine engellendi. Bu kez büyük olasılıkla engelleyen, açılan sayfanın
  kendi `frame-ancestors` / `X-Frame-Options` kuralıydı (iyzico ara sayfası, banka ACS sayfası
  veya kendi sonuç sayfamız: tüm sayfalarımız `X-Frame-Options: DENY` ve `frame-ancestors 'none'`).
  Kesin kaynak doğrulanmadı.
- Production test kayıtları:
  - Test etkinliği `b17ef000-0000-4000-8000-202612100001` taslakta, bilet türü `paused`.
  - 5 test siparişinin hiçbiri ödenmedi.
  - Bu kayıtlar silinmez ve değiştirilmez.
- Kullanıcının bankasında 5 TL geçici provizyon kalıp kalmadığı kontrol edilmeli.

## 2. Tam ekran ödeme çözümü adayı (uygulanmadı)

- iyzico ödeme sayfasını çerçeve yerine tam ekran açmak: `hostedPaymentUrl` (iframe parametresi olmadan)
  `payment-page.ts` içinde zaten "iframe engellenirse yedek" olarak üretiliyor, ama arayüzde kullanılmıyor.
- Callback (`/api/payments/callback/[provider]`) tarayıcıyı 302 ile `/odeme/basarili|basarisiz`
  sayfasına yönlendirir. Tam ekranda bu sayfalar çerçeveye takılmaz.
- Önce kod değişikliği onayı, sonra canlı doğrulama gerekir.

## 3. iyzico Sandbox — 16 senaryo

- **BLOCKED.** Hiçbir ortamda Sandbox anahtarı yok; Vercel'de yalnızca Production anahtarları var.
- Production dışında yalnızca `sandbox-` önekli anahtarlara izin verilir (`lib/runtime/deployment-env.ts`).
- Gerekenler: Sandbox anahtarları (Sensitive), staging branch env'i, 16 senaryonun koşulması.

## 4. Paraşüt test şirketi

- **BLOCKED.** Paraşüt DevHub test (staging) ortamı yalnızca "Plus" pakette var ("Yakında").
  Ücretsiz Temel pakette yok.
- Production entegrasyonu çalışıyor: 16 e-belgeli fatura, sonuncusu 30.09.2026.
- Seçenekler (iş kararı):
  - Plus veya iş ortağı başvurusu,
  - onaylı tek bir gerçek test faturası,
  - deneme şirketi.

## 5. G02 — ödeme tahsilat ve iade defteri

- Branch'ler:
  - `claude/gorev-02-finansal-butunluk` (`1b17bde`),
  - main ile birleştirilmiş hali `release/g02-main-sync` (`c124e8a`, 10.12.2026).
- Migration `20261208000000_payment_captures_and_refunds`:
  - SHA-256 `af9f58518d6e14a895366755e4be57c199e122651982f7ee2ad324718aa90a2c`.
  - Yalnızca ekleme yapar.
  - Tek transaction içinde çalışır; `lock_timeout 5s`, `statement_timeout 60s`.
- 10.12.2026 doğrulamaları (`release/g02-main-sync`):
  - `tsc`, birim testleri (585 geçti) ve entegrasyon testleri (91/91, 3 tekrar) yeşil.
    Yerel PostgreSQL 16, oturum saat dilimi UTC. Yerel saat dilimi Europe/Istanbul iken
    "worker yarıda kesildi" testi kalıyordu. Production (Neon) saat dilimi GMT olduğundan
    bu bir kod hatası değil, test ortamı farkı.
  - **PostgreSQL 18.7 prova:**
    - Production'dan anlık dal (`g02-prova-20261210`, `br-rough-boat-asp04azm`) üzerinde
      `prisma migrate deploy` ile uygulandı.
    - Uygulama 3,8 sn sürdü ve checksum eşleşti.
    - `biletfeed_app` rolü yeni tablolarda ve enum'larda yetkili.
    - Migration sonrası şema farkı, aşağıdaki önceden var olan farkla birebir aynı;
      G02 yeni fark eklemedi.
  - Prova dalı production kişisel verilerinin kopyasını içerir; işi bittiğinde silinmesi gerekir
    (silme ayrı onayla).
- **Production'a uygulanmadı.** Ayrı işletme onayı gerekli.

## 6. G03 — sağlayıcı mutabakatı

- Branch `claude/dazzling-gates-ob9pb1` (`e9322d1`). G02'den sonra gelir.
- Migration `20261209000000_provider_reconciliation`, SHA-256
  `e166ea0cdd3724da68a91584418aa550d32eb5ce7a3d6a41c9bc47ed7822c59f`.
- PG16 üzerinde doğrulandı (09.12.2026 raporu). PG18 provası ve main ile yeniden birleştirme yapılmadı.
- **Production'a uygulanmadı.**

## 7. Diğer açık finansal konular

| Konu | Durum |
|---|---|
| Etkinlik iptalinde toplu iade ve bildirim | Uygulanmamış. İptal yalnızca durum değiştiriyor; pilotta manuel süreç |
| Sipariş ve bilet e-postasının gerçek teslimat testi | Test edilmedi. Staging'den admin test e-postası teslim edildi |
| Geçmiş hakedişlerin banka mutabakatı | Yapılmadı |
| Mali müşavir kararları | Bekliyor |
| Sağlayıcı anahtar rotasyonları | Yapılmadı. Production Resend anahtarının bir kopyası staging branch env'inde; rotasyonda o da yenilenmeli |
| Kart iadesi bayrağı | `IYZICO_V1_REFUND_ENABLED` varsayılan kapalı |

## 8. Test kanıtlarının durumu (çelişkiler birleştirilmez)

| Kanıt | Kaynak | Durum |
|---|---|---|
| G02/G03 PG16 | 09.12.2026 raporu (`docs/reports/launch-execution-01-2026-12-09.md`) | Geçti |
| G02/G03 PG18 | 09.12.2026 raporu | BLOCKED (yerel sunucu başlatılamadı) |
| G02 PG18.7 (production kopyası) | Bu belge | Geçti, 10.12.2026 |
| G03 PG18 | — | Yapılmadı |
| Auth migration PG18.7 production | Auth runbook | Uygulandı, 10.12.2026 |
| PITR | — | 7 gün saklama doğrulandı; geri yükleme (restore) provası **yapılmadı** |

## 9. Production'da önceden var olan şema farkı (49 satır)

- `prisma migrate diff` ile production veritabanı ve `schema.prisma` arasında 49 satırlık fark var:
  - eski `feed_*` yabancı anahtarları ve indeksleri,
  - `organizer_rule_templates.customRules` / `custom_rules`,
  - bazı `id` / `updated_at` varsayılanları.
- Fark auth ve G02 migration'larından önce de vardı; bu migration'lar onu değiştirmedi.
- **Onaysız şema onarımı veya migration uygulanmaz.**
- `_prisma_migrations` içinde `20260701180000_event_feed_ecosystem` için Temmuz'dan kalma
  bir "rolled back" satırı var. Aynı migration'ın başarılı satırı da mevcut; `migrate deploy` etkilenmiyor.
