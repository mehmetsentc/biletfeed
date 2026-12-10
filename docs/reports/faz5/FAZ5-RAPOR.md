# FAZ 5 — Eğlence Feed'i ve İçerik Deneyimi · Nihai Rapor

**Tarih:** 2026-12-10 · **Dal:** `design/faz5-feed-experience` (taban: FAZ 4 `d14397d`) · **Production'a merge edilmedi.**

## 1. Özet

Feed ana sayfası yeniden kuruldu:
- Manşet, öne çıkanlar, video rafı, kategori rafları, trend ve akış sırayla gösteriliyor.
- Bir haber sayfada en fazla bir kez görünür.
- Raflar yalnız gerçek ve yayında haberi olan kategorilerden oluşur.

Kalıcı bir sayfalama hatası düzeltildi. Girişli kullanıcıda veya şehir önceliğinde bazı haberler hiç görünmüyor, bazıları iki kez görünüyordu.

Haber detayında:
- Sahte beğeni ve yorum sayaçları kaldırıldı. Yerine gerçek uçlara bağlı Beğen ve Kaydet geldi.
- Gerçek yayın tarihi gösteriliyor.
- Sanatçı ve mekan bağlantıları eklendi.
- İlgili etkinlikler yalnız güvenilir ilişkilerden geliyor ve FAZ 1 EventCard ile gösteriliyor.

Migration yok. Finans ve ödeme koduna, `FEED_DAILY_AUTOPUBLISH` ayarına ve AI bütçesine dokunulmadı.

## 2. Commitler

| Commit | Konu |
|---|---|
| `95a2562` | Kullanılmayan 3 kopya kart ve sahte yorum sayacı kaldırıldı |
| `42c8634` | Sayfalamada atlanan ve tekrarlanan haberler (`paginateChronological`) |
| `6b39f82` | Tekrarsız bölümler, kategori rafları, erişilebilir "Daha fazla haber", JS'siz `?devam=`, geri dönüşte konum |
| `ab4970f` | Gerçek beğen/kaydet, durum ucu (`no-store`), yayın tarihi, sayaçlar yayın kapısında, P2002 yarışı |
| `4091a3f` | İlgili etkinlikler (EventCard), sanatçı ve mekan bağlantıları |
| `c8fa466` | Video rafı kategori raflarından önce kurulur |

## 3. Feed ana sayfası

Bölümler `lib/feed/sections.ts` içindeki `buildFeedHomeSections` ile kuruluyor; saf fonksiyon, 6 testi var.

**Sıra:** manşet → öne çıkanlar (en fazla 3) → video → kategori rafları (en az 2, en fazla 4 kart) → trend → son haberler.

**Tekrar yok:**
- Raf ve trende alınan haberler `reservedIds` içinde tutulur.
- Sonraki sayfalarda bu haberler istemcide tekrar eklenmez (`appendUniqueById`).

**Trend:**
- Eskiden trend boşsa ilk sayfadaki haberlerle dolduruluyordu; aynı haber iki kez görünüyordu.
- Artık sayfada zaten görünen haber trende girmez. Trend boşsa bölüm gizlenir.
- Kenar çubuğu başlığı da düzeltildi; eskiden trend listesi "Son Haberler" başlığıyla görünüyordu.

**Sorgular (N+1 yok):**
- Raf havuzu tek sorgu (`listFeedRailPool`); kategoriye göre gruplama bellekte yapılır.
- Video havuzu tek sorgu (`listFeedVideoPosts`).
- `hasVideo` aynı sorgudaki medya `include` ile hesaplanır.

**Kişiselleştirme:** sahte "senin için" bölümü yok. Var olan okunmamış-önce ve şehir önceliği yalnız sayfa içi sıralamayı değiştirir.

## 4. Sayfalama ve gezinme

**Sayfalama hatası (gerçek hata):**
- İlk sayfa 36 satırlık pencereden yeniden sıralanıp ilk 12'si alınıyordu.
- İmleç bu yeniden sıralanmış dilimin son öğesiydi; sonraki sayfa kronolojiyi atlıyordu.
- Artık her sayfa kronolojik `limit+1` satırdır ve imleç kronolojik son öğedir. Sıralamaya `id` eklendi.
- Doğrulama: yerel sunucuda API uçtan uca gezildi; 34/34 haber geldi, tekrar yok, gizli haber yok.

