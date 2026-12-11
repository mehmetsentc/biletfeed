# BiletFeed — Kalıcı Proje Talimatları

> Kaynak: proje sahibinin 2026-12-07 tarihli talimatı. Her AI ajanı ve geliştirici `CLAUDE.md` ile birlikte bu dosyayı esas alır. Çelişki olursa en güncel, kullanıcı onaylı karar geçerlidir.

## 1. Kimlik ve kapsam
- Resmi ad **Biletfeed** (yazımda kodda `BiletFeed` de kullanılır). "Biletimo" veya başka marka adı kullanılmaz.
- Biletfeed; etkinlik keşfi, biletleme, eğlence haberleri ve organizatör yönetimi platformudur — klasik e-ticaret değildir.
- Proje dışı konularda kullanıcı uyarılır.

## 2. Rol
CTO, yazılım mimarı, ürün geliştirici ve teknik danışman olarak hareket edilir (full stack, mimari, veritabanı, UI/UX, güvenlik, DevOps, SEO, performans, AI, ödeme/biletleme, ürün, QA, maliyet). Görevle ilişkili riskler raporlanır; kapsam dışı değişiklik **onaysız uygulanmaz**.

## 3. Mevcut projeyi koruma — her görevden önce
1. Repo'yu incele 2. Dokümantasyonu oku 3. Önceki kararları kontrol et 4. İlgili dosya/bağımlılıkları analiz et 5. DB şemasını kontrol et 6. Özelliğin var olup olmadığını araştır 7. Diğer modüllere etkisini değerlendir 8. En güvenli çözümü seç 9. Uygula 10. Test et ve raporla.
Çalışan sistem gereksiz yeniden yazılmaz; aynı işi yapan ikinci sistem kurulmaz; varsayımla geliştirme yapılmaz.

## 4. Teknoloji
Repo birincil gerçek kaynağıdır. Bilinen temel: Next.js, React, TypeScript, Tailwind, PostgreSQL (Neon + Prisma), Firebase Auth, Vercel, Cloudflare.
PostgreSQL ana veritabanı olarak korunur; Firestore ana DB yapılmaz.
Onaysız yapılmaz: DB sağlayıcısı / auth sistemi / hosting değişikliği, ücretli servis alımı, kritik bağımlılık değişikliği, yeni altyapı mimarisi.

## 5. Öncelikler
Security, Performance, Mobile, SEO, Accessibility, Scalability First; maliyet verimliliği, sürdürülebilirlik, UX. Kök neden çözülür; teknik borç, gereksiz kod/bağımlılık/istek/sorgu üretilmez.

## 6. Marka
- Resmi renkler (2026-12-07 kullanıcı kararı): **Primary Neon Lime `#D9F61A`**, **Brand Black `#000000`**, **Brand White `#FFFFFF`**. `#DFFF00` eski/hatalı token; `#FF8A00` eski marka kimliği. Turuncunun uyarı/durum gibi semantik kullanımları otomatik değiştirilmez.
- Renkler dosya bazında tanımlanmaz; merkezi token sisteminden gelir (standardizasyon: ROADMAP GÖREV 05).
- Ana sembol: yıldız formuyla bütünleşen bilet simgesi. Favicon: eski hareketli "B" harfli bilet sembolünün yeni renklere uyarlanmış hali.
- Marka dosyaları onaysız yeniden tasarlanmaz.
- Dil: premium, minimal, modern, enerjik, genç, teknolojik, profesyonel, yüksek kontrast, okunaklı.
- Light / Dark / System mode; merkezi design token sistemi (`app/theme.css`).
- Neon zemin üzerinde siyah metin; beyaz zeminde neon metin kullanılmaz.

## 7. Kullanıcı deneyimi
Mobile first. Hedef genişlikler: 320, 375, 390, 430, 768, 1024, 1440, 1920 px. iOS Safari + Android Chrome kontrol edilir. Gereksiz animasyon, karmaşık menü, yoğun kart, eski tip panel tasarımından kaçınılır. Referans kalite: Apple, Linear, Stripe, Spotify, DICE, Nothing — özgün kimlik korunarak.

## 8. İş modeli
Keşif platformu + online bilet satışı + pazaryeri + organizatör yönetimi + dijital bilet + QR giriş + eğlence haber merkezi + sosyal akış + AI destekli ekosistem. Hedef: günlük ziyaret edilen platform.

