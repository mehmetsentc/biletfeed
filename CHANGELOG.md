# Değişiklik Günlüğü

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