**"Daha fazla haber":**
- Gerçek bir bağlantı/düğme, klavyeyle kullanılabilir.
- Yüklenme sonucu `aria-live` ile duyurulur.
- Hata olursa "Tekrar dene" gösterilir ve otomatik yükleme durur.

**JS'siz yedek:** `/feed?devam=<uuid>` sunucuda render edilir ve `noindex` taşır. Kanonik adres `/feed` kalır.

**Kategori sekmeleri:** URL'deki `?kategori=` ile senkron; etkin sekmede `aria-current="page"` var.

**Geri dönüş:**
- Akışta yüklenmiş ek sayfalar ve kaydırma konumu `sessionStorage`'da tutulur ve geri gelişte yüklenir. 30 dakika sonra geçersiz olur.
- Yalnız herkese açık kartlar saklanır; kullanıcı verisi yok.
- "Akışa dön" düğmesi akıştan gelindiyse geçmişle geri gider, doğrudan açılışta `/feed`'e gider.

## 5. Kartlar

- `FeedFeatureTile` varyantları: `standard`, `compact`, `video`. Yalnız gerçek alanlar gösterilir: kategori, okuma süresi, yayın tarihi, video rozeti.
- Sayaç gösterilmez.
- Kapak yoksa düz yer tutucu kullanılır. Kapak hatasında `FeedCoverImage` yedeğe düşer.
- Dekoratif kapaklarda `alt=""` var; başlık zaten metin olarak okunuyor.
- Kaldırılanlar: `feed-post-card.tsx` (etkileşimsiz beğeni/yorum/paylaş ikonları), `feed-timeline-card.tsx`, `feed-billboard-hero.tsx`. Hiçbiri kullanılmıyordu.

## 6. Haber detayı

**Başlık satırı:**
- Yazar, gerçek yayın tarihi (`<time datetime>`, tam tarih `title` içinde), okuma süresi ve kaynak.
- Kaynak bağlantısı altbilgide de duruyor.

**Okunabilirlik:** gövde metni en fazla `68ch` genişlikte.

**Kaldırılanlar:**
- Statik beğeni sayısı.
- Yorum sayısı: yorumun web arayüzü yok.

**Sanatçı ve mekan bağlantıları:**
- Sanatçılar `aiMetadata.matchedArtistIds` içinden alınır; burada yalnız kesin ad eşleşmesi tutulur. Bağlantı `/sanatci/{slug}`.
- Mekan bağlantısı `/mekanlar/{slug}`.
- Silinmiş kayıtlar bağlanmaz.

## 7. İlgili etkinlikler

- `getEventsForFeedPost` yalnız güvenilir ilişkileri kullanır: haberin `eventId` alanı ve eşleşmiş sanatçıların etkinlikleri. Metin benzerliğiyle tahmin yapılmaz.
- Yalnız yayında ve yaklaşan etkinlikler gelir; haberin kendi etkinliği önce gelir.
- FAZ 1 `EventCard` ile gösterilir. Durum (tükendi, iptal, bitti) ve harici ilan etiketi merkezi `getEventCardState` / `isExternalListing` mantığından gelir.
- Entegrasyon testi şunların gelmediğini doğrular: taslak, iptal, geçmiş ve ilgisiz etkinlik, geçersiz id.

## 8. Video

Mevcut katman doğrulandı; değişiklik gerekmedi.
- İzin listesi: YouTube (nocookie), Vimeo (`dnt=1`), Spotify (`toSafeEmbed`).
- Oynatıcı tıklayınca yüklenir: sandbox'lı iframe, `strict-origin-when-cross-origin`.
- `autoplay` yalnız kullanıcı oynat'a bastıktan sonra eklenir.
- `<video>` yalnız kendi depomuzdaki dosya içindir ve `autoplay` taşımaz.

Yeni olanlar:
- Video rafı (`hasVideo` yalnız izinli oynatıcıya göre).
- Kartlarda "Video" rozeti.
- VideoObject JSON-LD zaten vardı.