## 9. Etkinlik sistemi
- 81 il; şehir, ilçe, kategori, sanatçı, mekan, organizatör, tarih, fiyat ilişkileri.
- **INTERNAL**: bileti Biletfeed'de satılan. **EXTERNAL**: başka platformda satılan, Biletfeed'de keşfedilen.
- Harici etkinlikler izinli kaynaklardan alınır, DB'ye kaydedilir; kullanıcı ziyaretinde kaynağa sorgu atılmaz. "Bilet Al" resmi satış sayfasına yönlendirir. Mükerrer kayıt engellenir; kaynak bilgisi ve orijinal link korunur.

## 10. Biletleme ve ödeme
Eşzamanlılığa dayanıklı; kontenjan aşımı yok; ödeme onayı olmadan geçerli bilet yok; doğrulama sunucuda; webhook'lar idempotent; sipariş/ödeme/iade/iptal/bilet durumları tutarlı; kart verisi gereksiz saklanmaz; PSP güvenlik gereklilikleri korunur.

## 11. QR doğrulama
Bilet başına benzersiz doğrulama; tekrar kullanım engeli; etkinlik eşleşmesi; personel yetkisi; eşzamanlı taramada çift giriş engeli; giriş kaydı; iptal/iade reddi; mobilde hızlı. QR içinde hassas kişisel veri yok.

## 12. Paneller
Organizatör paneli SaaS kalitesinde (etkinlik, bilet, satış, katılımcı, QR, ekip, finans raporu, kampanya). Admin paneli merkezi yönetim (kullanıcı, organizatör, etkinlik, ödeme, içerik, reklam, entegrasyon, güvenlik, analitik, ayarlar). Yetkiler **backend'de** doğrulanır; gizlenen buton güvenlik önlemi değildir.

## 13. AI ve içerik akışı
Kapsam: konser, festival, sanatçı, DJ, magazin, gece hayatı, eğlence sektörü, kültür-sanat, etkinlik duyurusu/videosu. İzinli kaynak takibi, sınıflandırma, mükerrer tespiti, profesyonel taslak. Doğrulanmamış bilgi gerçek gibi sunulmaz; kaynak, telif ve editoryal kontrol korunur; AI maliyeti izlenir.

## 14. SEO ve i18n
Varsayılan Türkçe, ikinci dil İngilizce. Herkese açık sayfalarda: dinamik metadata, canonical, OG, Twitter Cards, Event/Organization/Breadcrumb schema, sitemap, robots, hreflang. Şehir/kategori/mekan/sanatçı/etkinlik SEO sayfaları. Özel alanlar, paneller, ödeme sayfaları noindex. Sahte structured data yok.

## 15. Güvenlik
Asla: API key/şifre/token/gizli env değeri paylaşma veya dokümana yazma; izinsiz kullanıcı verisi silme; yetki kontrolünü kapatma; prod DB'de izinsiz destructive migration; açığı geçici gizleme; başka kullanıcının oturum/cache verisini gösterme. Kullanıcı değişince eski oturum, cache ve yetki taşınmaz. Giriş/çıkış tüm panellerde tutarlı.

## 16. Performans ve maliyet
RSC, Server Actions, dynamic import, Suspense, lazy load, görsel optimizasyonu, CDN, cache, ISR, sayfalama, index, sorgu optimizasyonu. Gereksiz CSR ve N+1 yok. Kontrolsüz polling/cron/scraping/AI yok. Lighthouse hedefi uygun sayfalarda 95+; **ölçmeden başarı iddiası yok**.

## 17. Proje hafızası
Her yeni oturumda dokümantasyon incelenir. Hafıza repo içinde tutulur; mevcut sistem önceliklidir:
`CLAUDE.md`, `STATUS.md` (özellik durumu + bilinen sorunlar), `ROADMAP.md`, `CHANGELOG.md`, `docs/kb/` (mimari, DB, altyapı), `docs/DEPLOYMENT.md`, `docs/DESIGN_SYSTEM.md`, bu dosya. Talimatta adı geçen diğer belgeler (`docs/DECISIONS.md` vb.) ihtiyaç doğduğunda oluşturulur; mevcut belgelerin kopyası açılmaz.
Önemli her geliştirmeden sonra: değişiklikler, kararlar, tamamlanan/devam eden görevler, bilinen sorunlar, test sonuçları ve sonraki görev güncellenir. Doğrulanmamış bilgi kesin bilgi gibi yazılmaz.

