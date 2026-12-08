# GÖREV 07.3 + 08.1 — Release'ler, editoryal kurtarma hazırlığı ve çalışma zamanı performansı

Tarih: 2026-12-08

## 1. Production release'leri

Release'ler sırayla, ayrı ayrı ve fast-forward ile yapıldı. Force-push yok, migration yok.

| Sıra | Commit | Deployment | İçerik |
|---|---|---|---|
| 1 | `d3b3f29` | `dpl_G1kR7HSWPUH32RLzcf1j8bkzeG85` | Arama görünürlük hotfix'i (feed kapısında OR ezilmesi) |
| 2 | `f0c5538` | `dpl_CkGD8d7F2Mon1aGzdJ7ySupfVseD` | GÖREV 07.2 editoryal merkez + herkese açık önbellek tazeleme + gizli habere etkileşim engeli |
| 3 | `dc465d4` | `dpl_87X6vDVWSorrpnXVMc2wZXsLH64S` | SSRF / DNS sabitleme (IP literal doğrulaması, scraper HTML ve kapak aynası güvenli yolda) |
| 4 | `9866989` | `dpl_5oTJeabn1X9wMxXvMVs4bCoRVVbd` | GÖREV 08 (mobil, SEO, performans) |

Her release'ten sonra:
- Yüzey kontrolleri: `/`, `/feed`, haber detayı, `/etkinlikler`, arama, `/giris`, manifest, favicon, sitemap, robots, `/api/health`, `/api/health/ready`. Hepsi 200.
- Arama sızıntı denetimi: 190 tekil arama sonucu, herkese açık listede olmayan **0**. Hotfix öncesinde 62'ydi.
- Kurtarma API'si oturumsuz isteği 403 ile reddediyor.
- SSRF sonrası 30 dakika içinde runtime hatası yok.

**Rollback hedefi:**
- Güncel hedef: `dpl_87X6vDVWSorrpnXVMc2wZXsLH64S` (`dc465d4`, SSRF, 08 öncesi).
- Bir önceki güvenli hedef: `dpl_CkGD8d7F2Mon1aGzdJ7ySupfVseD`.
- Hotfix öncesi deployment'lara (`dpl_5PT6…`) dönülmemeli, çünkü arama sızıntısı içeriyorlar. Gerekirse güvenli koddan yeniden deploy edilmeli.

**Bayraklar:** `FEED_DAILY_AUTOPUBLISH=off` ve AI taslakları kapalı kaldı. Yeni kaynak açılmadı. Scraper pasif (`SCRAPER_ENABLED` tanımsız).

## 2. A / B güncel durum (salt okunur)

Production herkese açık API, 07.2 deploy'undan sonra okundu:

| Grup | Benzersiz | Şu an yayında | publishedAt ve başlık rapordakiyle aynı |
|---|---|---|---|
| A (`A_2026_12_06_admin_bulk`) | 706 | 706 | 706 |
| B (`B_2026_12_07_08_cron`) | 14 | 14 | 14 |

Grup hash'i:
- `planHash` her haberin içerik parmak izine (başlık, özet, metin, kapak) ve `aiMetadata`'daki editör izlerine bağlıdır.
- `aiMetadata` herkese açık değildir ve bu ortamda production DB erişimi yoktur. Bu yüzden **bağlayıcı hash'ler buradan üretilemez**.
- Üretim yeri: admin paneli → Feed → İnceleme merkezi → grup seç → **Dry-run**. Bu adım salt okunurdur ve grup başına ayrı hash verir.
- Uygulama için gereken onay ifadesi: `YAYINDAN KALDIR VE INCELEMEYE AL`.

## 3. C grubu ve Storage

- C incelemesi: `docs/reports/feed-c-grubu-inceleme-2026-12-08.md`
- Storage planı: `docs/reports/feed-storage-plani-2026-12-08.md`

## 4. GÖREV 08.1 (dal `feat/gorev-08-1-runtime-performance`, Preview `dpl_355osqmvqw57RbTJwbK7ikPfWwPY`, production'a ALINMADI)

| Değişiklik | Ölçüm |
|---|---|
| Firebase Auth SDK tembel yükleme (`lib/firebase/lazy-auth.ts`); Storage SDK yalnızca yükleme ekranlarında | Ana sayfa ilk JS'inden ~40 KiB gzip çıktı |
| Dil sözlüğü ayrımı (TR statik; EN/DE/RU `next/dynamic`) | ~22 KiB gzip. TR'de de/ru sözlüğü artık indirilmiyor |
| Inter preload kapatıldı (Geist TR/DE/RU glifleri tam) | Preload edilen font sayısı 4 → 1; ilk yükte ~152 KB daha az |
| Upstash: eski istemci kaldırıldı; davetiye ve subdomain `getRedisClient()` kullanıyor | Soğuk başlatma uyarısı biter. Davetiye yayını production'da çalışır hale gelir (önceden her zaman hata veriyordu) |

