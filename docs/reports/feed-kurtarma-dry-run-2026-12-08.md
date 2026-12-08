# GÖREV 07.2 — 720 haber editoryal kurtarma: doğrulama ve dry-run raporu

Tarih: 2026-12-08 · Kaynak rapor: `docs/reports/feed-icerik-incelemesi-2026-12-08.csv` (reportId `feed-icerik-incelemesi-2026-12-08`)
Durum: **UYGULANMADI.** Production verisine yazım yapılmadı. Toplu işlem için ayrıca kullanıcı onayı gerekir.

## 1. Kapsam doğrulaması (salt okunur)

| Kontrol | Sonuç |
|---|---|
| Rapordaki benzersiz ID | **720** (tekrar yok; manifest yüklenirken yeniden doğrulanıyor) |
| Hepsi şu an herkese açık mı | **720/720** (public feed API, 2344 kaydın tam taraması) |
| publishedAt rapordakiyle aynı | **720/720** |
| Grup A — 2026-12-06 toplu admin yayını | **706** (17:55:23.951Z – 19:01:31Z) |
| Grup B — 2026-12-07/08 cron yayını | **14** |
| Yazar | 720'si de "BiletFeed Editör" (otomatik hat) |
| Etkinliğe bağlı haber | 0 |
| Kapak | 720'si de Firebase Storage `admin/feed/…` (token'lı indirme URL'si) |

Sınıflar (A / B):
- FACTUAL_RISK: 387 / 12
- RIGHTS_UNVERIFIED: 115 / 1
- ARCHIVE_RECOMMENDED: 101 / 0
- NEEDS_REVIEW: 100 / 1
- OUTDATED: 3 / 0

Toplam: 399 / 116 / 101 / 101 / 3.

Sabit manifest: `lib/feed/recovery/manifest-2026-12-08.json`. Toplu işlem yalnızca bu dosyadaki ID'lere uygulanır. Sorgu filtresiyle hedef seçilmez.

## 2. Kapsam dışı bulgular (İŞLEME DAHİL DEĞİL — ayrı karar gerekli)

- **Grup C — 548 haber**, 2026-12-06 17:54:54–17:55:23Z. Aynı toplu yayın işleminin ilk kısmıdır. 07.1 raporu en son 720 kaydı incelediği için bunlar raporda yoktur. Hepsi "BiletFeed Editör" ve Firebase kapaklı.
  - Liste: `docs/reports/feed-kapsam-disi-548-2026-12-06.csv`
  - Öneri: aynı kontrol listesiyle salt okunur inceleme, ardından ayrı manifest ve ayrı onay.
- **Grup D — 1076 haber**, Temmuz–Eylül 2026:
  - 1024'ü Firebase kapaklı.
  - 12'sinin kapağı üçüncü taraf CDN'den hotlink: gannett-cdn 6, nme.com 6. Görsel hakkı ayrıca değerlendirilmeli.
  - Bu görevde dokunulmadı.

## 3. Dry-run karar kuralları (`classifyRecoveryRow`)

Sıra önemlidir. İlk eşleşen kural uygulanır.

1. ID bulunamadı → `not_found` (atlanır).
2. Bu rapor için daha önce işlenmiş:
   - editör kararı verilmişse → `editor_decided`
   - hâlâ incelemedeyse → `already_done` (idempotans)
3. Silinmiş veya `published` dışı durumda → `skip_status`.
4. publishedAt veya başlık rapordakinden farklı → `separate_review`.
5. Rapor zamanından sonra editör izi varsa → `separate_review`. Editör izleri:
   - approvedBy
   - lastUpdateAt / lastEditedAt / approvalRevokedAt / rejectedAt
   - admin kapak
6. Aksi halde → `unpublish`.

Kesin dry-run production'da admin panelinden çalıştırılır: **Feed → İnceleme merkezi → "Dry-run"**. Bu adım salt okunurdur. Yerel izole veritabanında doğrulandı:
- 3 unpublish, 2 separate_review, 715 not_found
- veritabanına hiçbir yazım yapılmadı

Bilinen sınır: rapordan sonra ama 07.2 dağıtımından önce yalnızca gövdesi düzenlenmiş bir haber tespit edilemez. Bu durumda başlık değişmemiştir ve onay izi yoktur; çünkü `lastEditedAt` damgası 07.2 ile eklendi. Etki sınırlıdır: işlem yıkıcı değildir ve tek tıkla geri alınır (yeniden yayın).

## 4. Uygulanacak işlem (onay sonrası)

- `published` → `review`, `editorialStage=review`, `isFeatured=false`
- Değişmeyenler:
  - ID, slug, canonical
  - başlık, özet, içerik, kapak
  - kaynak URL, publishedAt, AI metadata
  - görüntülenme ve etkileşim, sanatçı ve etkinlik ilişkileri
