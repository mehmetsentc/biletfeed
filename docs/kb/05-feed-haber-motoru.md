# 05 — Feed AI Eğlence Haber Motoru (GÖREV 07)

Dal: `feat/gorev-07-ai-entertainment-feed` (main `7835bcb` tabanlı). **Migration yok**; mevcut tablolar kullanılır.
GÖREV 06 ve GÖREV 02/03 değişikliklerinden bağımsızdır.

## Neden yayın yapmıyordu / ne yanlış yayınlanıyordu (07 analizi)
- Eski istemler kısa snippet'ten "en az 3 H2 / en az 4 paragraf" istiyordu (sıcaklık 0.75) → model eksik bilgiyi **uyduruyordu**.
- Production'da günlük otomasyon AI taslaklarını **editör onayı olmadan** yayınlıyordu (12-06: 58, 12-07: 6, 12-08: 8 haber) ve üçüncü taraf og:image görsellerini Firebase'e kopyalıyordu (`admin/feed/...` kapakları). Bu dal production'a alınana kadar bu davranış sürer; **production'da `FEED_DAILY_AUTOPUBLISH=off` yapılması önerilir** (kullanıcı kararı; bu çalışmada değiştirilmedi).

## Mimari (tek hat, yeni ajan/scraper/DB yok)
```
Kaynak kaydı (lib/feed/news-sources.ts) + admin geçersiz kılmaları (feed_discovery_sources.metadata)
  → keşif (RSS / Tavily / BiletFeed etkinlikleri)          discoverFromNewsSources(mode)
  → kapsam ön filtresi (anahtar kelime, AI'sız)            lib/feed/scope.ts
  → tekilleştirme / güncelleme tespiti (embedding yok)      lib/feed/dedupe.ts
  → kuyruk (feed_editorial_queue, aiAnalysis meta)
  → [belirsizse] AI ilgi analizi → olgu-temelli yeniden yazım (sıcaklık 0.4)
  → olgu/telif kontrolü (rakam, alıntı, 12 kelime kopya, söylenti dili)  lib/feed/fact-check.ts
  → taslak FeedPost (status=review) + sanatçı/etkinlik eşleşmesi + kategori
  → EDİTÖR ONAYI (yayınla / zamanla / reddet)               lib/feed/publish-policy.ts
```
Modlar: `fetch_only` (hiç yazma yok), `dry_run` (yalnızca okuma), `enqueue` (kuyruğa yazar, AI çağrısı yok). Preview'da `enqueue` ve cron yazmaları kapalıdır (`isDatabaseWriteBlocked`). **`dry_run` operasyonel kayıt yazmadığı için salt okunurdur; `fetch_only` kaynak durumunu (son başarı/hata) da yazmaz.**

## İzin sınıfları ve kapılar
| Sınıf | Otomatik taslak | Elle taslak | Kaynak görseli | Otomatik yayın (opt-in) |
|---|---|---|---|---|
| owned (BiletFeed verisi) | ✓ | ✓ | ✓ | ✓ |
| licensed | ✓ | ✓ | ✓ | ✓ |
| press_release | ✓ | ✓ | ✓ | ✗ |
| facts_only | ✓ | ✓ | ✗ (marka kapağı) | ✗ |
| unverified (varsayılan) | ✗ (yalnızca sinyal) | ✓ | ✗ | ✗ |
| not_permitted | ✗ | ✗ | ✗ | ✗ |

- Kayıttaki tüm üçüncü taraf kaynaklar **unverified + kapalı**; DJ Mag **not_permitted**. Billboard, Rolling Stone, NME, Variety, MBW, DJ Mag, Mixmag, RA, EDM.com, Beatport otomatik izinli değildir. RSS erişimi yeniden yayın hakkı değildir.
- robots.txt ve kullanım koşulları bu çalışma ortamından **doğrulanamadı** (proxy). Admin değerlendirmeden kaynak açılmamalı.
- Lisans yükseltme (licensed/press_release/facts_only) ≥15 karakter gerekçe ister; `owned` yalnızca iç kaynak; değişiklik geçmişi admin kimliğiyle saklanır.
- Eski AI haberleri `unverified` sayılır (otomatik yayına giremez).