## 9. Etkileşimler

**Beğen / Kaydet:**
- Mevcut `POST /api/feed/[id]/like|bookmark` uçlarına bağlı; oturum ve aynı köken kontrolü var.
- Oturum yoksa "Beğenmek ve kaydetmek için giriş yapın" bağlantısı gösterilir (`/giris?redirect=`).
- Durum yeni `GET /api/feed/[id]/state` ucundan gelir: `private, no-store`, rate limit, UUID kontrolü, yayın kapısı.
- Neden ayrı uç: haber sayfası ISR ile 300 saniye önbellekte. Kullanıcı durumu HTML'e konsaydı bir hesabın durumu diğerine görünürdü.
- `localStorage` kullanılmaz.

**Yarış durumu:** aynı kullanıcı eş zamanlı iki beğeni gönderince `P2002` hatasıyla 500 dönüyordu. Artık işlem idempotent: tek kayıt, sayaç bir kez artar.

**Paylaş:** yalnız `navigator.share` ve kopyalama kullanılır; sahte paylaşım sayacı yok.

## 10. Editoryal güvenlik ve görünürlük

- Yayın kapısı (`publishedWithImageWhere`) değişmedi; yeni sorguların tümü bunu kullanır.
- **Görüntülenme ve CTA sayacı:** eskiden yalnız `status='published'` kontrol ediliyordu. Gelecek tarihli veya kapaksız habere de sayaç yazılıyordu. Artık tam yayın kapısı uygulanıyor.
- **Entegrasyon testi** (`feed-visibility.integration.test.ts`, 6 test):
  - 6 gizli durum: inceleme, onaysız zamanlanmış, silinmiş, gelecek tarihli, kapaksız, reddedilmiş.
  - Kontrol edilen yüzeyler: liste, raf, video, trend, detay, arama, etkileşim durumu, beğeni, kaydetme ve sayaçlar.
  - Ayrıca hesaplar arası durum ayrımı ve çift beğeninin tek kayıt olduğu doğrulanır.
- **Yerel sunucu smoke testi:**
  - Gizli haberin detayı 404 döner.
  - Arama boş döner.
  - Site haritasında 0 kayıt var.
- **Dokunulmayanlar:** onay ve moderasyon akışı, `FEED_DAILY_AUTOPUBLISH`, AI bütçesi.
- **Yapılmayanlar:** A/B/C üzerinde toplu işlem, haber silme, yeni scraping.

## 11. SEO

- Liste sayfası: mevcut `createFeedListMetadata`, kanonik adres `/feed`.
- `?devam=` sayfaları `noindex, follow`.
- Detay sayfası:
  - Mevcut OG `article` etiketi, gerçek `publishedTime` / `modifiedTime`, NewsArticle ve Breadcrumb JSON-LD.
  - VideoObject yalnız izinli oynatıcılar için (Spotify hariç).
- Sahte tarih yok.

## 12. Performans ve erişilebilirlik

- Sayfa bileşenleri Server Component. İstemci tarafı yalnız ızgara, arama ve etkileşim düğmeleri.
- Raf ve video sorguları `Promise.all` ile paralel çalışır.
- Kapak görselleri `sizes` ile boyutlanır.
- Dokunma hedefleri `min-h-11`. Bölüm başlıkları `aria-labelledby` ile bağlı. Düğmelerde `aria-pressed`.
- **Lighthouse / axe çalıştırılmadı.** Yerelde kurulu değil; yeni paket indirmek onay gerektiriyor. Puan iddia edilmiyor.

## 13. Doğrulama

| Kontrol | Sonuç |
|---|---|
| `tsc --noEmit` | temiz |
| Birim testleri | 812 geçti, 82 atlandı (DB gerektirenler) |
| Entegrasyon (izole PG16) | **82/82**, 9 dosya; yeni: `feed-visibility` 6/6 |
| `SKIP_MIGRATE=true next build` | EXIT 0 |
| Yerel uçtan uca (sentetik 34 haber) | Ana sayfada 29 benzersiz bağlantı, tekrar yok. API sayfalama 34/34, tekrar yok. Gizli 404. |
| Ekran görüntüleri | 24 adet, `docs/reports/faz5/screenshots/` |

