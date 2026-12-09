# Feed içerik incelemesi — 08.12.2026 (GÖREV 07.1, SALT OKUNUR)

> **Hiçbir haber, görsel veya Firebase dosyası değiştirilmedi/silinmedi.** Bu belge yalnızca
> öneri içerir. Arşivleme, düzeltme veya görsel değişikliği için ayrı onay gerekir.

## Kapsam ve yöntem
- Kaynak: herkese açık `GET https://biletfeed.com/api/feed` (imleçli sayfalama) ve her haberin
  `/feed/[slug]` sayfası (kaynak bağlantısı, NewsArticle JSON-LD, gövde metni).
- Kapaklar: kendi Firebase depomuzdaki herkese açık dosyalar indirilip piksel analiziyle
  sınıflandırıldı (BiletFeed marka kapağı = 1200×630, sol lime şerit, koyu zemin).
- Production veritabanına erişim **yok** (Neon MCP yetkisi yok). `aiProvider`, `aiMetadata`
  (onay, kaynak sınıfı, olgu kontrolü, kapak kaynağı) herkese açık API'de bulunmadığından bu
  alanlar **çıkarım**dır ve öyle işaretlenmiştir.
- Üçüncü taraf kaynak siteler bu ortamdan doğrulanmadı → **hiçbir haber VERIFIED sayılmadı**
  ("erişilemeyen kaynak doğrulanmış kabul edilmez").

## Düzeltme: 72 değil 720
İlk raporda "72 onaysız haber" denmişti; bu yalnızca API'nin ilk sayfalarından gelen sayıydı.
Tam tarama **720 yayındaki haber** gösteriyor:

| Gün (UTC) | Adet | Yayın yolu |
|---|---|---|
| 2026-12-06 17:00–19:59 | 706 | Admin toplu işlemi ("Son 30 günü oluştur ve yayınla" / `auto-publish-recent`) ile tutarlı; cron saati değil |
| 2026-12-07 04:xx | 6 | Günlük cron (`/api/cron/feed-discovery`) otomatik yayın |
| 2026-12-08 04:xx | 8 | Günlük cron otomatik yayın (env kapatılmadan önceki son çalıştırma) |

Ortak özellikler: yazar "BiletFeed Editör", kategori ve etkinlik bağlantısı **yok** (720/720),
tek tek editör onayına dair herkese açık kanıt yok.

## Sınıf dağılımı (her haber tek birincil sınıf; tüm işaretler CSV'de)
| Sınıf | Adet | Anlamı |
|---|---|---|
| VERIFIED | 0 | Kaynağa karşı doğrulandı — bu ortamda mümkün olmadı
| NEEDS_REVIEW | 101 | Belirgin risk işareti yok; yine de AI üretimi ve onaysız → editör okumalı
| FACTUAL_RISK | 399 | Alıntı, söylenti dili, fiyat/satış durumu veya yoğun rakam — kaynağa karşı kontrol şart
| RIGHTS_UNVERIFIED | 116 | Kapak büyük olasılıkla üçüncü taraf görselinin aynası; hak bilinmiyor (ihlal varsayılmadı)
| DUPLICATE | 0 | Önceki bir haberle aynı kaynak URL / çok benzer başlık (birincil sınıfı ARCHIVE olarak sayıldı)
| OUTDATED | 3 | Kaynak URL/başlıkta yalnızca eski yıl referansı; başka risk yok
| ARCHIVE_RECOMMENDED | 101 | Tekrar, kaynaksız, kapsam dışı + aynalanmış görsel, sosyal medya kaynağı + olgu riski, eski + risk

Arşiv önerisi alt nedenleri: OUTDATED: 20, FACTUAL_RISK: 56, RIGHTS_UNVERIFIED: 40, DUPLICATE: 21.

## İşaret sayıları (bir haber birden çok işaret taşıyabilir)
| İşaret | Adet | Not |
|---|---|---|
| ALINTI | 283 | Tırnaklı ifade; kaynak doğrulanmadı (uydurma/çeviri alıntı riski) |
| RAKAM_YOGUN | 198 | Yıl dışı 3+ sayı |
| SATIS_DURUMU | 78 | "tükendi / satışta / satışa çıktı" — kaynakta yoksa uydurma olabilir |
| SOYLENTI_DILI | 70 | "iddia, kulis, söylenti…" |
| FIYAT_IFADESI | 18 | TL/€/$ ifadesi |
| GORSEL_HAKKI_DOGRULANMADI | 358 | Marka kapağı olmayan kapaklar |
| HAM_MARKDOWN | 91 | Gövdede `**` görünüyordu — **renderer düzeltildi** (veri değişmedi) |
| SOSYAL_MEDYA_KAYNAGI | 51 | Kaynak instagram.com |
| KAPSAM_DISI_OLASI | 32 | Yurt dışı yerel etkinlik siteleri (vietnam.vn, sortiraparis…) |
| ESKI_TARIH | 23 | Kaynak URL yolunda/başlıkta yalnızca ≤2025 yıl |
| TEKRAR | 21 | Aynı kaynak URL'den üretilmiş ikinci+ haber veya çok benzer başlık |
| KAYNAK_YOK | 20 | Detay sayfasında kaynak bağlantısı yok |