**JS ölçümü (aynı yöntem, `npm run perf:budget`, gzip):**

| Sayfa | Önce | Sonra | Değişim |
|---|---|---|---|
| Ana sayfa | 279 KiB | 217 KiB | −%22,2 |
| Etkinlik detay | 274 KiB | 212 KiB | −%22,6 |
| Feed | 273 KiB | 211 KiB | −%22,7 |
| Feed detay | 272 KiB | 210 KiB | −%22,8 |
| Etkinlikler | 274 KiB | 212 KiB | −%22,6 |

**Gerçek tarayıcı aktarımı** (Playwright, ilk yükte indirilen JS, TR):
- Ana sayfa: 297 → 235 KiB
- /feed: 308 → 246 KiB
- /etkinlikler: 309 → 247 KiB

Not: Firebase SDK yapılandırıldığı ortamda mount'tan sonra ayrı bir chunk olarak (~40 KiB) yine yüklenir. Kazanç ilk ve kritik yükte ölçülüyor.

**Lighthouse laboratuvarı:**
- Koşullar: mobil, 3 çalıştırmanın medyanı, aynı makinede yerel prod build'ler, izole DB, 08 → 08.1.
- TBT laboratuvar ölçümüdür, **INP değildir**.

| Sayfa | Perf | LCP | TBT | Bayt |
|---|---|---|---|---|
| Ana sayfa | 78 → 86 | 4,22 → 3,34 sn | 238 → 181 ms | 720 → 510 KiB |
| /feed | 81 → 89 | 4,82 → 3,42 sn | 143 → 155 ms | 730 → 521 KiB |
| /etkinlikler | 79 → 86 | 4,52 → 3,46 sn | 283 → 215 ms | 731 → 522 KiB |

/feed'deki TBT farkı gürültü aralığında. Preview'da Lighthouse çalıştırılamadı: Chrome, ajan proxy'si üzerinden `*.vercel.app` için ara sayfa gösterdi ve TLS doğrulaması kapatılmadı.

**Production 08 sonrası** (mobil, 3 geçerli çalıştırmanın medyanı):

| Sayfa | Perf | LCP | TBT | CLS |
|---|---|---|---|---|
| Ana sayfa | 90 | 2,86 sn | 272 ms | 0 |
| /feed | 76 | 4,39 sn | 368 ms | 0 |
| Haber detayı | 81 | 4,21 sn | 287 ms | 0 |
| /etkinlikler | 90 | 2,45 sn | 270 ms | 0 |

**Saha verisi:** Speed Insights ve Search Console bu turda okunmadı (erişim yok). Saha CWV ve INP bilinmiyor.

## 5. Auth regresyonu — durum

- Değişiklik yalnızca import mekanizmasıdır. Provider diff'i: statik importlar yerine aynı imzalı dinamik sarmalayıcılar.
- Oturum doğrulaması, çıkış, `signingOut` ve `authGeneration` korumaları, A→B hesap değiştirme mantığı ve sunucu çerezleri **değişmedi**.

Testler:
- Tek yükleme ve eşzamanlılık
- Yükleme hatasından sonra yeniden deneme
- Kritik modüllere statik SDK importu eklenirse başarısız olan koruma testi

**DOĞRULANMADI (izole ortam yok):**
- Kayıt, giriş, çıkış, Google, şifre sıfırlama
- E-posta doğrulama, oturum yenileme
- Admin ve organizatör girişi, RBAC
- Biletlerim, profil, favoriler, bildirimler
- A→B hesap değiştirme

Preview production Firebase projesini kullandığı için test hesabı açmak production'a yazmak olurdu. İzole bir Firebase test projesi ve test kullanıcılarıyla bu matris çalıştırılmadan 08.1 production'a alınmamalı.

## 6. Bölge

- Fonksiyonlar fra1'de çalışır (`vercel.json`, deployment `regions`). Loglardaki `iad1` isteğin giriş noktasıdır; eski "uyumsuz bölge" varsayımı yanlıştı.
- Neon bölgesi doğrulanmadı (Neon MCP yetkisiz).
- Bölge değişikliği ve indeks migration'ı yapılmadı.