**Ekran görüntüleri:**
- Feed: 320, 375, 390, 430, 768, 1024, 1280, 1440 ve 1920 px, her biri koyu ve açık (18 adet).
- Tam sayfa: 390 koyu, 1440 açık.
- Haber detayı: 390 koyu, 1440 açık.
- Kategori: 390 koyu, 1440 açık.

Ortam: yerel PG, sentetik veri, kapaklar yerel üretilmiş gradyanlar, çerez seçimi "yalnız zorunlu". Başsız Chrome ayrı bir geçici profille kullanıldı.

**Seed notu:** ilk sentetik veride `published_at` alanı İstanbul saatiyle yazıldı, en yeni iki haber "gelecek" sayıldı ve kapı onları doğru şekilde gizledi. Bu bir seed hatasıydı, UTC ile düzeltildi. FAZ 4'teki saat dilimi hatasının aynı sınıfı; uygulama kodunda ilgili sorgular etkilenmiyor.

## 14. Açık riskler ve FAZ 6 hazırlığı

**Açık riskler:**
- Lighthouse ve axe ölçümü yok.
- Kategori raflarının sırası yönetim paneli sırasını izliyor; editoryal sıralama arayüzü yok.
- `listFeedRailPool` son 60 haberden raf kuruyor. Bir kategoride son 60 haberde en az 2 haber yoksa raf gizlenir (bilinçli tercih).
- Yorum özelliğinin kullanıcı arayüzü yok; `commentCount` alanı veritabanında duruyor, gösterilmiyor.
- Sanatçı eşleşmesi yalnız kesin ad eşleşmesi; kapsamı sınırlı ama yanlış eşleşme riski düşük.

**FAZ 6 için öneriler:**
1. Kaydedilen haberler için hesap sayfası (`/profil/kayitlar`); veri hazır (`feed_bookmarks`).
2. Editoryal raf sıralaması ve öne çıkarma (admin, izin kontrolüyle).
3. Lighthouse CI / axe: paket kurulumu onayı gerekiyor.
4. iyzico ve Paraşüt: talimat gereği en sona bırakıldı.

---

## FAZ 4 güvenlik kapanışı (ayrı bölüm)

Ayrıntı: `docs/reports/faz4/FAZ4-RAPOR.md` → "FAZ 4 güvenlik kapanışı (2026-12-10)". PR #22 açıklaması güncellendi.

**Bilet aktarımı:**
- Kabul atomik (`FOR UPDATE`).
- Kabulde sahip, süre, alıcı ve durum yeniden kontrol edilir.
- Kabulde yalnız o biletin token'ı döner. İmza anahtarı değişmez, toplu rotasyon yok.
- Yarışlarda tek kazanan: okutma ↔ kabul, kabul ↔ kabul, kabul ↔ iptal.

**Bekleyen aktarımı iptal:**
- Yalnız gönderen ve hâlâ sahip olan iptal edebilir.
- Tamamlanmış aktarım geri alınamaz.

**Yazdırma:**
- URL'de token yok; oturum ve sahiplik gerekir; `no-referrer`.
- Ham QR metni istemci yüküne gitmez.
- Eski e-posta bağlantıları çalışıyor.

**Analitik:** bilet yolları izlenmez; GA `page_location` alanında token ve id temizlenir.

**FAZ 3 yetkileri:**
- `transactions.view` kullanımdan kalktı.
- CSV dışa aktarma `accounting.manage` istiyor.
- Tam IBAN yalnız `finance.iban.view` ile görünür.
- Hiçbir yetki genişlemedi.

**Oturum iptali:** "tüm cihazlardan çıkış" kesmesi saat diliminden bağımsız hâle getirildi. Gerçek hataydı; UTC dışı DB oturumunda 3 saat kayıyordu.

**Doğrulama:**
- A/B izolasyonu 65/65.
- Entegrasyon testleri 76/76 (FAZ 4 kapanışı sırasında).
- Emulator ile profil, bilgilerim, güvenlik ve destek ekranları mobil koyu ve masaüstü açık olarak çekildi.

**Çalıştırılmayanlar:** Lighthouse ve axe (yukarıdaki engel).