## Yayın politikası
- **Otomatik yayın varsayılan KAPALI.** Açılması için `FEED_DAILY_AUTOPUBLISH=on` **ve** production gerekir; ayrıca haber bazında: owned/licensed + olgu kontrolü temiz + kapak hakkı (marka/kendi) şartı.
- Admin "Onayla ve yayınla" / "Zamanla" = onay; `aiMetadata.approvedBy/approvedAt` kaydedilir. Reddetme silmez (`rejected` + gerekçe + `rejectedBy`).
- Zamanlanmış haber `publishedAt <= now` olunca görünür (`publishedWithImageWhere`); cron `scheduledPublished` adımı durumu `published`a çevirir.
- Önemli düzenleme `lastUpdateAt` olarak kaydedilir ve haberde "güncellendi" notu çıkar.

## AI maliyet kontrolü
- Defter: `platform_settings` → `ai_usage:feed:day:YYYY-MM-DD`, `ai_usage:feed:month:YYYY-MM` (İstanbul saati), atomik `jsonb` artışı.
- Bütçe: `FEED_AI_DAILY_BUDGET_USD` (varsayılan 1), `FEED_AI_MONTHLY_BUDGET_USD` (varsayılan 15). Her AI çağrısından önce kontrol; okunamazsa **kapalı** (fail-closed). Aşılınca öğe kuyrukta bekler.
- Fiyatlar bilinen model listesinden **tahminidir** (`FEED_AI_PRICE_INPUT_PER_M`/`FEED_AI_PRICE_OUTPUT_PER_M` ile ezilebilir); gerçek fatura sağlayıcı panelindedir.
- Ön filtre: kapsam dışı öğe AI'a gitmez; uydurma riskini artıran uzun metin isteği kaldırıldı (maks. 1500 token).

## Cron (`/api/cron/feed-discovery` → günlük otomasyon)
Kira kilidi `platform_settings:feed_lock:daily` (eşzamanlı ikinci çalışma atlanır), keşif 80 sn son tarihli, işleme en fazla 15 öğe / 140 sn, bütçe kapısı, 7 günden eski takılı kuyruk kapatılır. DB yazmaları yeniden denenmez (P2024/P1017 politikası).

## Admin
- `/admin/feed/kaynaklar` (feed.view / işlemler feed.manage): kaynak tablosu + istatistik, izin/etkinlik düzenleme, test/dry-run/kuyruğa al, hatalar, kaynak ekleme, AI bütçe + 14 günlük defter, otomatik yayın durumu.
- `/admin/feed`: izin/olgu/kapak hakkı rozetleri, Onayla ve yayınla, Zamanla, Reddet, Alternatif başlık (kaynakta olmayan bilgi içerenler elenir), Olgu-temelli taslak (sinyal öğeleri için).

## İlişkiler, video, SEO, sosyal
- Sanatçı eşleşmesi yalnızca **tam ve tekil** ad eşleşmesiyle bağlanır; belirsiz adlar öneri olarak kalır. Etkinlik ilişkisi kaynak etkinlikten gelir, diğerleri öneri. Sanatçı ve etkinlik sayfalarında "İlgili haberler". GÖREV 06 olmadan çalışır.
- Video: yalnızca YouTube (youtube-nocookie), Vimeo (dnt), Spotify gömme veya kendi barındırılan dosya; indirme/yeniden yükleme yok; iframe sandbox.
- SEO: NewsArticle (yazar = Organization, sahte yazar yok), VideoObject (uploadDate uydurulmaz), canonical, sitemap yalnızca görünür haberler; taslak/zamanlanmış haber indekslenmez.
- Sosyal: `lib/feed/social.ts` yalnızca **taslak metin** üretir (`status: 'draft_only'`); gerçek paylaşım yok (ROADMAP).

## Entegrasyon testi
```bash
DB_INTEGRATION_URL=postgresql://postgres:postgres@localhost:5432/<yerel_db> DATABASE_URL=$DB_INTEGRATION_URL npx vitest run lib/services/feed-engine.integration.test.ts
```
