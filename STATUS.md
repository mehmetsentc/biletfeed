# BiletFeed — Güncel Durum

**Son güncelleme:** 2026-12-06 (devralma denetimi + düzeltme dalı `claude/beautiful-goldberg-saldk7`)

Durum etiketleri: **ÇALIŞIYOR (doğrulandı)** · **UYGULANDI, DOĞRULANMADI** · **KISMİ** · **PLANLI** · **EKSİK** · **BOZUK**

> Testlerin tamamı birim testi (DB, API route ya da E2E testi yok). "Doğrulandı" yalnızca birim testi olan saf mantık veya canlıda gözlenen davranış için kullanılır.

## Canlı ortam (2026-12-06 gözlemi)
- biletfeed.com ayakta; alt alanlar (panel, giris, admin, destek) yanıt veriyor.
- **Satışta yaklaşan etkinlik yok** (sitemap'te 3 etkinlik, hepsi geçmiş). Site fiilen içerik bekliyor.
- Feed içeriği Eylül'den beri yayınlanmamış (AI keşif taslakları admin onayı bekliyor olabilir; içeriden doğrulanmadı).
- Runtime hataları: Prisma havuz zaman aşımı (P2024) ve bağlantı kopması (P1017), son 7 günde 13 olay.

## Bu dalda düzeltilenler (2026-12-06'da production'a alındı)
| Konu | Önceki durum | Şimdi |
|---|---|---|
| E-posta doğrulamasız hesap birleştirme (P0) | BOZUK | Doğrulanmamış e-posta mevcut hesaba bağlanamaz; birim testli |
| Kapı kodu tam organizatör oturumu (P0) | BOZUK | Yalnızca tarama yetkili, ≤24 saat oturum; birim testli |
| Next.js / zod / sharp güvenlik açıkları | BOZUK | 15.5.29 / 4.6.7 / 0.35.6; kritik audit bulgusu 0 |
| Migration Preview build'lerinde çalışıyordu | BOZUK | Yalnızca production build |
| JSON-LD XSS, scanner open redirect, sanatçı IDOR, Tosla hash, admin sayfa izinleri, storage kuralları, SSRF | BOZUK/KISMİ | Düzeltildi (storage: prod kuralı zaten tamamen kapalı) |
| Çift bilet (eşzamanlı callback), çift iade, kupon eşleme, satış tarihi, e-Fatura sahte mock | KISMİ/EKSİK | Düzeltildi |
| Feed kapak fontu (□□□), soft-404, geçmiş etkinlik "satışta", kırık linkler, sabit sitemap | BOZUK | Düzeltildi |
| Boş durum, yanıltıcı metinler, marka adı, çift H1, kırık şehir görselleri, uygulama modalı, konum izni | — | Düzeltildi |

Ayrıntı: [`CHANGELOG.md`](CHANGELOG.md).

## Özellik durumu (özet)
| Alan | Durum | Not |
|---|---|---|
| Firebase Auth + HMAC oturum | UYGULANDI, DOĞRULANMADI | Oturum iptali (revocation) yok — stateless 5 gün |
| Admin paneli (24 sayfa, 25 izin) | UYGULANDI, DOĞRULANMADI | Sayfa izinleri artık tüm sayfalarda; `ayarlar` "yakında" |
| Organizatör paneli | UYGULANDI, DOĞRULANMADI | |
| Onay sonrası etkinlik düzenleme moderasyonu | BOZUK | Yayındaki etkinlik onaysız değişebiliyor |
| Gizli etkinlik / erişim şifresi | BOZUK | Yazılıyor ama okunmuyor; şifre düz metin |
| Arama | KISMİ | 400 kayıt + istemci tarafı filtre |
| Harici etkinlik kaynakları (scraper) | Devre dışı | `SCRAPER_ENABLED` kapalı |
| Biletleme / stok | KISMİ | Ödeme sonrası stok yetmezse otomatik iade yok |
| Koltuk kilidi | KISMİ | Ücretsiz sipariş ve davetiyede kilit yok |
| iyzico | UYGULANDI, DOĞRULANMADI | Mutabakat (reconciliation) cron'u yok |
| Tosla | Pasif yedek | Callback doğrulaması sıkılaştırıldı |
| e-Fatura (Paraşüt/GİB) | UYGULANDI, DOĞRULANMADI | Otomatik yeniden deneme yok |
| QR imza / kapı doğrulama | UYGULANDI, DOĞRULANMADI | Birim testli |
| Çevrimdışı tarama | EKSİK | `enqueueScan` kullanılmıyor |
| Web push (FCM) | BOZUK | Service worker dosyası yok |
| Mobil push | EKSİK | |
| Video yükleme (30 MB) | BOZUK | Vercel gövde sınırı 4,5 MB |
| Wallet pass, PayTR/Stripe, AI asistan | PLANLI | |
| Light tema | KISMİ | Logo/neon vurgular beyaz zeminde zayıf |

## Bilinen açık riskler
- **Storage kuralları:** production'da (`biletfeed`) yayınlı kural zaten "her şey kapalı"; repo dosyası bununla eşitlendi (2026-12-06 Firebase'den doğrulandı). İstemci Storage kullanmıyor; yeni istemci yüklemesi eklenirse kural da açılmalı.
- **Mevcut bozuk feed kapakları** yeniden üretilmeli (admin → feed → kapak yeniden üret; `force`).
- **Daha önce verilmiş kapı kodu oturumları** (eski tam yetkili token'lar) en fazla 5 gün geçerli kalır; acil iptal için `NEXTAUTH_SECRET` rotasyonu tüm oturumları düşürür.
- Para alanları Float; DB havuz ayarı (`connection_limit`) yok; baseline migration yok.
- Her sayfada oturumsuz ziyaretçi için 2 adet 401 (`/api/auth/me`, `panel-me`) — API sözleşmesi değişmeden düzeltilemedi.
- Doğrulanamayanlar: Firebase konsol ayarları, Neon (MCP bağlantısı yok), iyzico panel ayarları, admin içi akışlar (giriş yapılmadı).
