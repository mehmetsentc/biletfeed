# GÖREV 07.3 — Firebase Storage kapak görselleri: yalnızca plan

Tarih: 2026-12-08 · Durum: **PLAN. Hiçbir dosya, kural, ACL veya token değiştirilmedi.** Uygulama için ayrı onay gerekir.

## 1. Kapsam ve dosya listesi

Dosya listesi `docs/reports/feed-storage-dosya-listesi-2026-12-08.csv` içindedir:
- Satır sayısı 720: A 706, B 14.
- Sütunlar: post_id, grup, nesne yolu.
- İndirme token'ları listeye bilerek **yazılmadı**.

Bulgular:
- 720 kapağın hepsi `firebasestorage.googleapis.com` üzerinde ve hepsinin yolu `admin/feed/<uuid>.webp` biçiminde.
- 720'si de token'lı indirme URL'siyle kayıtlı.

**Başka kayıtlarda yeniden kullanım:**
- Herkese açık 2344 feed kaydı tarandı. Bu 720 kapağı paylaşan başka bir feed kaydı **yok** (0).
- **Sınır:** etkinlik, banner ve taslak gibi herkese açık olmayan kayıtlar bu ortamdan taranamadı (production DB erişimi yok).
- Uygulamadan önce admin tarafında `coverImage` alanında yol araması yapılmalı. Bu salt okunur bir sorgudur ve feed, etkinlik ve banner tablolarını kapsamalıdır.

## 2. Oturumsuz istemciden erişim (3 örnek dosya, salt okunur)

| İstek | Sonuç |
|---|---|
| Token'lı indirme URL'si | 206 (erişilebilir) |
| Aynı nesne, token'sız `alt=media` | 403 |
| Nesne meta verisi, token'sız | 403 |
| `admin/feed/` listeleme, token'sız | 403 |
| `storage.googleapis.com/<bucket>/<yol>` (GCS herkese açık ACL) | 403 |

Sonuçlar:
- Storage kuralları ve ACL **zaten kapalı**.
- Dosyaya tek erişim yolu, URL'ye gömülü indirme token'ıdır.
- Haber yayından kaldırılsa bile URL'yi bilen biri görseli açmaya devam edebilir.

Ek yol:
- Sitede görseller `/_next/image?url=<token'lı URL>` (Vercel Image Optimization) üzerinden sunuluyor.
- `next.config` `remotePatterns` firebasestorage alan adına izin verdiği için, token geçerli kaldıkça optimizer görselin yeni bir kopyasını üretebilir.
- Önbellekteki eski optimize kopyalar da kalır.

## 3. Yöntem karşılaştırması

| Yöntem | Etki | Geri alma | Risk / not |
|---|---|---|---|
| **Token iptali** (Admin SDK ile `firebaseStorageDownloadTokens` meta verisini yenilemek) | Eski URL'ler 403 olur; optimizer yeni kopya üretemez | Yeni token oluşur. Yeniden yayında kayıttaki `coverImage` güncellenmeli: aynı slug, farklı görsel URL'si | En hedefli yöntem. Dosya silinmez. Kayıt güncellenmezse yeniden yayında kapak kırılır |
| Storage kuralları | Etkisiz: token'lı URL kurallara takılmaz | — | Önerilmez. Kontrolsüz kural değişikliği yasak |
| Herkese açık ACL | Zaten kapalı (403) | — | İşlem gerekmez |
| **Karantina** (`quarantine/feed/…` altına kopyala, ardından orijinalin token'ını iptal et) | Orijinal yoldan erişim kapanır, kopya saklanır | Kopyayı geri taşı ve yeni token üret | Silme yok. İki adımlı; yarıda kalırsa yeniden çalıştırılabilir (idempotent) olmalı |
| Kategori kapağı | İncelemedeki habere marka veya kategori kapağı atanır | Eski `coverImage` `aiMetadata.recovery` içinde saklanırsa geri yazılır | DB yazımı içerir, ayrı onay gerekir. Görsel hakkı sorununu kalıcı çözer |
| Yeni görsel | Editör lisanslı veya kendi görselini yükler | Eski kapak meta veride kalır | Haber başına editoryal iş |
| CDN / optimizer temizliği | Önbellekteki `/_next/image` kopyaları temizlenir | Gerekmez | Token iptalinden **sonra** yapılmalı; aksi halde optimizer kopyayı yeniden üretir |

## 4. Önerilen sıra (onay sonrası, grup bazında)

1. A/B toplu işlemi uygulanmış ve haberler `review` durumunda olmalı. Bu adım ayrı onaya bağlıdır.
2. Salt okunur kontrol: yeniden kullanım taramasını admin DB'de tamamla. Paylaşılan dosya varsa listeden çıkar.
3. Dry-run, dosya listesinin hash'ini üretir.
4. Uygulama yalnızca aynı hash ile yapılır: önce karantina kopyası, sonra token iptali.
5. Her dosya için şunlar audit kaydına yazılır: eski yol, karantina yolu, zaman ve uygulayan admin.
6. `/_next/image` için `invalidate_by_src_images` ile kaynak URL bazında temizlik yapılır.
7. Doğrulama: örnek dosyalarda eski URL 403 dönmeli, karantina kopyası korunuyor olmalı.

**Geri alma:**
- Karantina kopyası orijinal yola geri taşınır ve yeni token üretilir.
- Kayıttaki `coverImage` yeni URL ile güncellenir.
- Silme olmadığı için veri kaybı yoktur.

**Yasaklar:** toplu silme yok, kural değişikliği yok, bu plan onaylanmadan hiçbir Storage yazımı yok.
