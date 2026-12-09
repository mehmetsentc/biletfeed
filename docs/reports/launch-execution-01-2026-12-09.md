# LAUNCH EXECUTION 01 — Ticari açılış durumu (2026-12-09)

Hedef: ilk kontrollü ticari açılış 15.12.2026; profesyonel kullanım son tarihi 23.12.2026.
Bu rapor yalnızca bu oturumda **gerçekten yapılan** işlemleri ve gerçek test sonuçlarını içerir. Mock/yerel sonuçlar sağlayıcı doğrulaması olarak sunulmaz.

## 1. Ticari açılış durumu

| # | Zorunlu kabul kriteri | Sonuç | Kanıt / not |
|---|---|---|---|
| 1 | Production kararlı, migration geçmişi temiz | **PASS** | `14f0585` / `dpl_C2xrJWfaXceFsNru342fewTp36VH` READY; build logu: "38 migrations found … No pending migrations" |
| 2 | Auth: çıkışta kullanıcı verisi kalmaması, session API no-store, kullanıcılar arası cache izolasyonu | **PASS (aday)** | `fix/launch-01-security` + emulator: 32 PASS, 5 NA (lazy SDK senaryoları bu dalda yok). Production'a alınmadı |
| 3 | Gerçek sağlayıcı auth (Google/Apple, e-posta, imzalı token, alt alan çerezleri, iOS) S1–S8 | **BLOCKED** | Tarayıcı/bilgisayar bağlı değil, Firebase staging yok |
| 4 | Ödeme bütünlüğü (GÖREV 02: biletsiz tahsilat, ikinci tahsilat, iade tavanı) production'da | **BLOCKED** | Kod hazır ve main ile uyumlu (`f5a6521`); production migration onayı + staging doğrulaması gerekli |
| 5 | Sağlayıcı mutabakatı (GÖREV 03) | **BLOCKED** | Kod hazır (`e9322d1`), GÖREV 02'den sonra |
| 6 | iyzico Sandbox 16 senaryo | **BLOCKED** | Sandbox anahtarlarıyla izole Preview/staging yok |
| 7 | Neon schema-only staging | **BLOCKED** | Neon bağlayıcısı yetkilendirilmemiş |
| 8 | Finansal migration'ların PostgreSQL 18 üzerinde doğrulanması | **BLOCKED** | PG 18.7 ikilisi indirildi; yerel sunucu başlatma izin denetiminde reddedildi. PG16'da PASS |
| 9 | Restore testi / snapshot planı | **NOT TESTED** | Neon erişimi gerekli; PITR 7 gün (kullanıcı doğruladı) |
| 10 | Sipariş → bilet → muhasebe kayıtları (yerel, PSP'siz) | **PASS** | `commercial-acceptance.integration.test.ts` 7/7 (3 tekrar) |
| 11 | QR: eşzamanlı iki okutmada tek giriş | **PASS (yerel)** | Aynı test; sonraki okutmalar USED, giriş geçmişi yazılıyor |
| 12 | QR: yetkisiz personel, yanlış etkinlik, iptal/iade reddi | **PASS (yerel)** | Aynı test |
| 13 | QR: ağ kesintisinde doğrulanamayan bilet geçerli sayılmamalı | **NOT TESTED** | Koddan: `offline-scan-queue` modülü var ama okutma akışında `enqueueScan` hiç çağrılmıyor; ağ yokken doğrulama isteği başarısız olur, bilet otomatik geçerli sayılmaz. Gerçek cihazda (uçak modu) doğrulanmalı |
| 14 | e-Fatura/e-Arşiv test ortamında fatura | **NOT TESTED** | Sağlayıcı test hesabı ve izole ortam gerekli |
| 15 | E-posta: sipariş onayı, bilet teslimi, şifre sıfırlama | **NOT TESTED** | Preview e-posta göndermez (bilinçli); şifre sıfırlama Firebase üzerinden |
| 16 | Yasal sayfalar ve kart logoları | **PASS (kısmi)** | Hakkımızda, gizlilik, mesafeli satış, iade-iptal, kullanıcı ve organizatör sözleşmeleri 200; unvan, VKN ve adres var; Visa/Mastercard/Troy/iyzico logoları var. **MERSİS numarası yok** |
| 17 | Müşteri iletişim kanalı | **FIX (aday)** | `/iletisim` formu çalışmıyor ve kişisel veriyi URL'ye yazıyordu; `fix/launch-01-security` ile düzeltildi |
| 18 | Etkinlik iptali sonrası toplu iade ve bildirim | **NOT_IMPLEMENTED** | İptal yalnızca durum değiştiriyor; pilot için manuel süreç gerekli |
| 19 | Uçtan uca staging kabulü (FAZ 12) | **BLOCKED** | Kriter 3, 6 ve 7'ye bağlı |
| 20 | Rollback planı | **PASS** | Hedef `dpl_5oTJeabn1X9wMxXvMVs4bCoRVVbd` (`9866989`). Uyarı: bu deployment EventJoy yetki düzeltmesinden ÖNCE; EventJoy kapalıyken güvenli |

**Özet (20 kriter):** 6 PASS (11 ve 12 yalnızca yerel) · 2 aday/düzeltme hazır (2, 17) · 7 BLOCKED · 4 NOT TESTED · 1 NOT_IMPLEMENTED.

## 2. Bu oturumda yapılanlar
- **GÖREV 02 güncel main ile birleştirildi** (`claude/gorev-02-finansal-butunluk` → `f5a6521`). Production iade hotfix'iyle olan çakışma çözüldü. Korunanlar:
  - kart iadesi varsayılan olarak **kapalı** (`IYZICO_V1_REFUND_ENABLED`),
  - iyzico raporlamasıyla iade geçmişi kontrolü (panelden yapılan iadeler dahil),
  - geçmiş doğrulanamazsa banka iadesine otomatik düşülmemesi (yeni entegrasyon testi).
- **GÖREV 03 güncel GÖREV 02 ile birleştirildi** (`claude/dazzling-gates-ob9pb1` → `e9322d1`).
  - Migration checksum'ları değişmedi: `20261208000000_payment_captures_and_refunds` sha256 `af9f5851…aa90a2c`, `20261209000000_provider_reconciliation` `e166ea0c…22c59f`.
  - PG16'da main şemasından (38 migration uygulanmış) başlanınca 2 migration uygulanıyor, drift yok.
  - Testler: birim 500, entegrasyon 101, build başarılı.
  - Not: migration geçmişi boş veritabanından başlatılamaz (ilk migration `organizers` tablosunu bekliyor); production bundan etkilenmez.
- **Alternatif B güvenlik dalı** `fix/launch-01-security`, main tabanlı:
  - çıkışta uid'e bağlı cihaz verisinin silinmesi,
  - `/api/auth/me` ve `/api/auth/panel-me` için `no-store`,
  - iletişim formu düzeltmesi,
  - ticari kabul testi,
  - altyapı envanteri.
  - Lazy SDK, i18n ve font optimizasyonları dahil değil.
- **C grubu ve SSRF log adayı** `feat/launch-01-editorial-ops`, main tabanlı ve migration'sız. Birim testleri geçti, entegrasyon 45/45. Uygulama yok; C grubu hâlâ ayrı onay bekliyor.
- Production salt okunur kontrol: yasal sayfalar ve alt alanlar 200/307; `/kvkk` ve `/on-bilgilendirme` diye ayrı bir route yok. KVKK `/gizlilik` ve `/acik-riza-beyani`, ön bilgilendirme `/mesafeli-satis` altında.

## 3. Ticari modüller (gerçek kabul testi sonucu)

| Modül | Durum | Not |
|---|---|---|
| Authentication | WORKING (prod) + FIX hazır | Gerçek sağlayıcı testi yok (S1–S8) |
| Organizatör | WORKING (kod) / test edilmedi | Organizatör kaydı otomatik `approved`; satış kapısı etkinlik onayı |
| Etkinlik | WORKING (kod) | İptal: toplu iade yok; erteleme akışı **yok** |
| Biletleme | **PASS (yerel)** | Stok, tekrar callback, iptalde stok iadesi |
| Ödeme | BLOCKED | Production'da bilinen açıklar GÖREV 02 ile kapanıyor; sandbox yok |
| Muhasebe | **PASS (yerel)** | Fatura, hakediş, mutabakat kaydı, gelir erteleme; çift kayıt yok. PSP komisyonu tahmini oranla |
| Mali yönetim | FIX_REQUIRED (bilgi) | Mali müşavir onay listesi (§7) |
| Faturalandırma | NOT TESTED | e-Arşiv/e-Fatura test ortamı yok |
| QR | **PASS (yerel)** | Eşzamanlı çift giriş yok; çevrimdışı kuyruk kullanılmıyor, ağ yokken giriş verilmez (koddan), cihazda doğrulanmalı |
| İade | WORKING (manuel) / BLOCKED (kart) | Kart iadesi kapalı; banka (IBAN) ve iyzico paneli üzerinden manuel |
| Mutabakat | BLOCKED | Production'daki `payment_reconciliations` sağlayıcıyla karşılaştırma yapmaz; GÖREV 03 gerekli |

## 4. Bekleyen onaylar

| İşlem | Risk | Maliyet | Gerekçe | Geri dönüş | Gereken kullanıcı işlemi |
|---|---|---|---|---|---|
| `fix/launch-01-security` → main (production) | Düşük (migration yok, 3 küçük değişiklik) | 0 | Çıkış ve cache güvenliği, iletişim formu (KVKK) | Vercel'de önceki deployment'a (`14f0585`) dönüş | Preview'ı kontrol edip "merge onayı" |
| `feat/launch-01-editorial-ops` → main | Düşük (yalnızca kod; C uygulanmaz) | 0 | C grubu dry-run, SSRF gözlemlenebilirliği | Önceki deployment | Merge onayı; C'nin uygulanması ayrıca hash ile |
| Neon bağlayıcısı (OAuth) | Yok (önce salt okunur) | 0 | Staging, şema ve restore doğrulaması | Bağlantıyı kaldırma | claude.ai → Ayarlar → Bağlayıcılar → Neon |
| Neon schema-only staging branch | Düşük | Launch planında ek branch/compute ücreti olabilir (scale-to-zero, 0.25 CU) | GÖREV 02/03 migration ve sandbox testleri | Branch silinir | Maliyet onayı (bağlayıcıdan sonra fiyat netleşir) |
| Yerel PG18 test sunucusu | Yok (yalnızca konteyner) | 0 | PostgreSQL 18 uyumu | Süreç durdurulur | İzin denetiminin yerel `postgres` kullanıcısıyla `initdb`/`pg_ctl` çalıştırmaya izin vermesi |
| iyzico Sandbox anahtarları (yalnızca Preview/staging) | Düşük | 0 | 16 sandbox senaryosu | Değişken silinir | Sandbox anahtarlarını Vercel'de yalnızca **izole staging** ortamına kendiniz girin (sohbete yazmayın) |
| Tarayıcı erişimi (Claude masaüstü / Chrome eklentisi) | Yok | 0 | Gerçek Google/Apple girişi, admin paneli dry-run | Bağlantı kapatılır | Bu oturumu bilgisayarınıza bağlayın veya masaüstünde açın |
| MERSİS numarası | — | 0 | Yasal sayfalar ve banka şartı | — | Numarayı `COMPANY_MERSIS_NO` olarak Production env'e ekleyin (veya bana söyleyin, ben ekleyeyim) |
| GÖREV 02 production migration | Orta (finansal şema, additive) | 0 | Canlı satışın ön koşulu | PITR (7 gün) + kod geri dönüşü; finansal geçmiş silinmez | Staging + sandbox sonrası ayrı açık onay |

## 5. Sıradaki en önemli beş işlem
1. Neon bağlayıcısı → schema-only staging, ardından GÖREV 02 ve 03 migration provası (PG18 dahil).
2. Staging Preview: izole DB + iyzico Sandbox → 16 senaryo ve FAZ 12 uçtan uca akış.
3. `fix/launch-01-security` production release (onayla).
4. Gerçek sağlayıcı auth S1/S2/S5/S7/S8 (tarayıcı bağlantısıyla).
5. Mali müşavir ve hukuk listesinin (§7–8) karara bağlanması. Pilot etkinlik için manuel iptal ve iade prosedürü.

## 6. Teknik bilgiler
- **Main / production:** `14f0585` / `dpl_C2xrJWfaXceFsNru342fewTp36VH`. Rollback hedefi: `dpl_5oTJeabn1X9wMxXvMVs4bCoRVVbd`.
- **Dallar:**
  - `fix/launch-01-security`
  - `feat/launch-01-editorial-ops`
  - `claude/gorev-02-finansal-butunluk` (`f5a6521`)
  - `claude/dazzling-gates-ob9pb1` (`e9322d1`, GÖREV 03)
  - `feat/gorev-08-1-runtime-performance` (`7727392`, 08.2 adayı, değişmedi)
- **Preview'lar:** GÖREV 02 `dpl_GQHypPYhiMhxWbyDiuKJx9z5oAYs` READY, GÖREV 03 `dpl_BE5n8LHdvxzmNVhF25LhzsLaaABh` READY. Launch dallarının durumu için STATUS'a bakın.
- **Testler:**
  - GÖREV 02: birim 489, entegrasyon 73.
  - GÖREV 03: birim 500, entegrasyon 101, build OK.
  - Güvenlik dalı: birim 496, entegrasyon 48 + kabul testi 7×3, auth E2E 32 PASS / 5 NA.
  - Editoryal dal: birim 503, entegrasyon 45.
  - tsc temiz.
- **Migration:** production'a migration uygulanmadı. Bekleyen: GÖREV 02 (1) ve GÖREV 03 (1).

## 7. Mali müşavir onay listesi (kod değiştirilmedi)
1. **Satış faturası tutarı:** müşteriye Biletfeed adına sipariş toplamı (bilet bedeli + hizmet bedeli) üzerinden tek fatura kesiliyor, KDV tüm tutardan ayrıştırılıyor (`ACCOUNTING_VAT_RATE`, varsayılan %20). Aracılık (yalnızca hizmet bedeli faturalanır) mı, satıcı modeli mi?
2. Bilet bedeli ve hizmet bedeli için uygulanacak KDV oranları.
3. **Organizatör hakedişi:** brüt = sipariş toplamı, komisyon = hizmet bedeli, net = brüt − komisyon. PSP komisyonunu kimin taşıdığı tanımlı değil.
4. **PSP komisyonu:** gerçek iyzico kesintisi değil, sabit tahmin (%2,89) kaydediliyor. Gerçek kesinti GÖREV 03 mutabakatıyla gelecek.
5. Nihai tüketici e-Arşiv (11111111111) ve kurumsal müşteri (VKN 10 hane) kuralları.
6. İade ve iptalde iade faturası/gider pusulası ve hakediş iptali akışı.
7. Gelir tanıma etkinlik bitiş tarihinde (ertelenmiş gelir). Uygun mu?
8. Fatura, hakediş ve mutabakat tablolarında `orderId` için DB düzeyinde tekillik yok (yalnızca kilit + varlık kontrolü). Ek kısıt ister misiniz? (Ayrı, additive bir migration gerekir.)

## 8. Hukuk ve kurumsal onay listesi
1. MERSİS numarası yasal sayfalarda yok; değer `COMPANY_MERSIS_NO` env'inden geliyor ve boş.
2. Mesafeli satış ve ön bilgilendirme: etkinlik biletlerinde cayma hakkı istisnası (belirli tarihte ifa edilen eğlence hizmeti) ifadesi hukukçu tarafından teyit edilmeli.
3. Etkinlik **erteleme** politikası metinde var, üründe akış yok. Pilot için manuel prosedür ve metin uyumu.
4. Organizatör sözleşmesi: fatura sorumluluğu ve hakediş ödeme süresi.
5. KVKK aydınlatma (`/gizlilik`) ve açık rıza (`/acik-riza-beyani`) metinlerinin güncel veri işleme envanteriyle uyumu (Firebase, Vercel/fra1, Neon/Frankfurt, Resend, iyzico).
