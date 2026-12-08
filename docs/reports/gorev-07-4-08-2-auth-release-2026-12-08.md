# GÖREV 07.4 & 08.2 — EventJoy hotfix, Auth Emulator, auth release doğrulaması (2026-12-08)

Durum: **GÖREV 08.2 production release adayı hazır, production'a ALINMADI** — ayrı nihai onay bekliyor. Toplu haber işlemleri (A/B/C) ve Storage işlemleri yapılmadı.

## 1. EventJoy bağımsız hotfix
- Dal `fix/eventjoy-upstash-client` (main'den) → main `14f0585` (fast-forward). Migration yok; Firebase Auth/font/i18n değişikliği dahil değil.
- Kök neden: `lib/redis.ts` modül düzeyi `redis` istemcisi yalnızca `KV_REST_API_*` okuyordu; projede `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` tanımlı (Production+Preview; adlar Vercel'de doğrulandı, değerler okunmadı). Davetiye kaydı merkezi `getRedisClient()`'a taşındı.
- Korunanlar: `eventjoy:invite:<token>`, TTL 31536000 sn, eski kayıtların okunması, `subdomain:*` anahtarları, rate limit, scanner oturumu reddi, production'da Redis yokken fail-closed.
- Ek güvenlik: davet token'ı herkese açık link olduğundan başkasının davetiyesinin üzerine yazılabiliyordu → sunucu tarafı `ownerUid`; yeni token `SET NX`; Redis çağrılarında 4 sn zaman aşımı; token biçim doğrulaması.
- Testler: 16 (oluşturma, görüntüleme, yayın, geçersiz/süresi dolmuş token, yetkisiz erişim, bağlantı hatası, eksik env, timeout, eski kayıt, subdomain, eşzamanlılık) — **mock Redis**; production Redis'e yazılmadı.
- Gerçek bağlantı: production loglarında Upstash "url/token missing" uyarısı son 6 saatte yalnızca eski deployment'larda; hotfix deployment'ında yok. Uçtan uca davetiye yayını production'da denenmedi (EventJoy `NEXT_PUBLIC_ENABLE_EVENTJOY` ile kapalı; gerçek veri yazılmaz).

## 2. Production commit / deployment
- Production: `14f0585`, `dpl_C2xrJWfaXceFsNru342fewTp36VH` (READY).
- Güvenli rollback hedefi: `dpl_5oTJeabn1X9wMxXvMVs4bCoRVVbd` (`9866989`, GÖREV 08).

## 3. Firebase Auth Emulator kurulumu
- Demo proje `demo-biletfeed-auth` (buluta bağlanmaz, ücretsiz). `firebase/firebase.emulator.json`, `lib/firebase/emulator.ts`, `scripts/auth-e2e/{e2e.env.sh,preflight.ts,run.ts,perf-js.ts,i18n-check.ts}`, rehber `docs/testing/auth-emulator.md`.
- Yapı: Auth Emulator (127.0.0.1:9099) + yerel PostgreSQL 16 + Playwright (Chromium), `next build` + `next start` ile production derlemesi.
- Production Firebase yapılandırması, kullanıcıları, servis hesabı kullanılmadı; yeni Firebase projesi açılmadı.

## 4. İzole test ortamı güvenliği
- `assertNoEmulatorOnVercel` (`next.config.ts`): `VERCEL_ENV` tanımlı bir build'de emulator değişkeni varsa build durur. İstemci ve Admin SDK yalnızca `demo-` önekli proje ID'sinde emulator'a bağlanır.
- Emulator token'ı (`alg: none`) production'da kabul edilemez: sunucu doğrulaması `accounts:lookup` ile gerçek Google uç noktasında yapılır; emulator host'u Production/Preview env'ine eklenmedi.
- Preflight (fail-closed): demo proje ID, yerel emulator host, yerel PostgreSQL, production DB URL yok, production Firebase kimliği yok, Storage demo bucket, e-posta/push kapalı, ödeme sağlayıcıları mock, AI kapalı. Biri sağlanmazsa test başlamaz.

## 5. Authentication regresyon matrisi
Baseline = production `main` + yalnızca emulator bağlantısı (port 3201). 08.2 = `feat/gorev-08-1-runtime-performance` (08.1 + 08.2 düzeltmeleri, port 3202). Aynı betik, aynı senaryolar. EMULATOR_LIMIT: gerçek e-posta teslimi, Google/Apple OAuth, RS256 token imzası, alt alan çerezi — §7'de gerçek sağlayıcıya ayrıldı; buradaki sonuçlar gerçek sağlayıcı doğrulaması değildir.

| # | Senaryo | Baseline | 08.2 | Not (08.2) |
|---|---|---|---|---|
| 1 | Yeni kullanıcı kaydı | PASS | **PASS** | Firebase hesabı + DB ROLE_USER + oturum; doğrulama e-postası isteği: 1 (emulator) |
| 2 | E-posta ve şifreyle giriş | PASS | **PASS** | session çerezi + /api/auth/me doğru kullanıcı |
| 3 | Hatalı şifre | PASS | **PASS** | hata mesajı gösterildi, oturum oluşmadı |
| 4 | Çıkış | PASS | **PASS** | session/panel_session silindi, Firebase oturumu kapalı, yenilemede geri gelmiyor |
| 5 | E-posta doğrulaması (doğrulanmamış hesap → mevcut DB hesabına bağlanma engeli) | PASS | **PASS** | doğrulanmamışken oturum reddedildi (EMAIL_NOT_VERIFIED), doğrulamadan sonra kabul edildi. Gerçek e-posta teslimi EMULATOR_LIMIT |
| 6 | Şifre sıfırlama | PASS | **PASS** | sıfırlama isteği → kod → eski şifre reddedildi, yeni şifre çalıştı. Gerçek e-posta teslimi EMULATOR_LIMIT |
| 7 | Session cookie oluşturma (öznitelikler) | PASS | **PASS** | httpOnly, Secure, SameSite=Lax, path=/, ~5 gün; panel_session birlikte yazıldı |
| 8 | Session yenileme | PASS | **PASS** | /api/auth/me çerezi kayan süreyle yeniledi |
| 9 | Session expiration / sahte çerez | PASS | **PASS** | süresi dolmuş ve imzası bozuk çerez reddedildi; korumalı sayfa girişe yönlendirdi |
| 10 | Token revocation davranışı (hesap devre dışı) | PASS | **PASS** | devre dışı hesapla yeni giriş reddedildi; MEVCUT sunucu oturumu süresi dolana kadar geçerli kalıyor (HMAC çerez, Firebase iptali kontrol edilmiyor — tasarım; iki implemen |
| 11 | Admin girişi | PASS | **PASS** | admin paneli açıldı; admin API 200 |
| 12 | Organizatör girişi (panel) | PASS | **PASS** | panel açıldı, kendi organizatör adı görünüyor |
| 13 | Normal kullanıcı girişi | PASS | **PASS** | rol ROLE_USER |
| 14 | Yetkisiz admin erişimi | PASS | **PASS** | normal kullanıcı /admin'den yönlendirildi, admin API 403 |
| 15 | Yetkisiz organizatör erişimi | PASS | **PASS** | organizatör verisi görünmedi; organizatör API 403 |
| 16 | Korunan API erişimi | PASS | **PASS** | anonim 401/401/403, oturumlu 200/200 |
| 17 | Sayfa yenileme | PASS | **PASS** | yenilemeden sonra oturum ve profil korunuyor |
| 18 | Yeni sekmede oturum | PASS | **PASS** | yeni sekme oturumu paylaşıyor |
| 19 | İki sekmede çıkış senkronizasyonu | PASS | **PASS** | ikinci sekme odaklanınca kullanıcı verisini temizledi; korumalı sayfa girişe yönlendi |
| 20 | Kullanıcı hesabı değiştirme (aynı sekme) | PASS | **PASS** | U2 oturumu; U1 biletleri/e-postası görünmüyor |
| 21 | Favoriler (veri izolasyonu) | PASS | **PASS** | U1 favorisini görüyor, U2 görmüyor |
| 22 | Biletlerim (veri izolasyonu) | PASS | **PASS** | U1 biletini görüyor, U2 görmüyor |
| 23 | Kullanıcı profili | PASS | **PASS** | profil kendi ad/e-postasını gösteriyor |
| 24 | Lazy Auth SDK yükleme hatası | NOT_APPLICABLE | **PASS** | SDK chunk'ı engellendi; sayfa çalışmaya devam etti, yakalanmamış hata yok; SDK kendiliğinden yeniden yüklendi (2 istek) |
| 25 | Lazy Auth SDK yeniden deneme | NOT_APPLICABLE | **PASS** | ilk yükleme başarısız, giriş denemesinde yeniden yüklendi (2 istek) ve oturum kuruldu (sayfa yenilemeden) |
| 26 | Eşzamanlı SDK yükleme | NOT_APPLICABLE | **PASS** | 1 Firebase chunk'ı; her belgede en fazla 1 kez indirildi (toplam ağ isteği 1, önbellek kapalıyken sayfa geçişleri dahil) |
| 27 | Yavaş bağlantı | PASS | **PASS** | 400 kbps + 400 ms gecikmede giriş 18.1 sn'de tamamlandı |
| 28 | İlk boyamada auth durumu | PASS | **PASS** | SSR HTML'de giriş bağlantısı: yok; profil menüsü DOMContentLoaded'dan 300 ms sonra |
| 29 | Hydration | PASS | **PASS** | tüm senaryolarda hydration hatası yok (612 toplam konsol hatası) |
| 30 | Kullanıcı verilerinin cache izolasyonu (kullanıcılar arası) | FAIL / tekrar: PASS | **PASS** | aynı tarayıcıda U1 çıkış → U2 giriş: U2 hiçbir sayfada U1 verisi görmedi; /biletlerim cache-control "private, no-cache, no-store, max-age=0, must-revalidate"; /api/auth/m |
| 31 | KRİTİK hesap değiştirme — admin → normal (aynı sekme) | PASS | **PASS** | admin→u1: çıkış sonrası {"session":false,"panel":false,"idb":0,"me":401,"storageHasA":false}; B=doğru, sızıntı=0, adminAPI=403, url=/giris |
| 32 | KRİTİK hesap değiştirme — organizatör → normal (aynı sekme) | PASS | **PASS** | org→u2: çıkış sonrası {"session":false,"panel":false,"idb":0,"me":401,"storageHasA":false}; B=doğru, sızıntı=0, adminAPI=403, url=/organizator-panel/kurulum |
| 33 | KRİTİK hesap değiştirme — admin → organizatör (aynı sekme) | PASS | **PASS** | admin→org: çıkış sonrası {"session":false,"panel":false,"idb":0,"me":401,"storageHasA":false}; B=doğru, sızıntı=0, adminAPI=403, url=/giris |
| 34 | KRİTİK hesap değiştirme — iki sekme (A paneli açık sekmede B girişi) | PASS | **PASS** | A paneli sekme2'de açıktı=true; B girişinden sonra sekme2 admin API=403, me=B, yenileme sonrası yol=/giris, A e-postası=false |
| 35 | Çıkış sonrası cihazda kalan kullanıcı verisi (local/sessionStorage) | — / tekrar: FAIL | **PASS** | çıkıştan sonra kullanıcıya bağlı anahtar kalmadı |
| 36 | Anonim ziyaretçide Auth SDK indirilmez; giriş yine çalışır | — | **PASS** | anonim 3 sayfada SDK isteği=0, başlıkta giriş bağlantısı var; giriş formu SDK'yı yükledi (1 istek) ve oturum kuruldu |
| 37 | Anonim sekme, başka sekmedeki girişi görünür olunca algılar | — | **PASS** | A sekmesi görünür olunca sunucu oturumunu algıladı, SDK yüklendi ve profil menüsü göründü |

Özet — **Baseline: 30 PASS, 3 NOT_APPLICABLE (24–26, SDK statik); tekrar koşumunda 35 FAIL. 08.2: 37/37 PASS.**
- **Production'da mevcut bulgu (35):** çıkıştan sonra `bf-notification-prefs:<uid>` cihazda kalıyordu → 08.2'de çıkışta siliniyor. `bf-user-profile:<uid>` yalnızca yerelde tutulan profil olduğundan silinmedi (veri kaybı); sunucuya taşınması ROADMAP'te.
- **30 (baseline ilk koşumda FAIL, tekrarında PASS — tutarsız):** önbellek izolasyonu kesinleştirmek için 08.2'de oturum uçlarına (`/api/auth/me`, `/api/auth/panel-me`) `Cache-Control: private, no-store` eklendi; 08.2'de PASS.
- **24 (08.2'de bulunup düzeltildi):** SDK chunk'ı yüklenemezse "Loading chunk failed" yakalanmıyor ve auth yüklenir durumda kalıyordu → hata yakalama + 2/4/8 sn geri çekilmeli 3 deneme; `lazy-auth` içinde tek iç yeniden deneme (600 ms).
- **10 (tasarım, iki tarafta aynı):** devre dışı bırakılan hesabın mevcut sunucu oturumu süresi dolana kadar geçerli (HMAC çerez, Firebase iptali kontrol edilmiyor) → ROADMAP P2.
- 14, 20 ve 24'ün 08.2'deki ara FAIL'leri test düzeneğindendi (yönlendirme yarışı; anonim kapı sonrası senaryonun oturumlu kullanıcıda kurulması gerekti); düzeltilip yeniden koşuldu.

## 6. Kritik hesap değiştirme
Senaryolar 20, 31–34 (+ 19, 30, 35): admin→kullanıcı, organizatör→kullanıcı, admin→organizatör (aynı sekme) ve iki sekme (A'nın paneli açık sekmede B girişi). Her birinde çıkıştan sonra ölçüldü: `session`=yok, `panel_session`=yok, Firebase IndexedDB kullanıcı kaydı=0, `/api/auth/me`=401, A'ya ait local/sessionStorage anahtarı=yok; B girişinden sonra B doğru, A verisi/e-postası görünmüyor, B'de admin API=403 (rol aktarılmıyor), açık kalan A sekmesi yenilemede girişe dönüyor. **Baseline ve 08.2'de PASS.** 08.1 "yalnızca import değişikliği" diye kabul edilmedi: kod yolları (SDK kapısı, çıkış temizliği, yeniden deneme) bu senaryolarla doğrulandı.

## 7. Gerçek Firebase staging gereksinimleri

Emulator ile doğrulanamayan ve **gerçek sağlayıcı gerektiren** senaryolar:

| # | Senaryo | Neden emulator yetmez |
|---|---|---|
| S1 | Google ile giriş (popup + redirect, mobil Safari/Chrome) | Emulator gerçek Google OAuth ekranı ve üçüncü taraf çerez kısıtlarını üretmez |
| S2 | Apple ile giriş (web + iOS Capacitor) | Apple Services ID / dönüş URL'si, native eklenti |
| S1/S2 notu | **Web'de `isCapacitor()` true dönüyor** (`@capacitor/core` web sayfasında da `window.Capacitor` tanımlıyor; production'da da). Google/Apple web girişi bu yüzden Capacitor eklentisinin web uygulamasından geçiyor ve popup engellenirse redirect yedeğine düşmüyor olabilir | Emulator OAuth doğrulamaz; davranış değiştirilmedi, S1/S2'de özellikle popup engelli tarayıcıda test edilmeli |
| S3 | Doğrulama ve şifre sıfırlama e-postasının gerçek teslimi + bağlantının çalışması | Emulator e-posta göndermez (kod REST'ten alınır) |
| S4 | Gerçek ID token (RS256) ile `accounts:lookup` ve `NEXTAUTH_SECRET` HMAC oturumu | Emulator token'ı imzasızdır (`alg: none`) |
| S5 | `.biletfeed.com` alt alanlarında çerez paylaşımı (site ↔ panel ↔ admin ↔ giris) ve HTTPS `Secure` | Yerel ortam tek host, `getCookieDomain` tanımsız |
| S6 | Authorized domains / API anahtarı kısıtları, App Check (varsa), kota | Proje yapılandırması |
| S7 | Hesap değiştirme (admin → kullanıcı, iki sekme) gerçek alt alanlarda | Çerez alanı farkı |
| S8 | iOS uygulamaları (`com.biletfeed.app`, `com.biletfeed.giris`) oturum açma | Native |

**Önerilen kurulum (yeni ücretli kaynak YOK; onay ve erişim kullanıcıda):**
- **DEV:** yerel + Firebase Auth Emulator (`demo-biletfeed-auth`) + yerel PostgreSQL. Bu oturumda kuruldu ve çalışıyor.
- **STAGING:** Mevcut Firebase projesinin ücretsiz (Spark/kullanım içi) kullanımı ile **ayrı bir Firebase projesi** en temiz yoldur; ancak proje açmak kullanıcının kararıdır (talimat: gereksiz proje açılmaz). Alternatif — production `biletfeed` projesinde yalnızca test hesapları (`*@biletfeed-test` gibi ayrı alan) ile **Preview** deployment'ı: Preview production DB'sini salt okunur kullandığı için giriş akışı (kullanıcı senkronu = yazma) Preview'da bilerek hata verir → gerçek uçtan uca test için Preview'a izole Neon branch'i (schema-only + sentetik veri) ve `PREVIEW_DB_ISOLATED=true` gerekir.
  - Adımlar: (1) Neon konsolunda schema-only branch (kullanıcı); (2) Vercel Preview kapsamında `DATABASE_URL` + `PREVIEW_DB_ISOLATED=true` (kullanıcı; production'a dokunulmaz); (3) Firebase Console → Authorized domains'e Preview alanı (kullanıcı); (4) test hesapları; (5) S1–S8 elle veya Playwright ile.
- **PROD:** release sonrası yalnızca duman testi (kendi hesabınızla giriş/çıkış, admin panel), test hesabı açılmaz.

Firebase ve Neon erişim bilgileri sohbette istenmedi.


## 8. Initial ve total JS (gerçek tarayıcı ölçümü)
Yerel production build, Chromium; mobil 412×915, 4× CPU yavaşlatma, 150 ms / 1,6 Mbps, önbellek kapalı; 3 koşunun medyanı. JS = sıkıştırılmış aktarım (KB). **Initial** = `load` olayına kadar, **deferred** = sonrasında (SDK dahil), **total** = ziyaret başına toplam. Baseline = production `main`; 08.2 = release adayı. SDK süresi = Firebase Auth chunk'ının indirildiği an (ms, gezinmeden itibaren); auth ready = ilk `/api/auth/me` yanıtı.

| Senaryo | Initial | Deferred | **Total** | SDK yüklendi / ms | Auth ready ms | LCP ms | TBT ms | Uzun görev ms | Etkileşim ms |
|---|---|---|---|---|---|---|---|---|---|
| Anonim home (`/`) | 342.9 → **277.7** | 6 → 0 | 348.9 → **277.7** | evet/2518.8 → hayır/— | 4057.2 → — | 4476 → 3376 | 178 → 232 | 430 → 515 | 1160 → 768 |
| Anonim feed (`/feed`) | 357.5 → **292.3** | 6 → 0 | 363.5 → **292.3** | evet/2512.4 → hayır/— | 3964.2 → — | 4432 → 3372 | 148 → 151 | 425 → 337 | 1136 → 712 |
| Anonim news (`/feed/perf-olcum-haberi`) | 336.2 → **270.9** | 6 → 0 | 342.2 → **270.9** | hayır/— → hayır/— | — → — | — → — | 0 → 0 | 0 → 0 | — → — |
| Anonim event (`/etkinlik/…`) | 338.5 → **273.3** | 6 → 0 | 344.5 → **273.3** | hayır/— → hayır/— | — → — | — → — | 0 → 0 | 0 → 0 | — → — |
| Anonim login (`/giris`) | 342.3 → **277.3** | 62 → 55.7 | 404.3 → **333** | evet/2298.3 → hayır/— | 3851.3 → — | 1412 → 960 | 177 → 110 | 277 → 260 | 1104 → 672 |
| Oturumlu home (`/`) | 342.9 → **277.7** | 6 → 50.8 | 348.9 → **328.5** | evet/2548.2 → evet/3305 | 4035.9 → 3670.9 | 4356 → 3260 | 20 → 6 | 174 → 128 | 80 → 64 |
| Oturumlu feed (`/feed`) | 363.5 → **292.3** | 0 → 50.8 | 363.5 → **343.1** | evet/2526.7 → evet/3269.1 | 4043.7 → 3642.5 | 4364 → 3264 | 0 → 0 | 0 → 0 | 56 → 64 |
| Oturumlu news (`/feed/perf-olcum-haberi`) | 336.2 → **270.9** | 6 → 56.9 | 342.2 → **327.8** | hayır/— → hayır/— | — → — | — → 936 | 0 → 0 | 0 → 0 | — → — |
| Oturumlu event (`/etkinlik/…`) | 338.5 → **273.3** | 6 → 56.9 | 344.5 → **330.1** | hayır/— → hayır/— | — → — | — → 936 | 0 → 0 | 0 → 0 | — → — |
| Admin admin (`/admin`) | 316.1 → **251.1** | 6 → 50.8 | 322.1 → **301.9** | evet/2517.1 → evet/3528.1 | 3871.9 → 3900 | 1256 → 832 | 0 → 0 | 72 → 75 | 40 → 40 |
| Organizatör organizer (`/organizator-panel`) | 305.1 → **296** | 11.2 → 0 | 316.2 → **296** | evet/2670.2 → evet/3176.8 | 3972.3 → 3555.7 | 1412 → 984 | 0 → 0 | 76 → 76 | 56 → 32 |

Yorum:
- **Anonim ziyaretçi:** SDK artık hiç indirilmiyor (önce sayfa açıldıktan ~2,5 sn sonra indiriliyordu). Toplam JS ana sayfada 348,9 → 277,7 KB (−%20), feed 363,5 → 292,3 KB (−%20), giriş sayfası 404,3 → 333 KB. Giriş formu SDK'yı yalnızca gönderimde yükler (senaryo 36 ve 25: tek iç yeniden deneme ile giriş tamamlanıyor).
- **Oturumlu ziyaretçi: maliyet ortadan kalkmadı, ertelendi.** SDK (~51 KB) yine iniyor; toplam JS 348,9 → 328,5 KB (−%6). Kazanç initial JS'te (342,9 → 277,7) ve buna bağlı LCP/FCP'de (ana sayfa LCP 4356 → 3260 ms). SDK'nın indiği an 2,5 sn'den 3,3 sn'ye kaydı, ancak sunucu oturumu kontrolü (auth ready) erken gelir (4036 → 3671 ms): sayfa kullanıcıyı SDK'yı beklemeden tanır.
- **Main thread:** anonim ana sayfada TBT 178 → 232 ms ve uzun görev toplamı 430 → 515 ms ölçüldü (3 koşu medyanı; feed'de 425 → 337). SDK çalışmadığı halde artış görüldüğünden varyans olabilir; **iyileşme iddia edilmiyor**. Etkileşim gecikmesi (başlık butonu) 1160 → 768 ms.
- Haber ve etkinlik detayında ölçüm aracı LCP olayı alamadı (iki sürümde de); bu satırlarda yalnızca JS bayt sayıları geçerlidir. Baseline'da SDK zaten ilk pakette statik (GÖREV 08.1 raporu); "SDK yüklendi" sütunu yalnızca ayrı chunk olarak indirildiği durumu gösterir.
- JS bütçesi: bkz. §13.
- Anonim kapının **ilk sürümünde hata bulundu ve düzeltildi**: `@capacitor/core` web'de de `window.Capacitor` tanımladığı için kapı her ziyaretçiyi native sanıp SDK'yı yüklüyordu (tarayıcı kesme noktasıyla doğrulandı). Artık `isNativePlatform()` kullanılıyor.
- Güvenlik: kapı yalnızca **ne zaman** yükleneceğini belirler; sunucu doğrulaması, oturum çerezi ve RBAC değişmedi. Belirsizlikte (IndexedDB/ağ hatası) SDK yüklenir. Kalıcı Firebase kullanıcısı, bekleyen OAuth dönüşü, sunucu oturumu, native/kapı/panel bağlamında hemen yüklenir; başka sekmedeki giriş sekme görünür olunca algılanır (senaryo 37).

## 9. Font ve i18n
`scripts/auth-e2e/i18n-check.ts`, haber detayı, her dil × açık/koyu tema. Font, Chrome DevTools `CSS.getPlatformFontsForNode` ile gerçekte çizen yüz olarak okundu.

| Kontrol | Baseline | 08.2 |
|---|---|---|
| `html lang` ve istemci gezinmesi sonrası dil (TR/EN/DE/RU) | doğru | doğru |
| Türkçe (ğüşıöçİ), Kiril, Almanca (Ä ß) örnek metni | 27/27 glif Geist, sistem fontuna düşüş yok | aynı |
| CLS (haber detayı) | 0 | 0 |
| Hydration hatası | 0 | 0 |
| **Tema ilk boyamada (açık tema seçili)** | **4/4 dilde koyu boyanıyor**, hydration sonrası açığa dönüyor | **doğru** |
| İndirilen sözlükler (RU sayfası) | TR+EN+DE+RU (dördü) | TR+RU |
| Cihaz dili tr→ru (aynı çerezler) | ru, gezinmede korunuyor, çerez ru | aynı |

- **Tema düzeltmesi (production'da mevcut hata):** kendi init betiğimiz çerezden doğru temayı uyguluyor, ardından `next-themes`'in satır içi betiği yalnızca localStorage'a bakıp boşsa varsayılan koyuya dönüyordu. Çerez `.biletfeed.com`'da paylaşılır, localStorage alan başınadır → özellikle `panel.`/`admin.`/`destek.` ilk ziyaretinde açık tema kullanıcısı koyu flaş görüyordu. Init betiği çerez tercihini next-themes'ten önce localStorage'a yazar.
- Sözlük ayrımı korunuyor: TR statik (sunucu ve varsayılan), diğer diller yalnızca o dilde.
- Font preload 1 (08.1); LCP gerçek tarayıcıda iyileşti (§8). Yanlış dil sözlüğü sayfada kullanılmıyor.
- Dil seçimi tasarım gereği cihaz dilinden (Accept-Language) gelir; çerez yalnızca yedek. Dil seçici yok.

## 10. A/B/C işlem hazırlığı
- **A** `A_2026_12_06_admin_bulk` (706) ve **B** `B_2026_12_07_08_cron` (14): ID listeleri değişmedi; production admin panelinde güncel dry-run → grup hash'i → açık onay ifadesi eşleşmeden uygulanmaz. **Hiçbir toplu işlem yapılmadı.**
- **C** `C_2026_12_06_admin_bulk_previous` (548) ayrı işlem grubu olarak eklendi (`lib/feed/recovery/manifest-2026-12-06-c.json`): 548 benzersiz ID, sınıf `UNREVIEWED_BULK` ("aynı toplu işlemle incelenmeden yayınlanmış" — kesin hatalı ilan edilmedi), A/B ile örtüşme 0 ve manifest yüklenirken çakışma reddedilir; dry-run'da editör kontrol listesiyle karar verilmiş, yayın tarihi değişmiş veya editör izi taşıyan haber `editor_decided`/`separate_review` olarak ayrılır ve uygulanmaz (C manifestinde başlık anlık görüntüsü olmadığından başlık karşılaştırması yapılmaz); ayrı plan hash'i; audit (grup + işlemi yapan); parti; idempotent; mevcut yeniden yayın yolu. Admin inceleme merkezinde C filtresi. Hard-delete yok. Uygulama için güncel C hash'iyle ayrı onay gerekir.

## 11. Storage planı (salt okunur; hiçbir dosyaya/token'a dokunulmadı)

Canlı ortamda herkese açık bir feed kapağı üzerinden HTTP ile ölçüldü (URL/token rapora yazılmadı):

| Erişim yolu | Sonuç |
|---|---|
| Token'lı download URL | 200/206, `cache-control: public, max-age=31536000` |
| Token'sız `firebasestorage…/o/<path>?alt=media` | 403 (kurallar kapalı) |
| Token'sız metadata | 403 |
| GCS public `storage.googleapis.com/<bucket>/<path>` | 403 (bucket herkese açık değil) |
| Yanlış token | 403 |
| `biletfeed.com/_next/image?url=<token'lı URL>` | 200, `public, max-age=31536000, must-revalidate`, Vercel görsel önbelleği |

Sonuçlar:
- **Tek erişim yolu download token'ıdır.** Token iptali URL'yi öldürür, dosyayı korur, geri alınabilir.
- **Token iptali önbellekleri temizlemez:** tarayıcı/ara önbellekler 1 yıllık `public` başlıkla kopya tutabilir; Vercel görsel optimizasyon önbelleği (`/_next/image`) ayrıca geçersiz kılınmalıdır (Vercel `invalidate_by_src_images`). ISR sayfaları zaten haber yayından kalkınca yeniden üretilir.
- **Karantina:** yeni yola kopya + orijinalin token'ının iptali. Kopyaya `firebaseStorageDownloadTokens` yazılmazsa kurallar kapalı olduğu için **herkese açık değildir**. Maliyet: 720 + 548 nesne için GCS sınıf A işlemleri ve geçici çift depolama — tutarsal olarak ihmal edilebilir düzeyde (ortalama kapak ~100–300 KB ⇒ <0,5 GB); kesin rakam Firebase faturalandırma ekranında.
- **Özel ilişki doğrulaması (BLOCKED — DB erişimi yok):** yüklemeler rastgele UUID yoluyla yapılır (`lib/firebase/admin-storage.ts`), yani aynı nesne ancak URL kopyalanarak başka kayda bağlanmış olabilir. Token iptalinden önce salt okunur olarak çalıştırılacak sorgu (yalnızca sayılar raporlanır):

```sql
-- Bir kapak URL'si (token hariç yol) 720/548 dışındaki bir kayıtta da kullanılıyor mu?
WITH c AS (SELECT id, split_part(cover_image, '?', 1) AS p FROM feed_posts WHERE id = ANY($1::uuid[]))
SELECT 'feed_posts' t, count(*) FROM feed_posts f JOIN c ON split_part(f.cover_image,'?',1)=c.p AND f.id<>c.id
UNION ALL SELECT 'events', count(*) FROM events e JOIN c ON split_part(e.cover_image,'?',1)=c.p
UNION ALL SELECT 'home_banners', count(*) FROM home_banners b JOIN c ON c.p IN (split_part(b.image_mobile,'?',1), split_part(b.image_tablet,'?',1), split_part(b.image_desktop,'?',1))
UNION ALL SELECT 'feed_ai_meta', count(*) FROM feed_posts f JOIN c ON f.ai_metadata::text LIKE '%'||c.p||'%' AND f.id<>c.id;
```
(Sütunlar `prisma/schema.prisma` ile eşleştirildi; `feed_media` ve organizatör/sanatçı görselleri de aynı kalıpla kontrol edilir.)

- Karar: **paylaşım doğrulanana kadar token iptali ve karantina YAPILMADI.** Dosya silme yok.

## 12. SSRF yapılandırılmış log
- Yeni `lib/security/ssrf-log.ts`: her reddedilen/başarısız sunucu tarafı istek için tek satır JSON `{event:'ssrf_guard', outcome, timestamp, requestId, sourceId, hostname, blockReason, redirectCount, runtimeEnv, timeoutMs, policy}`.
- Yazılmayanlar: tam URL, query string, yol, token, başlık, gövde, kullanıcı verisi. Hostname en fazla 253 karakter, IP literal'leri dahil yalnızca host.
- Log spam'ı engelleniyor: `neden|host|politika` anahtarı başına dakikada 1 kayıt. Bastırılan sayı bir sonraki kayıtta `suppressed` alanında; bellek sınırı 500 anahtar.
- Bağlandığı yerler: `pinnedFetch` (her yönlendirme adımı dahil), `safe-url` erken özel adres reddi, og:image, RSS (`sourceId` = kaynak adı), scraper HTML.
- SSRF kuralları **gevşetilmedi**: yalnızca loglama eklendi, karar mantığı aynı. Dış kaynaklar kapalı kalıyor; GÖREV 06 planı değişmedi.
- 7 birim testi (sınıflandırma, URL ayıklama, hız sınırı, bastırma sayacı).

## 13. Testler
| Kontrol | Sonuç |
|---|---|
| `npx tsc --noEmit` | temiz |
| Birim (`npm test`) | 544 PASS, 45 atlandı (DB gerektiren entegrasyon dosyaları) |
| Entegrasyon (yerel PostgreSQL 16, taze şema) | 45/45 PASS (C grubu dahil) |
| Auth E2E (emulator) | baseline 30 PASS / 3 NA; **08.2 37/37 PASS** |
| Production build (`SKIP_MIGRATE=true next build`) | başarılı |
| JS bütçesi (`perf:budget`) | ✓ ana sayfa 217/235, etkinlik 213/230, feed 211/230, haber 210/230, etkinlikler 213/230 KiB gzip |
| EventJoy hotfix (main) | 16 test, mock Redis |

## 14. Değiştirilen dosyalar (main'e göre, release adayı)
`app/api/auth/me/route.ts`, `app/api/auth/panel-me/route.ts`, `app/layout.tsx`, `components/providers/{auth-provider,index,locale-provider}.tsx`, `components/theme/theme-init-script.tsx`, `components/admin/feed-review-center.tsx`, `lib/auth/{logout-cleanup,verify-id-token}.ts`, `lib/firebase/{admin,auth-errors,client,storage}.ts`, `lib/feed/discovery/{og-image,rss}.ts`, `lib/feed/recovery/{plan,plan.test}.ts`, `lib/scraper/fetch-html.ts`, `lib/security/{pinned-fetch,safe-url}.ts`, `lib/services/{feed-recovery,feed-recovery.integration.test}.ts`, `next.config.ts`, `scripts/check-bundle-budget.ts`, `tsconfig.json`, `CLAUDE.md`, `STATUS.md`, `ROADMAP.md`, `CHANGELOG.md`, `docs/DECISIONS.md`, `docs/kb/00-altyapi-vercel-neon-storage.md`, `docs/kb/05-feed-haber-motoru.md`.

## 15. Yeni dosyalar
`lib/auth/auth-sdk-gate.ts` (+test), `lib/auth/logout-cleanup.test.ts`, `lib/firebase/{auth-runtime,config,emulator,lazy-auth}.ts` (+emulator/lazy-auth testleri), `lib/tracking/platform.test.ts`, `lib/security/ssrf-log.ts` (+test), `lib/feed/recovery/manifest-2026-12-06-c.json`, `components/providers/{localized-provider,locale-provider-tr,-en,-de,-ru}.tsx`, `firebase/firebase.emulator.json`, `scripts/auth-e2e/{e2e.env.sh,preflight.ts,preflight.test.ts,run.ts,perf-js.ts,i18n-check.ts}`, `docs/testing/auth-emulator.md`, `docs/INFRASTRUCTURE.md`, bu rapor; 07.3/08.1 raporları ve C/Storage CSV'leri.

## 16. Migration
Yok. `prisma/` main'e göre değişmedi. GÖREV 02/03/06 migration'ları main'e taşınmadı (BLOCKED).

## 17. Preview
Dal alias'ı: `biletfeed-git-feat-gorev-08-1-runtime-performance-shenteam1.vercel.app` (her push'ta son commit'e işaret eder). Son READY deployment kimliği ve URL'si release onay mesajında verilir.
Not: Preview production veritabanını **salt okunur** ve production Firebase'i kullanır; kalıcı test ortamı değildir (§7).

## 18. Commit'ler
- Production: `14f0585` (EventJoy).
- Release adayı dalı `feat/gorev-08-1-runtime-performance`: HEAD = bu raporu ekleyen commit. 08.2 kod commit'leri: `68d579c` (auth başlatma hata yakalama/yeniden deneme), `10f0773` (anonim SDK kapısı), `e67181b` (lazy-auth iç yeniden deneme), `7461db8` (tema ilk boyama), `b1aafbe` (native tespiti), `3680a49` (SSRF log + C grubu + altyapı birleşimi). Test dalı `test/gorev-08-2-auth-emulator`, ops dalı `feat/gorev-08-2-ops`.

## 19. Açık engeller
- **Gerçek sağlayıcı testleri (S1–S8) yapılmadı.** Ayrı Firebase staging projesi yok. Preview izole DB'ye bağlı değil. Bu oturumda Firebase/Neon konsol erişimi yok.
  - Erişim adımları: `docs/INFRASTRUCTURE.md` (Firebase Viewer rolü + `firebase login`; claude.ai → Ayarlar → Bağlayıcılar → Neon).
- **Tarayıcı:** bu bulut oturumunda tarayıcı aracı ya da bağlı bilgisayar yok. Gerçek tarayıcı ölçümleri konteynerdeki Chromium ile yapıldı.
  - Kendi tarayıcınızla test için Claude masaüstü uygulaması veya Chrome eklentisi gerekir.
- **Web'de `isCapacitor()` true** (§7, S1/S2): OAuth davranışı değiştirilmedi; gerçek sağlayıcıda doğrulanmalı.
- **A/B/C toplu işlemleri:** grup hash'i ve onay ifadesi bekleniyor.
- **Storage:** özel ilişki SQL'i (DB erişimi) ve ayrı onay bekleniyor.
- **Diğer bilinen riskler:**
  - Preview, production Redis'ini paylaşıyor.
  - Devre dışı bırakılan hesabın mevcut oturumu süresi dolana kadar geçerli kalıyor.
  - `bf-user-profile` yerel PII olarak cihazda kalıyor.
  - Hepsi ROADMAP'te.

## 20. Production release için son koşullar
| Koşul | Durum |
|---|---|
| Emulator regresyon matrisi | ✅ 37/37 |
| Hesap değiştirme güvenliği | ✅ (emulator) |
| RBAC / session güvenliği | ✅ (11–16, 9, 31–34) |
| TypeScript / unit / integration / build / JS bütçesi | ✅ |
| Yeni migration yok | ✅ |
| Güvenlik regresyonu yok | ✅ bilinen yok; SSRF gevşetilmedi |
| Son Preview READY | ✅ push sonrası doğrulandı (release onay mesajı) |
| **İzole gerçek sağlayıcı testleri (S1–S8)** | ❌ **yapılmadı** — staging ortamı/erişim gerekiyor |

**Öneri:** S1–S8 tamamlanmadan bu adayı production'a almayın; özellikle Google/Apple girişi (S1/S2), alt alan çerezleri (S5/S7) ve iOS (S8). Alternatif olarak riski kabul edip production'a aldıktan hemen sonra kendi hesaplarınızla bu senaryoların duman testini yapabilirsiniz; geri dönüş hedefi `dpl_C2xrJWfaXceFsNru342fewTp36VH`. Karar sizin; **ayrı nihai onayınız olmadan release yapılmayacak.**
