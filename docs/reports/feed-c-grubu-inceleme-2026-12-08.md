# GÖREV 07.3 — Grup C (548 haber) salt okunur inceleme

Tarih: 2026-12-08 · Durum: **SALT OKUNUR. Hiçbir habere dokunulmadı.** C için toplu işlem ayrı manifest, ayrı dry-run ve ayrı onay gerektirir.

> **Bu bir olgu doğrulaması (fact-check) değildir.** Sınıflar metin ve meta verideki otomatik sinyallerden çıkarıldı:
> - tırnaklı alıntı, söylenti dili, fiyat ve satış ifadesi, rakam yoğunluğu
> - kaynak alan adı, tarih/yıl, başlık ve kaynak URL tekrarı, kapak piksel analizi
>
> Kaynak sitelerin içeriğine bu ortamdan erişilemediği için hiçbir haber kaynağına karşı doğrulanmadı. "Doğrulanmış" sayısı bu yüzden **0**'dır.

## Kapsam

| Kontrol | Sonuç |
|---|---|
| Benzersiz ID | 548. Liste: `docs/reports/feed-kapsam-disi-548-2026-12-06.csv` |
| Şu an herkese açık | 548/548 (production `/api/feed` tam tarama, 2344 kayıt) |
| 720 (A/B manifesti) ile kesişim | **0** |
| Yayın zamanı | 2026-12-06 17:54:54–17:55:23Z. A grubuyla aynı toplu admin işleminin ilk kısmı |
| Yöntem | 07.1 sınıflandırıcısının aynı kuralları. Tekrar kontrolü ek olarak 720 kayıtla çapraz yapıldı |

Ayrıntılı tablo `docs/reports/feed-c-grubu-inceleme-2026-12-08.csv` dosyasında: haber başına işaretler, gerekçe ve önerilen aksiyon.

## İstenen kategoriler

Bir haber birden fazla kategoriye girebilir.

| Kategori | Sayı | Not |
|---|---|---|
| Olgu riski sinyali | 316 | 186 alıntı, 47 söylenti dili, 43 satış durumu, 8 fiyat, 135 rakam yoğun |
| Görsel hakkı doğrulanmadı | 274 | Kaynak sitenin görselinin aynası. 271 haber kendi marka kapağımızı kullanıyor (sorun yok) |
| Tekrar | 31 | 15'i C içinde, 16'sı A/B'deki bir haberle aynı hikâye veya aynı kaynak URL |
| Güncellik (eski tarih) | 15 | Başlık, özet veya kaynak URL'de 2025 ve öncesi yıl |
| Editoryal onay kanıtı yok | 548 | Hepsi admin toplu işlemiyle (`auto-publish-recent`) yayınlandı |
| Arşiv önerisi | 71 | Alt nedenler: 31 tekrar, 32 olgu, 32 görsel, 14 eski |
| Doğrulanamayan kaynak | 548 | Kaynaklara bu ortamdan erişilemedi. 8 haberde kaynak hiç yok, 18 haberin kaynağı Instagram, 20 haber kapsam dışı olası alan adından |
| Doğrulanmış | **0** | Kaynağa karşı doğrulama yapılamadı |

Birincil sınıf dağılımı (07.1 ile aynı öncelik sırası):

| Sınıf | Sayı |
|---|---|
| FACTUAL_RISK | 284 |
| NEEDS_REVIEW | 109 |
| RIGHTS_UNVERIFIED | 83 |
| ARCHIVE_RECOMMENDED | 71 |
| OUTDATED | 1 |

Kaynaklar (ilk 5):

| Kaynak | Haber |
|---|---|
| NME | 91 |
| Billboard | 91 |
| Pitchfork | 60 |
| Rolling Stone | 57 |
| musicfestivalwizard.com | 33 |

## Öneri (uygulanmadı)

- C, A grubuyla aynı riskli toplu işlemden geliyor. Aynı süreç önerilir: sabit ID manifesti (`C_2026_12_06_admin_bulk`), admin panelinde dry-run, grup hash'i ve açık onay.
- Uygulama yöntemi `review` durumuna almaktır. Silme yoktur; slug ve tarih korunur.
- 71 arşiv önerisi ve 31 tekrar için önce editör kararı alınmalı.

**Kısıt:** C'de hiçbir değişiklik yapılmadı. Ayrı onay olmadan yapılmayacak.