## Görseller
- Marka kapağı (kendi üretimimiz): **362** — hak sorunu yok.
- Diğer kapaklar: **358** — boyutları kaynak sitelerin og:image ölçüleriyle
  uyumlu (1280×720, 1600×1016, 1200×675…); büyük olasılıkla `normalizeRemoteImageToStorage`
  ile aynalanmış üçüncü taraf görselleri. Kullanım hakkı **bilinmiyor**; ihlal varsayılmadı.
- Paylaşılan dosya kontrolü: 720 kapak URL'si tekildir (iki haber aynı dosyayı kullanmıyor).
  Yine de herhangi bir silme öncesi dosyanın başka bir kayıt (etkinlik, banner) tarafından
  kullanılmadığı production DB'de ayrıca doğrulanmalıdır.

## Kaynak dağılımı (ilk 15)
| Kaynak | Adet |
|---|---|
| Billboard | 94 |
| NME Music | 86 |
| Extreminal | 83 |
| Rolling Stone Music | 75 |
| Pitchfork News | 51 |
| instagram.com | 51 |
| musicfestivalwizard.com | 25 |
| Gecce Magazin | 24 |
| — | 20 |
| vietnam.vn | 9 |
| sortiraparis.com | 8 |
| onedio.com | 7 |
| Jazz Dergisi | 7 |
| milliyetsanat.com | 7 |
| kayserihaber.com | 6 |

## Önerilen aksiyonlar (UYGULANMADI — ayrı onay gerekir)
1. **ARCHIVE_RECOMMENDED (101)**: yayından kaldırıp `archived` yap
   (soft; silme yok). Tekrarlarda ilk yayımlanan haber korunur.
2. **FACTUAL_RISK (399)**: editör kaynağa karşı kontrol etsin; özellikle
   alıntı, "tükendi/satışta" ve fiyat cümleleri. Doğrulanamayan cümle çıkarılsın veya haber arşivlensin.
3. **RIGHTS_UNVERIFIED (116) + diğer sınıflardaki aynalanmış kapaklar
   (358)**: kapağı BiletFeed marka kapağıyla değiştirmek (onaydan sonra,
   `generateBrandedCoverForPost`); eski Firebase dosyası silinmeden önce referans kontrolü.
4. **NEEDS_REVIEW (101) / OUTDATED (3)**: editör okuyup onaylasın veya arşivlesin.
5. Alternatif (hızlı ve geri alınabilir): 720 haberin tamamını `review` durumuna almak; editör
   onayladıkça yeniden yayınlamak. Bu seçenek feed'i geçici olarak boşaltır — **onayınız gerekir**.

## Sınırlar
- Olgu tutarlılığı, tarih doğruluğu ve kaynak metinle benzerlik **ölçülemedi** (kaynaklar bu
  ortamdan çekilmedi; telifli kaynak metni kopyalanmadı). Sınıflar sezgisel işaretlere dayanır.
- AI üretimi ve editör onayı yokluğu herkese açık veriden **çıkarımdır**; kesin bilgi için
  production DB'de `ai_provider` ve `ai_metadata->approvedBy` sorgusu gerekir (bkz. KB 05).
- Kapak sınıflandırması piksel sezgiseldir; marka kapağı dışında admin'in elle yüklediği,
  hakkı bize ait bir görsel de "doğrulanmadı" görünebilir.

## Örnekler
### ARCHIVE_RECOMMENDED
| id | Başlık | Kaynak | İşaretler |
|---|---|---|---|
| `9040235e` | Brakence, “Ready or Not” ile Geri Döndü | Pitchfork News | ALINTI,ESKI_TARIH,GORSEL_HAKKI_DOGRULANMADI |
| `81085879` | Paris'te Hafta Sonu Gece Hayatı: 24-26 Eylül 2026'da FVTVR ve Undergro | sortiraparis.com | KAPSAM_DISI_OLASI,RAKAM_YOGUN,HAM_MARKDOWN,GORSEL_HAKKI_DOGRULANMADI |
| `4f5da19a` | Berkay'dan Volkan Konak'a Vefa: 'Canım Ağabeyim' | Gecce Magazin | ESKI_TARIH,GORSEL_HAKKI_DOGRULANMADI |
| `af3845ee` | Tinh Ha 'Say Hi' Konseri Hanoi'de Resmen Duyuruldu | vietnam.vn | KAPSAM_DISI_OLASI,RAKAM_YOGUN,GORSEL_HAKKI_DOGRULANMADI |
| `92a158c2` | Yvelines'te Sonbahar Müziği: L'Estival 39. Kez Sahne Alıyor | sortiraparis.com | KAPSAM_DISI_OLASI,RAKAM_YOGUN,GORSEL_HAKKI_DOGRULANMADI |
| `c575f331` | Javadoff Bodrum'da Sahne Alıyor: Biletler Satışta | instagram.com | SOSYAL_MEDYA_KAYNAGI,SATIS_DURUMU,HAM_MARKDOWN |
| `49a2e569` | 2026 Genç Film Yapımcıları Festivali: Sinemaseverler İçin Dört Günlük  | vietnam.vn | KAPSAM_DISI_OLASI,ALINTI,GORSEL_HAKKI_DOGRULANMADI |
| `2043cec2` | Khanh Hoa Deniz Festivali 2026: Halk Sanatları ve Deniz Coşkusu Bir Ar | vietnam.vn | KAPSAM_DISI_OLASI,GORSEL_HAKKI_DOGRULANMADI |

