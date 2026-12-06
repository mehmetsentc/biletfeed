# Değişiklik Günlüğü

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
- Admin → Feed: "Son 30 günü oluştur ve yayınla" — son 30 günün bekleyen kuyruğu AI ile taslağa çevrilir, kapaklı taslaklar yayınlanır (kapaksızlar beklemede kalır).

### Altyapı
- Migration yalnızca production build'inde (Preview prod şemasını değiştirmez); advisory lock korunarak yeniden deneme.

### Dokümantasyon
- `CLAUDE.md`, `STATUS.md`, `ROADMAP.md`, `CHANGELOG.md`, `docs/kb/` eklendi; README yeniden yazıldı.