- Önceki durum `aiMetadata.recovery` içine yazılır: prevStatus, prevPublishedAt, contentHash, batchId, by, at.
- Ayrıca `editorialReview` (grup, sınıf, gerekçe, bayraklar) ve `editorialHistory` kayıtları tutulur.
- Hard-delete yoktur, `deletedAt` yazılmaz, yeni enum yoktur.
- Uygulama koşulları:
  - aynı `planHash` ve `YAYINDAN KALDIR VE INCELEMEYE AL` ifadesi
  - partiler halinde: varsayılan 50, en çok 100
  - satır başına tek `updateMany`
  - iyimser kilit: başlık, özet, içerik, kapak ve aiMetadata eşit olmalı; değişen satır `conflict` sayılır ve atlanır
  - 200 sn zaman bütçesi; kalan varsa yeniden çağrılır, kaldığı yerden devam eder
- Preview ortamında yazım engellidir (`DatabaseWriteBlockedError`).
- Her parti sonrası revalidate edilen yollar: `/feed`, `/`, `/sitemap.xml` ve her `/feed/{slug}`.
- Yayından kaldırılan URL'ler 404 (notFound) döner. Anasayfaya yönlendirme yoktur. Editör admin üzerinden erişmeye devam eder.
- Görünmez olduğu yüzeyler (entegrasyon testiyle doğrulandı):
  - liste, trend, kategori sayıları
  - detay, ilgili haberler, arama
  - sanatçı ve etkinlik haberleri
  - sitemap

## 5. Yeniden değerlendirme ve yeniden yayın

Kontrol zinciri sırasıyla:
1. kaynak
2. olgu
3. görsel hakkı
4. özgünlük
5. güncellik
6. editör onayı

Beş kutu ve en az 15 karakterlik not zorunludur. Yeniden yayın aynı slug ve orijinal publishedAt ile yapılır. Arşiv ayrı aksiyondur ve not zorunludur. Bu kontrol tamamlanmadan publish, schedule ve admin güncelleme yolları yeniden yayını reddeder.

AI karar vermez. Kaynağına erişilemeyen haber BLOCKED/NEEDS_REVIEW olarak kalır. 399 FACTUAL_RISK "yanlış", 116 RIGHTS_UNVERIFIED "ihlal" ilan edilmez; bunlar inceleme sınıflarıdır.

## 6. Görseller ve Storage erişimi

- 720 kapağın tamamı Firebase Storage `admin/feed/` altında, `firebaseStorageDownloadTokens` ile sunuluyor.
- `firebase/storage.rules` her şeyi kapatır. Ancak **token'lı URL'ler kurallardan bağımsız olarak herkese açıktır.** Haber yayından kalksa bile kapak dosyası, URL'yi bilen herkes tarafından erişilebilir kalır. Next görsel önbelleği (`/_next/image`) de bir süre kopya tutabilir.
- Bu kapaklar büyük olasılıkla kaynak sitelerin og:image görsellerinin kopyasıdır. Kaynak türüne göre ayrım (BiletFeed üretimi / organizatör / üçüncü taraf) şöyledir:
  - Grup A ve B'de organizatör görseli yok (etkinlik bağı 0).
  - BiletFeed üretimi işaretli kapak yok (admin kapak izi yok).
  - Varsayılan olarak üçüncü taraf kabul edilir.
  - 358 haberde `GORSEL_HAKKI_DOGRULANMADI` bayrağı var.
- Seçenekler (her biri **ayrı rapor ve onay** gerektirir; bu görevde uygulanmadı):
  - (a) Token iptali: metadata'daki token döndürülür, URL ölür. Dosya korunur. Geri alınabilir.
  - (b) Karantina yoluna taşıma.
  - (c) Lisanslı veya BiletFeed üretimi kapakla değiştirme.
- Toplu Firebase silme **yapılmayacaktır**.

## 7. Onay bekleyen adımlar

1. 07.2 kod release'i: görünürlük düzeltmesi, kurtarma servisi ve inceleme merkezi. **Görünürlük düzeltmesi uygulamadan önce veya birlikte canlıya çıkmalıdır.**
2. Production'da admin dry-run (salt okunur) → sayıların bu raporla karşılaştırılması.
3. Toplu uygulama **grup bazında** (önce A, ayrı onayla B): her grubun planHash'i ayrıdır; A için alınan plan B'yi veya tümünü uygulayamaz. Partiler halinde.
4. Grup C (548) için ayrı inceleme ve karar.
5. Storage token/kapak işlemi için ayrı karar.