### FACTUAL_RISK
| id | Başlık | Kaynak | İşaretler |
|---|---|---|---|
| `964eeb7b` | Todd Rundgren'dan Taylor Swift'e Sert Eleştiri: 'Müziği Mahvetti' | Pitchfork News | ALINTI,SOYLENTI_DILI,GORSEL_HAKKI_DOGRULANMADI |
| `290ee0f9` | Ween, 'Chocolate and Cheese' Turnesi İçin Dev Kutu Seti Duyurdu | Rolling Stone Music | ALINTI,RAKAM_YOGUN |
| `4213c2c5` | iHeartRadio Jingle Ball 2026 Turnesi: Olivia Rodrigo ve Hilary Duff Ka | Rolling Stone Music | SOYLENTI_DILI,HAM_MARKDOWN |
| `9a04e09d` | Nothing But Thieves, 'Stray Dogs' ile İçe Dönük Bir Yolculuğa Çıkarıyo | NME Music | ALINTI,SOYLENTI_DILI,SATIS_DURUMU,GORSEL_HAKKI_DOGRULANMADI |
| `6d8d1047` | Madness, Rock N Roll Circus London'ın ilk gününde sahne alacak | NME Music | ALINTI,GORSEL_HAKKI_DOGRULANMADI |
| `9f2f115f` | The Gilded Age Oyuncuları İlk Noel Albümü İçin Bir Araya Geldi | Billboard | ALINTI |
| `c123322d` | Nashville'in Efsane Sahnesi Grand Ole Opry, Kanada Country Müziğinin 5 | Billboard | SATIS_DURUMU,RAKAM_YOGUN |
| `3d80feed` | Lady Gaga'nın 'Mayhem' Davasında Surf Markasından 230 Bin Dolarlık Taz | Billboard | SOYLENTI_DILI |

### RIGHTS_UNVERIFIED
| id | Başlık | Kaynak | İşaretler |
|---|---|---|---|
| `9f62699b` | Biletli Etkinliklerde 'Teminat' Dönemi: Sanatçı ve Organizatör İçin Ye | Milliyet | GORSEL_HAKKI_DOGRULANMADI |
| `e1754366` | Türkan Şoray Tekirdağ'da Sahnede Dans Etti: Festivale Damga Vuran Anla | Gecce Magazin | GORSEL_HAKKI_DOGRULANMADI |
| `ab28023c` | Blossoms'ten Tom Ogden, Niall Horan'ın Manchester Sahnesine Sürpriz Ko | NME Music | GORSEL_HAKKI_DOGRULANMADI |
| `05a05bc5` | CRUSH Antalya Bahçe'de sahne alıyor: Bilet fiyatları ve konser detayla | yenialanya.com | GORSEL_HAKKI_DOGRULANMADI |
| `8a32b4ed` | Father John Misty'den Yeni Single “The Payoff” ve Turne Müjdesi | fatherjohnmisty.com | GORSEL_HAKKI_DOGRULANMADI |
| `8d452cfc` | Alaçatı'nın En Eğlenceli After Mekanları: 2026 Sezonu Gece Rehberi | onedio.com | GORSEL_HAKKI_DOGRULANMADI |
| `1dcbf6ec` | Hadise Milano'da Geceyi Dansla Uzattı | Gecce Magazin | GORSEL_HAKKI_DOGRULANMADI |
| `f2fce479` | Sıla'nın Kırmızı Sahne Tarzı Olay Oldu | Gecce Magazin | GORSEL_HAKKI_DOGRULANMADI |

Tam liste (720 satır; ID, başlık, yayın tarihi, kaynak adı/URL, AI üretimi, editör onayı, olgu
tutarlılığı, tarih, rakamlar, alıntılar, benzerlik, görsel kaynağı/hakkı, güncellik, etkinlik/sanatçı
bağlantısı, sınıf, işaretler, önerilen aksiyon): `feed-icerik-incelemesi-2026-12-08.csv`.
