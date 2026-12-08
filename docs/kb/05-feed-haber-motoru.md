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

## GÖREV 07.1 — Güvenlik hotfix'i (2026-12-08)

### Acil müdahale (production)
- Production'da `FEED_DAILY_AUTOPUBLISH=off` (yalnızca production hedefi; kullanıcı onaylı) oluşturuldu ve main `7835bcb` yeniden dağıtıldı (`dpl_5AtyK6GCNQ5hKGrxFYeeJoTqx6CX`). Main kodunda yalnızca tam `off` değeri günlük otomasyonun tamamını (keşif, AI, yayın, görsel aynalama) durdurur; değişken öncesinde **tanımsızdı**, yani otomatik yayın açıktı.
- **Rollback uyarısı:** bu değişkenden önce derlenen dağıtımlara (ör. `dpl_EJyt11…`, `dpl_HDSC…`, `dpl_4ccz…`) geri dönülmemeli. Vercel env değerleri dağıtım anında sabitlenir; o dağıtımlarda değişken yoktur ve otomatik yayın yeniden açılır. Yalnızca `dpl_5Aty…` ve sonrası.

### Yayın kuralları (kod)
- AI DRAFT → EDITORIAL REVIEW → APPROVED → PUBLISHED. **AI üretimi içerik hiçbir otomasyonla yayınlanamaz** (owned/licensed kaynak dahil) — `autoPublishBlockReason`.
- Otomatik yayın yalnızca `FEED_DAILY_AUTOPUBLISH` tam olarak `on` (kırpılmış, küçük harf) **ve** production iken; `off`, boş, `true`, `1` vb. kapalıdır.
- **Onay parmak izi:** zamanlama anında başlık, manşet, özet, metin, kapak, tür, kategori, etkinlik, kaynak URL/adı ve medya (tür+URL) özetlenir (`approvalFingerprint`). Düzenleme, kapak değişimi, sanatçı/etkinlik bağlantısı değişirse veya zamanı gelen cron adımında parmak izi tutmazsa haber `review`'a döner, onay alanları silinir, `approvalRevokedAt/Reason` yazılır.
- Zamanlanmış haber herkese açık sorgularda yalnızca `approvedBy` **ve** `approvalFingerprint` varken görünür (`publishedWithImageWhere`).
- İstemciden gelen `aiMetadata` onay/zamanlama/hak/olgu alanlarını yazamaz (`mergeClientMeta`, `SERVER_ONLY_META_KEYS`); `status=scheduled` PATCH ile ayarlanamaz, yalnızca "Zamanla" eylemiyle.

### Hak matrisi
Altı izin sınıfı korunur; ek olarak ayrı haklar: otomatik erişim (`autoFetch`), metadata, tam metin, AI işleme, özgün haber, görsel, video embed, ticari kullanım, yayın, saklama süresi (`retentionDays`).
- `owned` tüm haklara sahiptir; `not_permitted` hiçbirine; diğer sınıflar **varsayılan olarak hiçbir hak taşımaz**.
- Kapılar: `canFetch` = etkin + autoFetch + metadata · `canAutoDraft` = sınıf ∈ {owned, licensed, press_release, facts_only} + autoFetch + aiProcessing + originalArticle · `canManualDraft` = sınıf ≠ not_permitted + aiProcessing + originalArticle · `canUseSourceImage` = imageUse · `canAutoPublish` = (owned|licensed) + publish (AI içeriği yine de otomatik yayınlanmaz).
- `facts_only` artık kendiliğinden otomatik erişim değildir. Basın bülteni görselleri yalnızca `imageUse` açıkça verilmişse.
- Hak açmak ≥15 karakter gerekçe ister, `history`'ye admin kimliğiyle yazılır. `unverified` kaynağa autoFetch/görsel/yayın hakkı verilemez. İzin sınıfı düşürülünce açık haklar silinir.
- Kuyruk öğesi kuyruğa alındığı andaki hakları taşır (`aiAnalysis.rights`); haberde `aiMetadata.sourceRights`.