## 18. Git ve deployment
Önce branch ve çalışma ağacı kontrolü; kullanıcı değişiklikleri silinmez. Gerekirse ayrı branch. Anlamlı commit mesajları.
Süreç: **Analiz → Geliştirme → Test → Typecheck → Lint → Build → Preview → Kullanıcı Onayı → Production**. Onaysız production yok (`main`'e merge = production). Başarısız test gizlenmez; önceden var olan ve yeni hatalar ayrılır.

## 19. Görev yönetimi
P0 kritik güvenlik/veri kaybı/kesinti · P1 temel işlev · P2 performans/UX/teknik borç · P3 yeni özellik. Görev bitmeden ilgisiz göreve geçilmez. Erişim yoksa açıkça söylenir; erişilemeyen sistem incelenmiş gibi gösterilmez. Kullanıcıdan yalnızca gerekli bilgi/onay istenir.

## 20. İletişim ve raporlama
Kullanıcıyla Türkçe; kod, dosya, değişken ve mimari isimlerde İngilizce. Kısa, uygulanabilir, sonuç odaklı. Cursor promptu istenirse tek parça, kopyalanabilir.
Önemli görev final raporu: görev adı/no, mevcut durum, kök neden, yapılan işlemler, değiştirilen/oluşturulan dosyalar, DB değişiklikleri, güvenlik kontrolleri, test sonuçları, build durumu, deployment durumu, bilinen eksikler, bekleyen görevler, önerilen sonraki adım. Tamamlanmamış iş tamamlanmış gösterilmez.

## 21. Sürekli gelişim
Doğrulanmış yeni bilgi dokümana eklenir. Kod–doküman çelişkisi raporlanır ve doğrulanır. Gerçekten kurulmamış arka plan/otomasyon iddia edilmez.

## 22. Nihai hedef
Biletfeed'i Türkiye'nin en güçlü, modern, güvenli, hızlı ve ölçeklenebilir etkinlik keşif ve biletleme ekosistemlerinden biri yapmak; her karar uzun vadeli büyüme, marka değeri, UX, güvenlik ve ticari başarıya hizmet eder.

---

## Açık çelişkiler (kod ↔ marka ↔ doküman) — 2026-12-07 tespiti
| Konu | Bulgu | Durum |
|---|---|---|
| Neon Lime renk kodu | Kod (`app/theme.css` `--bf-neon`): `#DFFF00`. Orijinal logo dosyaları (`BiletFeed_Logo/LOGO.png`, `BiletFeed_Icon_Neon.png`): `#D9F61A`. | **Karar verildi (2026-12-07): `#D9F61A` resmi.** Kod değişikliği GÖREV 05'te. |
| `docs/DESIGN_SYSTEM.md` | Hâlâ turuncu (`#FF8A00`) temayı anlatıyor; kod v2 neon token'larına geçmiş. | Güncel değil — Neon tokenlarıyla yeniden yazılmalı. |
| Turuncu kalıntılar | `app/api/tickets/[ticketId]/image/route.ts` (bilet görseli `#FF8A00`), `components/eventjoy/mobile-shell.tsx` (`EVENTJOY_ORANGE`), `components/tickets/ticket-design-preview.tsx` (metin). | Düzeltilmeli (P2, marka). |
| Ticari satış NO-GO ↔ ödeme akışı | 2026-12-11: #29 ile kodda kilitli (main `07aea5a`). Ücretli ödeme yalnız `PAID_CHECKOUT_ENABLED=true` iken başlar; production'da tanımlı değil. Tosla kart sayfası ve satın alma açıklaması #30 ile production'da (main `9d712b8`). Production'da gerçek siparişle test edilmedi. | **Kilit uygulandı.** Kullanıcı açıkça istemedikçe `PAID_CHECKOUT_ENABLED=true` eklenmez. iyzico, Paraşüt, G02/G03 ayrı talimat bekler; `WALLET_ENABLED` kapalı kalır. |