### AI maliyeti
- Günlük $1 / aylık $15 tavan (env ile değiştirilebilir; **kullanıcı onayı olmadan artırılmaz**).
- **Atomik rezervasyon:** her çağrıdan önce tahmini üst maliyet (girdi ≈ karakter/3 token, çıktı = maxTokens) günlük ve aylık anahtarlara koşullu `INSERT … ON CONFLICT DO UPDATE … WHERE maliyet+tahmin ≤ limit` ile yazılır. Yer yoksa çağrı yapılmaz. Tek SQL ifadesi, uzun transaction yok.
- Başarılı çağrı: gerçek token maliyetine göre fark düzeltilir. Başarısız / yanıtı kaybolan çağrı: tahmin defterde kalır, `usageUnknown` artar. Defter okunamaz/yazılamazsa çağrı yapılmaz.
- Maliyetler sağlayıcı token sayılarından hesaplanan **tahmini** liste fiyatlarıdır; gerçek fatura sağlayıcı panelindedir.
- Admin elle AI (taslak, alternatif başlık, yeniden oluşturma, brief'ten makale) aynı bütçeye tabidir (`usageScope: 'feed'`).

### Cron ve kuyruk
- Zamanlanmış cron'da AI adımları (taslak + AI tekrar eleme) **varsayılan pasif**; yalnızca `FEED_DAILY_AI_DRAFTS=on` ile veya admin "günlük otomasyon"u elle başlatınca. Kapalıyken keşif, kuyruk, onaylı zamanlanmış yayın ve sezgisel tekrar eleme sürer.
- Kuyruk öğesi atomik sahiplenilir (`updateMany status=pending`), en fazla 2 deneme; bütçe reddi deneme sayılmaz. 15 dk'dan uzun `processing` kalan öğe koşullu (updatedAt) kurtarılır: hakkı varsa `pending`, yoksa `failed`.
- BiletFeed iç etkinlikleri: yalnızca son 7 günde oluşturulmuş, haberi yazılmamış ve kuyruğa hiç alınmamış etkinlikler aday olur (aynı etkinlik için günlük tekrar haber yok). Anlamlı gelişme (iptal/erteleme/yeni seans) editörün elle açacağı güncellemedir.
- Kaynak bilgisi yetersizse (özet < ~25 kelime) otomatik AI taslağı yok; öğe sinyal olarak editöre kalır.

### Yazım standardı ve prompt injection
- Uzunluk doğrulanmış olgu miktarını izler; asgari H2/paragraf/kelime yok. Fiyat, mekân, tarih, kapasite, satış durumu eklenmez. Yorum "Editör yorumu:" ile olgudan ayrılır.
- Kaynak başlık/özet/URL ve editör notu `<<<KAYNAK_VERISI>>>` ayraçlarıyla sarılır; ayraç taklidi, kontrol karakterleri, script/iframe etiketleri temizlenir; sistem istemi bu verideki talimatlara uyulmayacağını söyler.

### Olgu kontrolü — kapsam ve sınırlar
Yakalanan: kaynakta olmayan rakam, alıntı, 12+ kelimelik birebir dizi, söylenti dili, ay adı, fiyat ifadesi, il adı, satış/kapasite durumu.
Yakalanmayan: anlamsal yanlışlık (doğru rakam yanlış bağlamda), sanatçı/etkinlik/mekân doğruluğu, bağlantı doğruluğu, yakın parafraz/çeviri kopyası. **12 kelime kontrolü telif garantisi değildir.** Uyarısız sonuç "doğrulandı" anlamına gelmez.

### Kaynak URL güvenliği
- RSS: `fetchPublicText` — yalnızca https, kimlik bilgisiz URL, DNS çözümlemesi dahil iç ağ/localhost/metadata reddi, her yönlendirmede yeniden doğrulama (en fazla 3), akışta 2 MB sınırı, 10 sn, içerik türü kontrolü. DOCTYPE/ENTITY içeren XML reddedilir; ayrıştırıcı varlık genişletmez.
- Öğe bağlantıları yalnızca http(s), kimlik bilgisiz, iç ağ olmayan. Özel kaynak eklemede IP, iç ağ, standart dışı port, kimlik bilgisi reddedilir.
- Bilinen sınır: DNS kontrolü ile bağlantı arasındaki kısa pencere (DNS rebinding) özel dispatcher olmadan tamamen kapatılamaz.
- Gövde React düğümleriyle render edilir (ham HTML yok); embed yalnızca izin listesi (youtube-nocookie, Vimeo, Spotify), sandbox'lı iframe.

### Görseller
- Kaynak görseli (og:image) yalnızca `imageUse` hakkıyla aynalanır; aksi halde BiletFeed marka kapağı. Admin'in elle girdiği kapak `coverRights: editor_asserted` olarak işaretlenir.
- Mevcut 720 haberin 358'inde marka kapağı olmayan, büyük olasılıkla aynalanmış üçüncü taraf görseli var (bkz. `docs/reports/feed-icerik-incelemesi-2026-12-08.md`). Firebase dosyası silinmeden önce başka kayıtların referansı kontrol edilmeli.

### Mevcut içerik incelemesi
`docs/reports/feed-icerik-incelemesi-2026-12-08.md` + `.csv` (720 haber, salt okunur; yalnızca öneri).

### Production doğrulama sorguları (Neon erişimi gelince, salt okunur)
```sql
-- Onay kanıtı olmadan yayındaki AI haberleri
SELECT count(*) FROM feed_posts WHERE status='published' AND deleted_at IS NULL
  AND ai_provider IS NOT NULL AND (ai_metadata->>'approvedBy') IS NULL;
-- Kapak kaynağı dağılımı
SELECT ai_metadata->>'coverSource' AS src, count(*) FROM feed_posts WHERE status='published' GROUP BY 1;
```

## GÖREV 07.2 — Editoryal kurtarma (2026-12-08)

- Manifest: `lib/feed/recovery/manifest-2026-12-08.json` (720 ID, grup + sınıf + gerekçe + bayrak). Karar kuralları: `lib/feed/recovery/plan.ts` (`classifyRecoveryRow`).
- Servis: `lib/services/feed-recovery.ts` — `planEditorialRecovery(reportId, group?)` salt okunur; `applyEditorialRecovery` planHash + onay ifadesi (`YAYINDAN KALDIR VE INCELEMEYE AL`), parti 50 (≤100), 200 sn bütçe, satır bazlı iyimser kilit, Preview'da yazım engelli; `decideRecoveredPost` (yeniden yayın / arşiv / not).
- API: `GET/POST /api/admin/feed/recovery` (`feed.view` / `feed.manage`); her parti sonrası `/feed`, `/`, `/sitemap.xml`, `/feed/{slug}` revalidate.
- Admin: `/admin/feed` üstünde inceleme merkezi; `/api/admin/feed` filtreleri `review`, `origin`, `source`, `categoryId`, `from`, `to`, `skip`.
- Kayıtlar `aiMetadata` içinde: `recovery` (önceki durum, tarih, hash, batch, kim), `editorialReview` (sınıf, kontrol listesi, doğrulama), `editorialHistory` (≤30). Bunlar herkese açık yanıtlarda gösterilmez (`SERVER_ONLY_META_KEYS`).
- Metin/kapak düzenlemeleri `lastEditedAt/lastEditedBy` ile damgalanır (eşzamanlı editör tespiti).
- Herkese açık kapı: `publishedWithImageWhere` üst düzey OR/AND **içermemeli** (çağıranlar kendi OR'larını ekliyor) — `lib/services/feed-visibility.test.ts`.
- Entegrasyon testi: `lib/services/feed-recovery.integration.test.ts` (11 test).
- SSRF/DNS rebinding: `docs/security/ssrf-dns-pinning.md` (dal `fix/gorev-07-2-ssrf-dns-pinning`).

## GÖREV 07.3 — Release ve kalan editoryal işler (2026-12-08)
- Production'da: arama/kategori/ilgili haber sorgularında durum kısıtı düzeltildi; admin değişikliklerinde `revalidatePublicFeedSurfaces` (sitemap, /feed, /, detay); gizli habere yeni etkileşim eklenmez.
- A/B (720) hâlâ yayında. Uygulama: admin → Feed → İnceleme merkezi → grup → Dry-run → hash + `YAYINDAN KALDIR VE INCELEMEYE AL`. Kod release'i toplu değişiklik onayı değildir.
- C (548): `docs/reports/feed-c-grubu-inceleme-2026-12-08.md` (otomatik sinyal; fact-check değil). D (1076, Tem–Eyl) incelenmedi.
- Storage: kurallar/ACL kapalı; tek erişim token'lı URL ve `/_next/image`. Plan: `docs/reports/feed-storage-plani-2026-12-08.md`.

## GÖREV 08.2 — Grup C işlem grubu ve SSRF logu (2026-12-08, release adayında)
- Gruplar: A `A_2026_12_06_admin_bulk` (706), B `B_2026_12_07_08_cron` (14), C `C_2026_12_06_admin_bulk_previous` (548, `lib/feed/recovery/manifest-2026-12-06-c.json`, sınıf `UNREVIEWED_BULK`). Manifestler `lib/services/feed-recovery.ts`'de kayıtlı; gruplar arası ID çakışması yüklemede reddedilir. C manifestinde başlık anlık görüntüsü yok (`title: ''`), başlık karşılaştırması atlanır; yayın tarihi ve editör izi kontrolleri geçerli.
- Her grup ayrı dry-run + plan hash'i + yazılı onay ifadesiyle, ayrı uygulanır; audit kaydında grup ve işlemi yapan bulunur. Hard-delete yok.
- SSRF: `lib/security/ssrf-log.ts` — `event: 'ssrf_guard'` tek satır JSON (URL/query/token yok), `neden|host|politika` başına dakikada 1. Çağıranlar `log: { sourceId, context }` verir (RSS `sourceId` = kaynak adı).
- Rapor: `docs/reports/gorev-07-4-08-2-auth-release-2026-12-08.md` §10–§12.
