# BiletFeed — Sayfalar ve Yapı (Bilgi Tabanı 01)

> Kapsam: Next.js 15 (App Router, `next@^15.3.6`) uygulamasının alt alan adı yönlendirmesi, tüm sayfa envanteri (152 `page.tsx`), layout/provider yapısı, dizin haritası, ana kullanıcı yolculukları ve organizatör paneli.
> Kaynak: depo `/home/user/biletfeed`, son commit `40a2747` (2026-09-23). Tüm yollar depo köküne göredir. Satır numaraları yazım anındaki koda göredir.
> İşaretler: **[DOĞRULANDI]** = kod/manifest ile teyit edildi · **[BELİRSİZ]** = çıkarım, kodla tam teyit edilmedi · **[MUHTEMEL HATA]** = incelemede göze çarpan, test edilmemiş sorun.

---

## 0. Hızlı Özet (TL;DR)

- **Tek Next.js uygulaması, 5 "uygulama yüzü"**: ana site (`biletfeed.com`), organizatör paneli (`panel.`), kapı terminali (`giris.`), admin (`admin.`), destek merkezi (`destek.`). Hepsi `middleware.ts` içinde **host → `app/` klasörü** rewrite'ı ile ayrılır.
- `NEXT_PUBLIC_ENABLE_SUBDOMAINS` **yönlendirmeyi etkilemez** (yalnızca admin ayarlar ekranında gösterilir). Alt alan davranışını belirleyen şey `NODE_ENV=production` + `NEXT_PUBLIC_*` env'lerinden çözülen gerçek kök domain'dir (`isProductionHost()`).
- **Tüm sayfalar istek anında (dinamik, ƒ) render edilir.** Kök layout `headers()` okuduğu için (`lib/i18n/server.ts:18`) `export const revalidate = …` beyanları tam-rota önbelleği oluşturmaz. Bugünkü `.next/prerender-manifest.json` yalnızca `/favicon.ico, /icon.png, /apple-icon.png, /robots.txt, /manifest.webmanifest, /sitemap.xml` içeriyor **[DOĞRULANDI]**. Veri önbelleği yalnızca `lib/services/home-city-events.ts:126` (`unstable_cache`, 60 sn) ile yapılır.
- Oturum: Firebase Auth (istemci) → sunucu oturum çerezleri `session` (ana site) ve `panel_session` (panel/kapı). Production'da çerez domain'i `.biletfeed.com` (`lib/config/domain.ts:378`) → alt alanlar arası SSO.
- Veri: Prisma (PostgreSQL/Neon) servisleri `lib/services/*`; bazı yardımcı veriler Redis (Upstash) ve statik TS dosyaları (`lib/data/*`).

---

## 1. Alt Alan Adı Yönlendirmesi

### 1.1 Dosyalar
| Dosya | Rol |
|---|---|
| `middleware.ts` (581 satır) | Host'a göre rewrite/redirect, çerez kontrolü, cihaz dili çerezi |
| `lib/config/domain.ts` (395 satır) | Alt alan sabitleri, URL üreticileri (`panelHref`, `adminHref`, `supportHref`, `girisHref`, `siteHref`), çerez domain'i |
| `lib/config/site.ts` | `siteConfig` (ad, URL, `features.subdomains`, panel/destek/kapı/admin linkleri) |
| `lib/routing/legacy-dashboard.ts` | Eski `/dashboard/*` → panel yolu eşlemesi |
| `lib/auth/panel-paths.ts` | Sunucu tarafı panel yolu (`panelServerPath`, `panelServerLoginPath`) — host'a göre `/x` ya da `/organizator-panel/x` |
| `next.config.ts` | `redirects()`: kurumsal eski URL'ler + `/dashboard(/*)` → `NEXT_PUBLIC_PANEL_URL || https://panel.biletfeed.com` |
| `vercel.json` | Bölge `fra1`, 8 cron, güvenlik başlıkları |

### 1.2 Sabitler (`lib/config/domain.ts`)
- `rootDomain = NEXT_PUBLIC_ROOT_DOMAIN || 'localhost:3000'` (s.4)
- `canonicalHost = NEXT_PUBLIC_CANONICAL_HOST || rootDomain` (www'siz) (s.8)
- `PANEL_SUBDOMAIN='panel'`, `SUPPORT_SUBDOMAIN='destek'`, `GIRIS_SUBDOMAIN='giris'`, `ADMIN_SUBDOMAIN='admin'` (s.13–22)
- `ORGANIZER_PANEL_SUBDOMAINS = ['panel','organizer']` (s.37) — `organizer.` da panel sayılır.
- `RESERVED_PLATFORM_SUBDOMAINS = panel, organizer, destek, giris, admin, www, api, mail, cdn` (s.25)
- `resolveProductionRootHost()` (s.82): `NEXT_PUBLIC_CANONICAL_HOST → ROOT_DOMAIN → APP_URL → SITE_URL` sırasıyla ilk "gerçek" host (localhost / `*.vercel.app` değil, nokta içeren). Yoksa `null`.
- `isProductionHost()` (s.121): `NODE_ENV==='production' && resolveProductionRootHost()!==null`. **Tüm prod-only redirect'lerin anahtarı budur.**
- `ACCOUNT_SITE_PATH_PREFIXES` (s.245): `/profil, /biletlerim, /favorilerim, /degerlendirmelerim, /bildirimler, /eventjoy` — yalnızca ana sitede yaşar.
- `LEGAL_SITE_PATH_PREFIXES` (s.255): `/gizlilik, /kosullar, /kullanici-sozlesmesi, /organizator-sozlesmesi, /uyelik-sozlesmesi, /cerezler, /hakkimizda, /iletisim, /sss, /iade-iptal, /iade-garantisi, /mesafeli-satis, /acik-riza-beyani, /ticari-elektronik-ileti, /biletfeed-panel`.
- `getCookieDomain()` (s.378): prod'da `.biletfeed.com`, aksi halde `undefined` (host-only çerez).

### 1.3 Alt alan tespiti — `extractSubdomain()` (`middleware.ts:98-127`)
1. URL'de `localhost`/`127.0.0.1` varsa: `http://X.localhost…` → `X`; aksi halde `null` (s.103–111).
2. Vercel preview: `X---proje.vercel.app` → `X` (s.116–119).
3. Diğer: host kök domain ya da `www.` kök değilse ve `.kök` ile bitiyorsa önek alt alan sayılır (s.121–126).

### 1.4 `middleware()` sırası (`middleware.ts:474-577`)
| Sıra | Satır | Koşul | Davranış |
|---|---|---|---|
| 1 | 477 | `NEXT_PUBLIC_ENABLE_EVENTJOY!=='true'` ve yol `/eventjoy…` | `/`'a redirect |
| 2 | 129–152, 481 | **Prod** + alt alan yok + `/organizator-panel…` | 308 → `panel.<kök>/<yol>`; `/organizator-panel/tarayici` → `panel.<kök>/tarayici` |
| 3 | 155–171, 484 | `/dashboard…` | Prod: 308 → panel; Dev: 308 → `/organizator-panel/<yol>`. **Not:** `next.config.ts` `redirects()` middleware'den önce çalıştığından, pratikte `/dashboard` her ortamda `NEXT_PUBLIC_PANEL_URL` (yoksa canlı `https://panel.biletfeed.com`) adresine gider **[BELİRSİZ — Next sıralamasına dayalı çıkarım]** |
| 4 | 173–190, 487 | **Prod** + alt alan yok + `/destek…` veya `/destek-talebi` | 308 → `destek.<kök>/…` |
| 5 | 192–203, 490 | **Prod** + alt alan yok + `/admin…` | 308 → `admin.<kök>/…` (`/admin` öneki atılır) |
| 6 | 205–227, 493 | **Prod**: `x-forwarded-proto=http` → https 301; `www.` → kök 301 | Kanonik host |
| 7 | 498–507 | Alt alan yok + `/destek-talebi…` (dev) | Rewrite → `/destek/destek-talebi…` |
| 8 | 509–517 | `destek.` | `/` → rewrite `/destek`; diğerleri `handleSupportSubdomain` |
| 9 | 519–521 | `giris.` | `handleGirisSubdomain` |
| 10 | 523–525 | `admin.` | `handleAdminSubdomain` |
| 11 | 527–529 | `panel.` / `organizer.` | `handleOrganizerPanelSubdomain` |
| 12 | 531–553 | Rezerve olmayan alt alan (organizatör "vanity" host, ör. `acme.biletfeed.com`) | `/admin,/dashboard,/organizator-panel` → `/`; `/` → rewrite `/organizator/<alt-alan>`; `/etkinlik/*` geçer |
| 13 | 555–565 | Ana host + `/organizator-panel…` (dev'de veya prod'da alt alanlı değilse) | Public yollar hariç `panel_session` **veya** `session` yoksa → `/organizator-panel/giris?redirect=…` |
| 14 | 567–574 | Ana host + `/admin…` (dev) | `session` yoksa → `/giris?redirect=…` |
| 15 | 576 | Diğer | `NextResponse.next` + `x-bf-locale` başlığı + `bf_locale` çerezi (cihaz dili, `applyDeviceLocale` s.37–69) |

`config.matcher` (s.579–581): `/((?!api|_next|[\w-]+\.\w+).*)` → API, `_next` ve uzantılı dosya yolları middleware'e girmez.

### 1.5 Alt alan → `app/` klasörü eşlemesi

| Host | İşleyici | Eşleme | Auth (middleware) |
|---|---|---|---|
| `biletfeed.com` | — | `app/(site)`, `app/(auth)`, `app/(print)`, `app/eventjoy` (bayrakla), `app/deneme` | Hesap sayfaları sayfa içinde kontrol edilir |
| `www.biletfeed.com` | `redirectToCanonical` (s.219) | 301 → `biletfeed.com` | — |
| `panel.biletfeed.com` (+`organizer.`) | `handleOrganizerPanelSubdomain` (s.268–333) | `/` → 307 `/baslangic`; `/organizator-panel/*` → 308 temiz yol; `/giris*` → rewrite `/organizator-panel/giris`; hesap yolları → ana siteye redirect; yasal yollar → olduğu gibi (ana site sayfası render edilir); diğer `/x` → rewrite `/organizator-panel/x` | Public değilse (`/giris`, `/organizator-panel/giris`, `/sifremi-unuttum`) `panel_session` **veya** `session` çerezi şart, yoksa `/giris?redirect=…` (s.303–312) |
| `giris.biletfeed.com` | `handleGirisSubdomain` (s.336–379) | `/`, `/giris`, `/giris-terminal` → rewrite `/giris-terminal`; `/tarayici*` veya `/giris-terminal/tarayici*` → rewrite `/giris-terminal/tarayici`; diğer her şey → `/`'a redirect | Tarayıcı için yalnızca `panel_session` (s.366–371) |
| `admin.biletfeed.com` | `handleAdminSubdomain` (s.395–472) | `/` → rewrite `/admin`; `/x` → rewrite `/admin/x`; `/admin/*` → 308 temiz yol; hesap/yasal/`/giris` ve **public feed slug'ları** → ana siteye redirect. `/feed`, `/feed/yeni`, `/feed/<uuid>` admin CMS'inde kalır (`isAdminFeedCmsPath` s.388) | `session` yoksa → ana site `/giris?redirect=<admin URL>` (s.439–451). Asıl yetki `app/admin/layout.tsx` |
| `destek.biletfeed.com` | `handleSupportSubdomain` (s.244–266) | `/` → rewrite `/destek`; `/x` → rewrite `/destek/x`; `/destek*`, `/giris*`, `/api`, `/_next` geçer | Yok |
| `<slug>.biletfeed.com` | s.531–553 | `/` → `/organizator/<slug>` | Yok |

### 1.6 `NEXT_PUBLIC_ENABLE_SUBDOMAINS`
- Tek okunduğu yer: `lib/config/site.ts:28` → `siteConfig.features.subdomains`; tek kullanıldığı yer: `lib/config/admin-settings-snapshot.ts:83-84` (admin "Ayarlar" ekranında Açık/Kapalı etiketi). `.env.production.example:15`'te `true`, `scripts/vercel-env-push.ts:78` varsayılanı `false`.
- **Sonuç:** Bu bayrak middleware'i veya link üreticilerini **değiştirmez** **[DOĞRULANDI]**. Alt alan davranışı `isProductionHost()` ile açılır.

### 1.7 Yerel geliştirme davranışı
- `NODE_ENV!=='production'` → `isProductionHost()=false` → prod redirect'leri (2,4,5,6) çalışmaz.
- Link üreticileri göreli yol döndürür: `panelHref('/x')` → `/organizator-panel/x`, `adminHref` → `/admin/x`, `supportHref` → `/destek/x`, `girisHref('/')` → `/giris-terminal`, `girisHref('/tarayici')` → `/giris-terminal/tarayici`, `siteHref` → göreli.
- Alt alanlar yine de denenebilir: `panel.localhost:3000`, `admin.localhost:3000`, `giris.localhost:3000`, `destek.localhost:3000` — `extractSubdomain` bunları tanır ve aynı rewrite'lar çalışır; admin host'undan ana site yollarına gidişte `admin.localhost` → `localhost` yapılır (s.427–436).
- Çerezler host-only olduğundan `localhost` ↔ `panel.localhost` arasında oturum paylaşılmaz.
- `npm run dev` → `scripts/dev-start.sh`; mock ödeme varsayılan (`lib/payments/config.ts:13-28`, dev fallback `mock`).
- `next start` + gerçek domain env'leri ile çalıştırılırsa prod davranışı (redirect'ler) devreye girer.

### 1.8 Dikkat edilecek noktalar
- **[MUHTEMEL HATA]** Panel host'unda `/sifremi-unuttum` public kabul edilir (`middleware.ts:78`) ama sonra `/organizator-panel/sifremi-unuttum`'a rewrite edilir (s.329–332) ve böyle bir sayfa yok → 404 olası. `components/auth/panel-login-form.tsx:149` göreli `href="/sifremi-unuttum"` kullanıyor.
- `lib/subdomains.ts` Vercel "platforms" şablonundan kalma (emoji + Redis) ve hiçbir yerde import edilmiyor — ölü kod.
- `app/dashboard/*` sayfaları ölü (her istek panel'e yönlendirilir); `app/dashboard/etkinlik/yeni` mock veri kullanan istemci sayfası.

---

## 2. Sayfa Envanteri (152 `page.tsx`)

**Render sütunu:** Tümü pratikte **ƒ dinamik**tir (bkz. §0). Tabloda dosyadaki beyan ayrıca belirtilir: `rv=N` (`export const revalidate`), `fd` (`force-dynamic`), `GSP` (`generateStaticParams` var ama kullanılmıyor/etkisiz), `CSR` (`'use client'` sayfa). Beyan yoksa "—".
**Auth sütunu:** `S` = `verifySessionCookie()` (çerez `session`) yoksa `/giris?redirect=…`; `P` = panel oturumu (`panel_session` → yoksa `session`, `verifyOrganizerPanelSession` `lib/auth/session.ts:142`); `A` = admin; `—` = herkese açık.

### 2.1 Ana Site — Keşif (`app/(site)`, host `biletfeed.com`)

| URL | Dosya | Amaç | Veri kaynağı | Auth | Render |
|---|---|---|---|---|---|
| `/` | `app/(site)/page.tsx` | Ana sayfa: hero slider, şehir etkinlikleri, online etkinlikler, kategori keşfi, feed sekmeleri | `getCachedHomeCityEventsBundle(citySlug)` (`services/home-city-events`, unstable_cache 60sn), `getOnlineEvents`, `getCategories` (`services/events`), `getHomeHeroSlides` (`services/home-hero-slides`), `getPreferredCitySlug` (`location/city-preference.server`) | — | rv=60 |
| `/etkinlikler?sehir=` | `app/(site)/etkinlikler/page.tsx` (+`events-client.tsx`) | Tüm etkinlik listesi + filtre, şehir SEO bölümü, JSON-LD | `getAllEvents`, `getCategories`; şehir çerezi `bf_city` | — | rv=300 |
| `/<sehir>-etkinlikleri` | `app/(site)/[cityEtkinlik]/page.tsx` | Şehir SEO açılış sayfası (ör. `/istanbul-etkinlikleri`); `-etkinlikleri` ile bitmeyen tek-segment yollar → 404 | `SUPPORTED_CITIES` (`location/cities`), `getEventsByCity`, `getCategories`, `getCitySeoContent` | — | rv=300, GSP |
| `/sehirler` | `app/(site)/sehirler/page.tsx` | Şehir listesi | `getCities` | — | — |
| `/sehirler/[slug]` | `app/(site)/sehirler/[slug]/page.tsx` | Şehre göre etkinlikler | `getCities`, `getEventsByCity` | — | — |
| `/kategoriler` | `app/(site)/kategoriler/page.tsx` | Kategori daireleri | `getCategories` | — | — |
| `/kategoriler/[slug]` | `app/(site)/kategoriler/[slug]/page.tsx` | Kategori etkinlikleri (tercih edilen şehre göre) | `getCategories`, `getEventsByCategory(slug, citySlug)` | — | — |
| `/mekanlar` | `app/(site)/mekanlar/page.tsx` | Mekân listesi | `getAllVenues` (`services/venues`) | — | — |
| `/mekanlar/[slug]` | `app/(site)/mekanlar/[slug]/page.tsx` | Mekân profili, galeri, etkinlikler, takip | `getVenueBySlug`, `getEventsByVenueId`, `getFollowedVenueIds` | — (takip için oturum opsiyonel) | — |
| `/organizatorler` | `app/(site)/organizatorler/page.tsx` | Organizatör listesi | `getAllOrganizers` (`services/organizers`) | — | — |
| `/organizator/[slug]` | `app/(site)/organizator/[slug]/page.tsx` | Organizatör profil sayfası (vanity alt alan `/`'ı buraya rewrite edilir) | `getOrganizerBySlug`, `getEventsByOrganizerForProfile` (sahibi taslakları da görür), `getFollowedOrganizerIds` | — | — |
| `/sanatci/[slug]` | `app/(site)/sanatci/[slug]/page.tsx` | Sanatçı profili + etkinlikleri + takip | `getArtist`, `isFollowingArtist` (`services/artist`), Prisma (kullanıcı id) | — | rv=60 |
| `/ara` | `app/(site)/ara/page.tsx` (+`ara/layout.tsx` metadata) | Arama (istemci tarafı filtre) | `getAllEvents` | — | — |
| `/feed?kategori=` | `app/(site)/feed/page.tsx` | "Gündem" dergi/haber akışı, trendler, kategori menüsü | `ensureFeedCategories`, `listPublishedFeedPosts`, `getTrendingFeedPosts`, `listFeedCategoriesWithPosts` (`services/feed`); şehir adı, kullanıcı id | — | rv=0 |
| `/feed/[slug]` | `app/(site)/feed/[slug]/page.tsx` | Feed makalesi (okuma modu), görüntülenme kaydı | `getFeedPostBySlug`, `recordFeedView` | — | rv=300 |
| `/kariyer` | `app/(site)/kariyer/page.tsx` | Kariyer statik sayfası | Statik | — | — |
| `/mobil-uygulama` | `app/(site)/mobil-uygulama/page.tsx` | Mobil uygulama tanıtım/indirme | `config/mobile-app`, `config/company` | — | — |
| `/yardim` | `app/(site)/yardim/page.tsx` | Yardım özeti (EventJoy bayrağına göre kart) | Statik + `isEventJoyEnabled` | — | — |
| `/bilet-tasarim-onizleme` | `app/(site)/bilet-tasarim-onizleme/page.tsx` | Bilet/davetiye/e-posta tasarım önizleme (iç araç) | Mock + `qrToDataUrl`, e-posta şablonları | Prod'da `TICKET_PREVIEW_ENABLED!=='true'` ise 404 | — |

### 2.2 Ana Site — Etkinlik Detayı, Bilet Seçimi, Sepet, Ödeme

| URL | Dosya | Amaç | Veri kaynağı | Auth | Render |
|---|---|---|---|---|---|
| `/etkinlik/[slug]` | `app/(site)/etkinlik/[slug]/page.tsx` | Etkinlik detayı: başlık, kurallar, sanatçılar, mekân haritası, galeri, sponsor, seri seanslar, benzer etkinlikler, mobil/tablet bilet çubuğu, JSON-LD; sahibine önizleme bandı | `getEventBySlugForViewer(slug, uid)`, `getRelatedEvents`, `getOrganizerBySlug`, `getFollowedOrganizerIds`, `getFavoriteEventIds`, `getEventSeriesSessionsBySlug` | — | — |
| `/etkinlik/[slug]/bilet` | `.../etkinlik/[slug]/bilet/page.tsx` | Bilet kategorisi listesi (`TicketTierList`); oturma planı varsa masa/bölüm seçici; harici etkinlikte `externalUrl`'e redirect; tek kategori varsa doğrudan o kategoriye | `getTicketPurchaseContext(slug)` (`lib/tickets/purchase-context`) | — | fd |
| `/etkinlik/[slug]/bilet/[ticketTypeId]` | `.../bilet/[ticketTypeId]/page.tsx` | Adet seçimi (`QuantityStep`) + "sepete ekle" | `getTicketPurchaseContext` | — | — |
| `/etkinlik/[slug]/bilet/[ticketTypeId]/odeme?adet=` | `.../[ticketTypeId]/odeme/page.tsx` | Tekli bilet ödeme formu (katılımcı, fatura, kupon, kurallar onayı) | `getTicketPurchaseContext`, `getEventRulesDisplay` (`services/event-rules-display`) | — (misafir alım mümkün) | — |
| `/etkinlik/[slug]/bilet/koltuklar/odeme?ids=&seats=` | `.../bilet/koltuklar/odeme/page.tsx` | Çoklu koltuk ödeme; geçersiz seçimde `/bilet`'e, tek koltukta tekli ödemeye redirect | `getTicketPurchaseContext`, `matchTicketTypeToSeatUnit` (`tickets/seat-packages`), `getEventRulesDisplay` | — | fd |
| `/etkinlik/[slug]/bilet/basarili?order=` | `.../bilet/basarili/page.tsx` | Satın alma başarı + bilet önizleme; sipariş beklemedeyse `/odeme/islem/[id]` | `getOrderForUser`, `getPaidOrderFirstTicket` (`services/orders`) | S opsiyonel | — |
| `/sepet` | `app/(site)/sepet/page.tsx` | Sepet (localStorage, `CartPageClient`) | `CartProvider` (istemci) | — | — |
| `/sepet/odeme` | `app/(site)/sepet/odeme/page.tsx` | Sepet ödeme formu → `POST /api/orders/cart-checkout` | İstemci | — | — |
| `/odeme/[slug]` | `app/(site)/odeme/[slug]/page.tsx` | Eski ödeme URL'i → `/etkinlik/[slug]/bilet` redirect | `getEventBySlug` | — | — |
| `/odeme/guvenli/[orderId]?pt=` | `app/(site)/odeme/guvenli/[orderId]/page.tsx` | iyzico Checkout Form sayfası | `resolveIyzicoPaymentPageAccess` (`services/payment-page`); ödenmişse başarıya | `pt` ödeme erişim tokenı veya oturum | — |
| `/odeme/guvenli/onizleme` | `.../odeme/guvenli/onizleme/page.tsx` | iyzico sayfa önizleme (dev) | Sabit mock context | Prod'da 404 | fd |
| `/odeme/kart/[orderId]?pt=` | `app/(site)/odeme/kart/[orderId]/page.tsx` | Tosla kart formu | `resolvePaymentPageAccess` | `pt` veya oturum | — |
| `/odeme/islem/[orderId]` | `app/(site)/odeme/islem/[orderId]/page.tsx` | Mock ödeme sayfası (dev) | `getOrderForUser`, `isMockPaymentAllowed` (`payments/config`) | S; mock kapalıysa `/yardim` | — |
| `/odeme/basarili?order=` | `app/(site)/odeme/basarili/page.tsx` | Ödeme başarı (iframe kırıcı), Biletlerim linki | `getOrderForUser` | S opsiyonel | — |
| `/odeme/basarisiz?order=` | `app/(site)/odeme/basarisiz/page.tsx` | Ödeme başarısız | Statik + i18n | — | — |

### 2.3 Ana Site — Bilet, Davetiye, Devir (public, token'lı)

| URL | Dosya | Amaç | Veri kaynağı | Auth | Render |
|---|---|---|---|---|---|
| `/bilet/[code]?token=&id=` | `app/(site)/bilet/[code]/page.tsx` | Herkese açık web bilet görünümü + indir | `getPublicTicketByCode(code, token, id)` (`services/tickets`) | Token doğrulaması | — |
| `/bilet/devir/[transferId]` | `app/(site)/bilet/devir/[transferId]/page.tsx` | Bilet devrini kabul (`AcceptTransferClient` → `POST /api/tickets/transfers/[id]/accept`) | İstemci | İstemcide oturum | — |
| `/davetiye/[token]` | `app/(site)/davetiye/[token]/page.tsx` | Davetiye misafir görünümü + PDF (`/api/invitations/[token]/pdf`) | `getPublicInvitation` (`services/event-invitations`) | Token | — |

### 2.4 Yazdırma (`app/(print)`, sade layout)

| URL | Dosya | Amaç | Veri | Auth |
|---|---|---|---|---|
| `/bilet/[code]/print?token=&id=` | `app/(print)/bilet/[code]/print/page.tsx` | Yazdırılabilir bilet; davetiye biletiyse `/davetiye/[token]/print`'e | `getPublicTicketByCode` | Token |
| `/davetiye/[token]/print` | `app/(print)/davetiye/[token]/print/page.tsx` | Yazdırılabilir davetiye | `getPublicInvitation` | Token |
| `/eventjoy/i/[token]/print` | `app/(print)/eventjoy/i/[token]/print/page.tsx` | EventJoy davetiye yazdırma | `getEventJoyInvitation` (`lib/eventjoy/invitations`, Redis) | Token |

### 2.5 Kimlik Doğrulama (`app/(auth)`, header/footer yok)

| URL | Dosya | Amaç | Not |
|---|---|---|---|
| `/giris?redirect=` | `app/(auth)/giris/page.tsx` | Giriş (`LoginForm`, Google/Apple) ya da "zaten giriş yapıldı" paneli | Layout `AuthSessionRedirect` oturum varsa yönlendirir |
| `/kayit` | `app/(auth)/kayit/page.tsx` | Kayıt (`RegisterForm` → `signUp`) | Kayıt sonrası `/ilgi-alanlari` |
| `/sifremi-unuttum` | `app/(auth)/sifremi-unuttum/page.tsx` | Şifre sıfırlama | Firebase |
| `/ilgi-alanlari` | `app/(auth)/ilgi-alanlari/page.tsx` | Onboarding ilgi alanları (CSR) | `InterestsForm` |

### 2.6 Kullanıcı Hesabı (`app/(site)/(account)`, `AccountShell`, layout `fd`)

| URL | Dosya | Amaç | Veri kaynağı | Auth |
|---|---|---|---|---|
| `/biletlerim` | `(account)/biletlerim/page.tsx` | Satın alınan + devredilen biletler | `getPurchasedTicketsByUser(uid,email)`, `getTransferredTicketsForUser` | S (fd) |
| `/biletlerim/[id]` | `(account)/biletlerim/[id]/page.tsx` | Bilet detayı, indir/Wallet (bayrak `WALLET_ENABLED`), devret formu | `getTicketById(id, uid)` | S |
| `/favorilerim` | `(account)/favorilerim/page.tsx` | Favori etkinlik/organizatör/mekân | `getFavoriteEventsByFirebaseUid`, `getFollowedOrganizersByFirebaseUid`, `getFavoriteVenuesByFirebaseUid` | S |
| `/degerlendirmelerim` | `(account)/degerlendirmelerim/page.tsx` | Değerlendirme bekleyen/yazılmış yorumlar (`POST /api/reviews`) | `getPendingReviewEventsByFirebaseUid`, `getUserReviewsByFirebaseUid` (`services/user-reviews`) | S |
| `/bildirimler` | `(account)/bildirimler/page.tsx` | Bildirim listesi (`/api/notifications`) | `getNotificationsByUser` (`services/tickets`) | S (fd) |
| `/profil` | `(account)/profil/page.tsx` | Profil bilgileri, avatar, takip edilenler | `getFollowedOrganizersByFirebaseUid`, `getFollowedVenuesByFirebaseUid` (`services/follows`) | S → yoksa `/kayit?redirect=/profil` |
| `/profil/ayarlar` | `(account)/profil/ayarlar/page.tsx` | Ayarlar, bildirim tercihleri (`/api/account/notification-preferences`), şifre | İstemci | Profil layout istemci guard'ı |
| `/profil/destek` | `(account)/profil/destek/page.tsx` | Kullanıcı destek talepleri (`/api/support`) | İstemci | S |
| `/profil/email` | `(account)/profil/email/page.tsx` | E-posta değiştirme (CSR) | `useAuth` | İstemci guard |
| `/profil/ilgi-alanlari` | `(account)/profil/ilgi-alanlari/page.tsx` | İlgi alanları düzenleme | İstemci | İstemci guard |
| `/profil/bilgilerim`, `/profil/duzenle` | ilgili `page.tsx` | → `/profil` redirect | — | — |
| `/profil/sifre` | `(account)/profil/sifre/page.tsx` | → `/profil/ayarlar?sifre=1` | — | — |

`app/(site)/(account)/profil/profile-layout-client.tsx:13-20`: `useAuth` ile kullanıcı yoksa `/kayit?redirect=…`.

### 2.7 Yasal / Kurumsal (`app/(site)/(legal)`, `LegalSidebar` layout'u; hepsi statik içerik, auth yok)

| URL | Dosya | Amaç |
|---|---|---|
| `/hakkimizda` | `(legal)/hakkimizda/page.tsx` | Hakkımızda (`config/company`) |
| `/iletisim` | `(legal)/iletisim/page.tsx` (CSR, +layout metadata) | İletişim formu/bilgileri (`config/contact`) |
| `/sss` | `(legal)/sss/page.tsx` (+layout FAQ JSON-LD olası **[BELİRSİZ]**) | SSS |
| `/gizlilik` | `(legal)/gizlilik/page.tsx` | KVKK / gizlilik |
| `/kosullar` | `(legal)/kosullar/page.tsx` | Kullanım koşulları |
| `/kullanici-sozlesmesi` | `(legal)/kullanici-sozlesmesi/page.tsx` | Kullanıcı sözleşmesi |
| `/uyelik-sozlesmesi` | `(legal)/uyelik-sozlesmesi/page.tsx` | Üyelik sözleşmesi |
| `/organizator-sozlesmesi` | `(legal)/organizator-sozlesmesi/page.tsx` | Organizatör sözleşmesi (`lib/legal/organizer-user-agreement`) |
| `/mesafeli-satis` | `(legal)/mesafeli-satis/page.tsx` | Mesafeli satış sözleşmesi |
| `/iade-iptal` | `(legal)/iade-iptal/page.tsx` | İade/iptal politikası |
| `/iade-garantisi` | `(legal)/iade-garantisi/page.tsx` | İade garantisi |
| `/cerezler` | `(legal)/cerezler/page.tsx` | Çerez politikası |
| `/acik-riza-beyani` | `(legal)/acik-riza-beyani/page.tsx` | Açık rıza beyanı |
| `/ticari-elektronik-ileti` | `(legal)/ticari-elektronik-ileti/page.tsx` | Ticari ileti onayı |
| `/biletfeed-panel` | `(legal)/biletfeed-panel/page.tsx` | Organizatör paneli tanıtım/kurumsal |

Eski URL'ler `next.config.ts` → `lib/layout/corporate-links.ts:112-119` (`/gizlilik-politikasi`, `/mesafeli-satis-sozlesmesi`, `/teslimat-iade-iptal`, `/kullanim-kosullari`, `/privacy`, `/terms`) kalıcı redirect.

### 2.8 Organizatör Paneli (`app/organizator-panel`, host `panel.biletfeed.com`; dev'de `/organizator-panel/...`)

Panel URL'leri prod'da öneksizdir (`panel.biletfeed.com/etkinlikler` ↔ dosya `app/organizator-panel/(terminal)/etkinlikler/page.tsx`).

| Panel URL | Dosya | Amaç | Veri kaynağı | Auth |
|---|---|---|---|---|
| `/` | `organizator-panel/page.tsx` | → `/baslangic` | `panelServerPath` | — |
| `/giris` | `organizator-panel/(auth)/giris/page.tsx` | Panel girişi (`PanelLoginForm`; kayıt yok, ana site `/giris`'e link) | — | Public |
| `/kurulum` | `organizator-panel/kurulum/page.tsx` + `setup-form.tsx` + `layout.tsx` | İlk organizasyon profili oluşturma | `POST`+`PATCH /api/organizer/profile` | P; organizatörü varsa `/baslangic` |
| `/baslangic` | `(terminal)/baslangic/page.tsx` | Genel bakış: satış istatistikleri, check-in | `getOrganizerSalesStats` (`services/organizer-sales-stats`), `getOrganizerCheckInStats` (`services/ticket-admin`); kapı terminali linki `getGirisUrl('/tarayici')` | P + organizatör |
| `/etkinlikler` | `(terminal)/etkinlikler/page.tsx` | Etkinlik yönetim tablosu | `listOrganizerEventsDetailed` (`services/organizer-events`) | P |
| `/etkinlik/yeni` | `(terminal)/etkinlik/yeni/page.tsx` | Etkinlik oluşturma sihirbazı; profil eksikse `/ayarlar?complete=1` | Prisma organizer + `isOrganizerProfileComplete` | P |
| `/etkinlik/[id]` | `(terminal)/etkinlik/[id]/page.tsx` | Etkinlik detay paneli | `getOrganizerEventDetail` (`services/organizer-event-detail`) | P |
| `/etkinlik/[id]/duzenle` | `(terminal)/etkinlik/[id]/duzenle/page.tsx` | Sihirbazı düzenleme modunda açar | Prisma event, `getEventRuleSet` (`services/event-rules-query`), `getOrganizerEventSeriesForWizard` (`services/event-series`), `organizator/event-wizard-data` | P |
| `/siparisler` | `(terminal)/siparisler/page.tsx` | Satışlar/siparişler + iade | `getOrganizerEventOptions`, `getOrganizerOrders`, `getOrganizerEventSummary` (`services/organizer-dashboard`), `ticket-type-category` | P |
| `/biletler` | `(terminal)/biletler/page.tsx` | Bilet listesi, filtre, check-in, yeniden gönder, CSV | `getOrganizerTicketEvents`, `getOrganizerTicketTypeFilters` (`services/organizer-ticket-filters`), `services/ticket-admin` | P |
| `/davetiyeler?eventId=` | `(terminal)/davetiyeler/page.tsx` | Davetiye yönetimi (`InvitationsPanel`) | İstemci API | P |
| `/kuponlar` | `(terminal)/kuponlar/page.tsx` | Kupon yönetimi | `services/coupons`, etkinlik listesi | P |
| `/organizasyon` | `(terminal)/organizasyon/page.tsx` | Organizasyon/fatura profilleri | `getOrganizerOrganizationProfile` (`services/organizer-billing`) | P |
| `/mekanlar` | `(terminal)/mekanlar/page.tsx` | Mekân + oturma planı yönetimi | `services/organizer-panel` (mekânlar, şehirler) | P |
| `/moderasyon` | `(terminal)/moderasyon/page.tsx` | Yorum moderasyonu | `getOrganizerReviews` (`services/organizer-panel`) | P |
| `/iletisim` | `(terminal)/iletisim/page.tsx` | Destek talepleri (organizatör ↔ BiletFeed) | `getOrganizerSupportTickets` | P |
| `/ayarlar` | `(terminal)/ayarlar/page.tsx` | Organizatör profil ayarları | `getOrganizerSettings` (`services/organizer-panel`) | P |
| `/tarayici` | `(terminal)/tarayici/page.tsx` | Panel içi QR tarayıcı + kapı kodu üretimi | İstemci | P |
| `/yardim` | `(terminal)/yardim/page.tsx` | Organizatör yardım merkezi | `lib/data/organizer-help-center` (statik) | P |
| `/yardim/kategori/[slug]` | `(terminal)/yardim/kategori/[slug]/page.tsx` | Yardım kategorisi | Statik | P |
| `/yardim/makale/[slug]` | `(terminal)/yardim/makale/[slug]/page.tsx` | Yardım makalesi | Statik | P |

`requireOrganizer()` (`lib/auth/guards.ts:62`): panel oturumu yoksa panel girişine; rolü `ROLE_ORGANIZER` değilse organizatör kaydı arar. `(terminal)/layout.tsx` ayrıca organizatör yoksa `/kurulum`'a yollar (s.29–31).

### 2.9 Kapı Terminali (`app/giris-terminal`, host `giris.biletfeed.com`)

| URL (prod) | Dev URL | Dosya | Amaç | Auth |
|---|---|---|---|---|
| `/` (ve `/giris`) | `/giris-terminal` | `app/giris-terminal/page.tsx` | Kapı kodu ile giriş (`ScannerGateLoginForm`) | Public |
| `/tarayici` | `/giris-terminal/tarayici` | `app/giris-terminal/tarayici/page.tsx` | Tam ekran QR tarayıcı (`TicketEntryScanner`) | Middleware: `panel_session` (yalnız giris host'unda zorunlu) |

Layout: koyu arka plan, `robots: noindex`.

### 2.10 Admin (`app/admin`, host `admin.biletfeed.com`; dev'de `/admin/...`)

Layout `app/admin/layout.tsx`: `fd`, `requireAdmin()` (`lib/auth/guards.ts:81`, `ROLE_ADMIN` + `getAdminAccessByFirebaseUid` izni) → yoksa ana siteye `?error=unauthorized`. Sayfa bazlı izin: `enforceAdminPageAccess(path)` (`lib/auth/admin-api.ts:68`) + `resolveAdminPathPermission` (`lib/auth/admin-permissions.ts:231`).

| Admin URL | Dosya | Amaç | Veri kaynağı |
|---|---|---|---|
| `/` | `admin/page.tsx` | Gösterge: istatistik + etkinlik satış tablosu | `getAdminStats`, `getAdminEventsSalesOverview` (`services/admin-events`) |
| `/analitik` | `admin/analitik/page.tsx` | Satış + trafik analitiği (GA4/site takibi) | `getAdminAnalytics` (`services/admin-dashboard`), `services/site-analytics` |
| `/etkinlik-onay` | `admin/etkinlik-onay/page.tsx` | Onay bekleyen etkinlikler, onay/ret | `listPendingInternalEvents` (`services/event-approvals`) |
| `/etkinlikler` | `admin/etkinlikler/page.tsx` | Tüm etkinlikler, filtre, iptal | `listAdminEditorEvents` (`services/admin-events`) |
| `/etkinlikler/[id]` | `admin/etkinlikler/[id]/page.tsx` | Etkinlik düzenleyici, indirim, iptal | Prisma + `mappers/event` |
| `/siparisler` | `admin/siparisler/page.tsx` | Siparişler, filtre, işlemler | `getAdminOrders`, `getAdminOrderEventList` |
| `/islemler` | `admin/islemler/page.tsx` | Sipariş işlemleri paneli (`AdminOrdersPanel`, istemci) | API |
| `/iade-islemleri` | `admin/iade-islemleri/page.tsx` | İade operasyonları (`AdminRefundOpsPanel`) | API |
| `/biletler` | `admin/biletler/page.tsx` | Bilet arama (`AdminTicketSearch`) | API |
| `/organizatorler` | `admin/organizatorler/page.tsx` | Organizatör yönetimi, komisyon | `getAdminOrganizers`, `getDefaultCommissionRate` |
| `/kullanicilar` | `admin/kullanicilar/page.tsx` | Kullanıcı listesi | `getAdminUsers` |
| `/mekanlar` | `admin/mekanlar/page.tsx` | Mekân listesi | `getAdminVenues` |
| `/kategoriler` | `admin/kategoriler/page.tsx` | Kategori yönetimi | `getAdminCategories` |
| `/sehirler` | `admin/sehirler/page.tsx` | Şehir yönetimi | `getAdminCities` |
| `/bannerlar` | `admin/bannerlar/page.tsx` | Ana sayfa banner/hero yönetimi | `BannerAdminPanel` (API) |
| `/feed` | `admin/feed/page.tsx` | Feed CMS gösterge paneli | `FeedAdminDashboard` (API) |
| `/feed/yeni` | `admin/feed/yeni/page.tsx` | Yeni feed yazısı | `listFeedCategoriesForAdmin` |
| `/feed/[uuid]` | `admin/feed/[id]/page.tsx` | Feed yazısı düzenle | `getAdminFeedPostById` |
| `/muhasebe` | `admin/muhasebe/page.tsx` (756 satır) | Muhasebe: özet, faturalar (GİB/Paraşüt e-fatura), ödemeler, KDV, mutabakat, giderler, e-posta logları | `services/accounting-admin`, `lib/accounting/*` |
| `/muhasebe/[organizerId]` | `admin/muhasebe/[organizerId]/page.tsx` | Organizatör finans detayı | `getAccountingOrganizerDetail` |
| `/muhasebe/[organizerId]/etkinlik/[eventId]` | `.../etkinlik/[eventId]/page.tsx` | Etkinlik finans detayı | `getAccountingOrganizerEventDetail` |
| `/raporlar` | `admin/raporlar/page.tsx` | → `/muhasebe` | — |
| `/yoneticiler` | `admin/yoneticiler/page.tsx` | Admin kullanıcı/izin yönetimi (yalnız süper admin) | `listManagedAdmins` (`services/admin-access`) |
| `/ayarlar` | `admin/ayarlar/page.tsx` | Sistem ayarları snapshot'ı, varsayılan komisyon | `admin-settings-snapshot`, `getDefaultCommissionRate` |

### 2.11 Destek Merkezi (`app/destek`, host `destek.biletfeed.com`; dev'de `/destek/...`)

| URL (prod) | Dosya | Amaç | Veri | Render |
|---|---|---|---|---|
| `/` | `app/destek/page.tsx` | Bilgi tabanı ana sayfa | `lib/data/support-center` (statik) | — |
| `/kategori/[slug]` | `app/destek/kategori/[slug]/page.tsx` | Kategori | Statik | GSP |
| `/makale/[slug]` | `app/destek/makale/[slug]/page.tsx` | Makale | Statik | GSP |
| `/destek-talebi` | `app/destek/destek-talebi/page.tsx` | İletişim/destek formu (`POST /api/support`) | İstemci | — |

Layout: `force-light-theme`, `SupportHeader/SupportFooter`, `metadataBase = getSupportUrl('/')`.

### 2.12 EventJoy (`app/eventjoy`, bayrak `NEXT_PUBLIC_ENABLE_EVENTJOY=true`; kapalıyken middleware `/`'a yollar)

Küçük etkinlik/davetiye planlayıcı. Veri **tarayıcı localStorage**'ında (`lib/eventjoy/storage.ts:39-52`, `EventJoyProvider`); davetiyeler Redis'te (`lib/eventjoy/invitations.ts`). `(app)` layout: `assertEventJoyEnabled`, `EventJoyUserGuard`, mobil shell.

| URL | Dosya | Amaç |
|---|---|---|
| `/eventjoy` | `eventjoy/page.tsx` | Tanıtım sayfası |
| `/eventjoy/i/[token]` | `eventjoy/i/[token]/page.tsx` | Misafir davetiye görünümü (`getEventJoyInvitation`) |
| `/eventjoy/panel` | `(app)/panel/page.tsx` | EventJoy ana panel |
| `/eventjoy/yeni` | `(app)/yeni/page.tsx` (CSR) | Etkinlik oluştur |
| `/eventjoy/etkinlikler` | `(app)/etkinlikler/page.tsx` | Etkinlik listesi |
| `/eventjoy/etkinlik/[id]` | `(app)/etkinlik/[id]/page.tsx` | Detay |
| `/eventjoy/etkinlik/[id]/butce` | `(app)/etkinlik/[id]/butce/page.tsx` | Bütçe |
| `/eventjoy/etkinlik/[id]/gorevler` | `(app)/etkinlik/[id]/gorevler/page.tsx` | Görevler |
| `/eventjoy/misafirler/[id]` | `(app)/misafirler/[id]/page.tsx` | Misafir listesi |
| `/eventjoy/misafirler/[id]/ekle` | `(app)/misafirler/[id]/ekle/page.tsx` | Misafir ekle |
| `/eventjoy/davetiye/[id]` | `(app)/davetiye/[id]/page.tsx` (CSR) | Davetiye paylaşımı |
| `/eventjoy/mesajlar` | `(app)/mesajlar/page.tsx` | Mesaj listesi |
| `/eventjoy/mesajlar/[eventId]` | `(app)/mesajlar/[eventId]/page.tsx` | Sohbet |
| `/eventjoy/profil` | `(app)/profil/page.tsx` | Profil |
| `/eventjoy/profil/duzenle` | `(app)/profil/duzenle/page.tsx` | Profil düzenle |
| `/eventjoy/profil/bildirimler` | `(app)/profil/bildirimler/page.tsx` (CSR) | Bildirim ayarları |
| `/eventjoy/ayarlar` | `(app)/ayarlar/page.tsx` | → `/eventjoy/profil` redirect |

### 2.13 Deneme (`app/deneme`)
| URL | Dosya | Amaç |
|---|---|---|
| `/deneme/hot-tickets` | `app/deneme/hot-tickets/page.tsx` | "Hot Tickets" mobil UI prototipi (mock veri, `components/deneme/hot-tickets`). Layout: `VERCEL_ENV=production` ve `ENABLE_HOT_TICKETS!=='1'` ise 404; noindex |

### 2.14 Eski Dashboard (`app/dashboard`, ERİŞİLEMEZ)
`next.config.ts` ve `middleware.ts:155` tüm `/dashboard*` isteklerini panele yönlendirir; aşağıdaki dosyalar ölü/kalıntıdır (istemci `DashboardLayout`, `AuthGuard`):

| Eski URL | Dosya | Durum |
|---|---|---|
| `/dashboard` | `app/dashboard/page.tsx` | `requireOrganizer`, `services/organizer-dashboard` — yönlendirilir → `/baslangic` |
| `/dashboard/etkinlikler` | `app/dashboard/etkinlikler/page.tsx` | → panel `/etkinlikler` |
| `/dashboard/etkinlik/yeni` | `app/dashboard/etkinlik/yeni/page.tsx` | Mock sihirbaz (CSR) — eski |
| `/dashboard/biletler` | `app/dashboard/biletler/page.tsx` | → panel `/biletler` |
| `/dashboard/siparisler` | `app/dashboard/siparisler/page.tsx` | → panel `/siparisler` |
| `/dashboard/kuponlar` | `app/dashboard/kuponlar/page.tsx` | Placeholder |
| `/dashboard/tarayici` | `app/dashboard/tarayici/page.tsx` | `QrScanner` |
| `/dashboard/analitik`, `/katilimcilar`, `/ayarlar`, `/ai-asistan` | ilgili `page.tsx` | Placeholder (`DashboardPlaceholderPage`) |

### 2.15 Sayım kontrolü
(site) keşif 19 + satın alma 15 + bilet/davetiye 3 + print 3 + auth 4 + hesap 13 + yasal 15 + panel 21 + kapı 2 + admin 24 + destek 4 + eventjoy 17 + deneme 1 + dashboard 11 = **152** ✔

### 2.16 Kök düzey özel dosyalar
`app/not-found.tsx` (404 + `NotFoundTracker`), `app/error.tsx`, `app/global-error.tsx`, `app/(site)/loading.tsx`, `app/(site)/template.tsx` (fade-in), `app/deneme/hot-tickets/error.tsx`, `app/robots.ts` (EventJoy kapalıyken `/eventjoy/` disallow), `app/sitemap.ts` (statik + kategoriler + şehirler + etkinlik/organizatör/feed — Prisma), `app/manifest.ts`, `app/globals.css`, `app/theme.css`, ikonlar. (Favicon seti: `scripts/brand/generate-favicons.py`; kopya `* 2.*` dosyaları GÖREV 05'te silindi.)

---

## 3. Layout'lar, Shell'ler, Provider'lar

### 3.1 Layout ağacı
```
app/layout.tsx (RootLayout, async)  ← headers() okur → tüm rotalar dinamik
├─ app/(site)/layout.tsx            CityProvider + SiteChrome(Header/MobileHeader, HomeCityBar, Footer, MobileFooter, BottomNav)
│   ├─ (site)/template.tsx          'use client' fade-in
│   ├─ (site)/loading.tsx
│   ├─ (site)/(account)/layout.tsx  AccountShell, force-dynamic
│   │   └─ profil/layout.tsx        ProfileLayoutClient (istemci auth guard)
│   ├─ (site)/(legal)/layout.tsx    LegalSidebar + main
│   │   ├─ iletisim/layout.tsx, sss/layout.tsx (metadata)
│   └─ (site)/ara/layout.tsx        metadata
├─ app/(auth)/layout.tsx            GoogleAuthInit, AppleAuthInit, AuthSessionRedirect (chrome yok)
├─ app/(print)/layout.tsx           sade koyu sarmalayıcı
├─ app/organizator-panel/(auth)/layout.tsx   passthrough
├─ app/organizator-panel/(terminal)/layout.tsx  oturum + organizatör kontrolü → OrganizatorShell (sidebar/header)
├─ app/organizator-panel/kurulum/layout.tsx  oturum var, organizatör yok kontrolü
├─ app/giris-terminal/layout.tsx    koyu tam ekran, noindex
├─ app/admin/layout.tsx             requireAdmin + izin → AdminShell (app/admin/admin-shell.tsx)
├─ app/destek/layout.tsx            SupportHeader/Footer, light tema
├─ app/eventjoy/(app)/layout.tsx    EventJoyProvider + guard + mobil shell
├─ app/deneme/layout.tsx            prod gate, tam ekran light
└─ app/dashboard/layout.tsx         'use client', eski sidebar + AuthGuard
```
Not: Panel/admin/destek/kapı layout'ları `(site)` grubunun dışında olduğu için ana site header/footer'ı almaz; ancak **root layout'taki her şeyi** (Providers, analytics, install banner, splash) alır.

### 3.2 Root layout (`app/layout.tsx`)
- Fontlar: Geist Sans + Inter (latin-ext, kiril).
- `metadata`: `createPageMetadata` (`lib/seo/metadata`), favicon'lar `brandAssetUrl`, iOS Smart App Banner (`apple-itunes-app`, `APPLE_APP_STORE_NUMERIC_ID`).
- `viewport`: light/dark themeColor, `viewportFit: cover`.
- Gövde: `ThemeInitScript` (head, ilk boyamadan önce `dark` sınıfı: çerez > localStorage > sistem), `CapacitorSplashOverlay`, `AppUpdateChecker`, `InstallAppBanner`, Organization+WebSite JSON-LD, `<Providers locale>`, `SiteTracker` (Suspense), `AppSpeedInsights`, `GoogleAnalytics`.
- Dil: `getServerLocale()` (`lib/i18n/server.ts:17`) — `x-bf-locale` başlığı → `Accept-Language` → `bf_locale` çerezi. Diller: `tr, en, de, ru` (`lib/i18n/*.ts`). Dil seçici yok; cihaz dili. `Accept-Language` yoksa (botlar) `tr` (`PRIMARY_LOCALE`); desteklenmeyen dil → `en`.
- Çerez onayı: band SSR'da render edilir; `ThemeInitScript` `bf_cookie_consent` çerezi varsa `html[data-consent]` koyar, CSS bandı ilk boyamadan önce gizler. Kök layout çerez okumaz.
- Performans bütçesi: `npm run perf:budget` (build sonrası). Ölçüm raporu: `docs/reports/gorev-08-mobil-seo-performans-2026-12-08.md`.

### 3.3 Provider zinciri (`components/providers/index.tsx`)
`ThemeProvider` (next-themes, `attribute="class"`, `enableSystem`, + `ThemePersistenceSync`) → `LocaleProvider` (`useTranslations`, `useLocale`) → `AuthProvider` (708 satır; Firebase `onAuthStateChanged`, sunucu oturum çerezi kurulumu `/api/auth/session` veya panel bağlamında `/api/auth/panel-session`, profil `/api/auth/me` / `/api/auth/panel-me`) → `AuthSessionSync` → `CookieConsentProvider` (banner + tercih diyaloğu) → `CartProvider` (localStorage `CART_STORAGE_KEY`, sekmeler arası `storage` event) → `NotificationPrefsSync` → children.
Ek provider'lar: `CityProvider` (yalnız `(site)` layout'unda; çerez `bf_city`, onay değişiminde senkron), `EventJoyProvider` (yalnız EventJoy).

### 3.4 Header / footer / navigasyon
- `components/layout/site-chrome.tsx`: yol bazlı gizleme (`lib/layout/navigation.ts`):
  - `hideSiteHeaderPrefixes` = `/odeme, /davetiye, /bilet` (odaklı akış).
  - `hideBottomNavPrefixes` = `/giris, /kayit, /odeme, /sepet, /organizator-panel, /eventjoy, /profil/ilgi-alanlari, /etkinlik, /davetiye, /bilet`.
  - `hideSiteFooterPrefixes` = hesap sayfaları + `/destek, /odeme, /sepet, /davetiye, /bilet`.
  - Bülten bandı yalnız `/`.
  - Kırılımlar: telefon <768 (`MobileHeader` + `MobileBottomNav`), tablet 768–1279 (kompakt `Header`), masaüstü ≥1280.
- Ana menü (`getMainNavLinks`): Ana Sayfa, Feed, Etkinlikler, Kategoriler, Hakkımızda, İletişim.
- `components/layout/`: `header.tsx`, `footer.tsx`, `mobile/{mobile-header,mobile-footer,mobile-bottom-nav}.tsx`, `profile-dropdown.tsx`, `page-hero.tsx`, `create-event-banner.tsx`, `newsletter-banner.tsx`, `skip-to-content.tsx`.
- Panel: `components/organizator-panel/{shell,sidebar,header,panel-profile-menu}.tsx` — sidebar öğeleri `sidebar.tsx:49-65`.
- Admin: `app/admin/admin-shell.tsx` (izinlere göre menü).
- Destek: `components/support/support-shell.tsx`.
- Hesap: `components/account/{account-shell,account-sidebar,account-menu-list}.tsx`.

### 3.5 Tema
`lib/cookies/theme-preference*.ts` (çerez + localStorage anahtarı), `components/theme/{theme-init-script,theme-persistence-sync,theme-selector,theme-toggle}.tsx`, `lib/config/brand-theme.ts` + `lib/config/design-tokens.ts`, `app/theme.css`. Destek ve deneme alanları zorunlu light.

### 3.6 Analitik
- `components/analytics/google-analytics.tsx`: `NEXT_PUBLIC_GA_MEASUREMENT_ID`; yalnız `hasAnalyticsConsent()` true ise yüklenir; `bf-cookie-consent-change` event'ini dinler.
- `components/analytics/site-tracker.tsx`: birinci taraf takip → `POST /api/track/pageview`, `/api/track/scroll`, `/api/track/web-vitals` (onaya bağlı, localStorage oturum id). Admin `/analitik` bunu okur (`services/site-tracking`, `services/site-analytics`).
- `speed-insights.tsx` (@vercel/speed-insights), `not-found-tracker.tsx`.

### 3.7 Çerez onayı
`lib/cookies/consent.ts`: çerez `bf_cookie_consent` (1 yıl), kategoriler `necessary/functional/analytics/marketing`; seçim `necessary` | `all`. UI: `components/consent/{cookie-consent-banner,cookie-preferences-dialog,cookie-preferences-button}.tsx`.

---

## 4. Dizin Haritası

### 4.1 `lib/`
| Klasör | İçerik (1 satır) |
|---|---|
| `lib/account/` | Hesap yardımcıları: görünen ad, yerel yorumlar, hesap navigasyonu, bildirim tercihleri, profil depolama |
| `lib/accounting/` | Muhasebe çekirdeği: komisyon, gelir, KDV, fatura, e-fatura (GİB/Paraşüt, `einvoice/`), iade, mutabakat, gider, dışa aktarım, denetim |
| `lib/ai/` | AI istemcisi + sağlayıcı adaptörleri (feed editörü, kural önerisi, scraper) |
| `lib/analytics/` | Kanal/cihaz tespiti, istemci arama takibi |
| `lib/api/` | Ortak API zod şemaları (oturma planı), zod hata mesajı |
| `lib/auth/` | Oturum çerezleri, guard'lar (`guards.ts`), admin izinleri, CSRF, panel yolları, kapı kodu (`scanner-gate.ts`), scanner bearer, global logout, Firebase oturum senkronu |
| `lib/banners/` | Ana sayfa banner/hero tipleri, AI görsel/promo metin |
| `lib/brand/` | E-posta/PDF için gömülü logo |
| `lib/cart/` | Sepet tipleri ve localStorage depolama |
| `lib/categories/` | Kategori ikon/rozet stilleri, nav linkleri, sıralama |
| `lib/config/` | Domain, site, özellik bayrakları, marka teması, şirket/iletişim, komisyon, e-posta, mobil uygulama, admin ayar snapshot'ı, env durumu |
| `lib/cookies/` | Çerez onayı ve tema tercihi |
| `lib/data/` | Statik/mock veri: destek merkezi, organizatör yardım merkezi, ilgi alanları, kategori görselleri, mock events/organizers/venues/user/eventjoy (tipler + formatlayıcılar hâlâ import ediliyor) |
| `lib/datetime/` | İstanbul saat dilimi yardımcıları |
| `lib/db/` | Prisma istemcisi (`prisma`, `ensureDbConnection`, `isDatabaseConfigured`) |
| `lib/email/` | E-posta şablonları (satın alma, davetiye, hatırlatma, onay, iade, fatura, bülten), PDF ekleri, takvim |
| `lib/event-rules/` | Etkinlik kuralları (görgü/ipucu) tipleri, çözümleme, öneri, i18n, cache |
| `lib/eventjoy/` | EventJoy guard, localStorage depolama, Redis davetiyeleri, şablonlar |
| `lib/events/` | Etkinlik yardımcıları: tükendi, yaklaşan, sıralama, public tag, bilet URL, mobil tarih, platform teması |
| `lib/export/` | CSV üretimi |
| `lib/feed/` | Feed (dergi) mantığı: keşif (discovery), AI editör, kapak, kalite, sıralama, etkinlik bağlantısı |
| `lib/firebase/` | Firebase istemci/admin, Google/Apple auth, storage, hata mesajları |
| `lib/firestore/` | Firestore koleksiyon adları (kalıntı **[BELİRSİZ]**) |
| `lib/i18n/` | Çeviriler `tr/en/de/ru`, locale çözümleme, sunucu yardımcıları |
| `lib/images/` | Uzak görsel URL normalizasyonu |
| `lib/layout/` | Navigasyon gizleme kuralları, ana menü, kurumsal linkler/eski redirect'ler |
| `lib/legal/` | Organizatör sözleşmesi metni, yasal sidebar linkleri |
| `lib/location/` | Desteklenen şehirler, şehir tercihi çerezi (istemci/sunucu), şehir tespiti, Google Places |
| `lib/mappers/` | Prisma Event → UI modeli (`toMockEvent`), başlangıç fiyatı |
| `lib/native/` | Capacitor: harici link/panel açma |
| `lib/notifications/` | Push bildirim istemcisi, onboarding |
| `lib/organizator/` | Sihirbaz sabitleri/verisi/taslağı, seri/tekrarlı seanslar, davetiye bilet tipi, durum etiketleri |
| `lib/payments/` | Ödeme sağlayıcı seçimi (`config.ts`), sağlayıcılar (`providers/`: iyzico, tosla, mock…), callback doğrulama, tutar doğrulama, ödeme erişim tokenı, sepet/basket, audit |
| `lib/routing/` | Eski dashboard yol eşlemesi |
| `lib/scraper/` | Harici platform (Biletix, Bubilet, Passo, Biletino, Biletimo) scraper + AI çıkarım, dedupe, senkron (`SCRAPER_ENABLED`) |
| `lib/security/` | Rate limit, cron auth, HTML sanitize, güvenli URL, görsel yükleme doğrulama |
| `lib/seed/` | Etkinlik kuralları katalog seed'i |
| `lib/seo/` | Metadata üreticileri, JSON-LD, schema'lar, şehir SEO içerikleri, feed metadata |
| `lib/services/` | **Veri katmanı** (≈70 dosya): events, orders, tickets, organizers, venues, feed, admin-*, organizer-*, accounting-admin, coupons, invitations, payment-page, ticket-validation… |
| `lib/tickets/` | Satın alma bağlamı/fiyatlandırma, koltuk paketleri/etiketleri, bilet tasarımı/PDF/QR, imza (`sign.ts`), çevrimdışı tarama kuyruğu, Antalya envanteri |
| `lib/tracking/` | iOS ATT, platform tespiti |
| `lib/utils/` | `slug.ts` |
| `lib/validation/`, `lib/validations/` | Zod şemaları: checkout katılımcı/fatura, telefon, TC kimlik; auth formları |
| `lib/redis.ts` | Upstash Redis istemcisi |
| `lib/subdomains.ts` | Şablon kalıntısı, kullanılmıyor |
| `lib/utils.ts` | `cn()` vb. |

### 4.2 `components/`
| Klasör | İçerik |
|---|---|
| `account/` | Hesap shell/sidebar, biletlerim/favoriler/yorumlar/bildirim/ayarlar/destek istemci sayfaları, ilgi alanı formu, mod guard |
| `admin/` | Admin panelleri: onay, etkinlik editörü, sipariş/iade, organizatör, kategori/şehir, banner, feed CMS, muhasebe, erişim, analitik |
| `analytics/` | GA, site tracker, speed insights, 404 takibi |
| `artists/` | Sanatçı takip butonu |
| `auth/` | Login/kayıt/şifre formları, panel ve kapı girişi, Google/Apple init, auth guard, oturum redirect/sync |
| `brand/` | Logo, wordmark |
| `cart/` | Sepet sayfası, sepet ödeme formu, nav butonu |
| `categories/` | Kategori ikon/daire linki |
| `checkout/` | Ödeme adımları, özet, fatura bölümü, kart logoları |
| `consent/` | Çerez banner/diyalog |
| `dashboard/` | Eski dashboard yardımcıları (placeholder, stepper) |
| `deneme/` | Hot Tickets prototipi |
| `eventjoy/` | EventJoy ekranları |
| `events/` | Etkinlik kartları ve detay bölümleri (header, kurallar, sanatçılar, harita, galeri, bilet çubukları…) |
| `feed/` | Feed grid, makale görünümü, kategori menüleri, ana sayfa feed sekmeleri |
| `footer/` | App Store rozetleri, bülten formu |
| `home/` | Ana sayfa hero/slider, şehir çubuğu, şehir etkinlikleri, kategori keşfi, arama çubuğu |
| `invitations/` | Davetiye misafir istemcisi |
| `layout/` | Site chrome, header/footer (masaüstü+mobil), profil menüsü, page hero |
| `legal/` | Yasal sayfa shell/sidebar |
| `location/` | Şehir seçici |
| `native/` | Panel harici link (Capacitor) |
| `notifications/` | Bildirim izni istemi, tercih senkronu |
| `organizator-panel/` | Panel shell/sidebar, sihirbaz (`create-event-wizard.tsx`, `event-wizard/*`), tablolar, davetiye/kupon/mekân/moderasyon/organizasyon panelleri, tarayıcı, gişe |
| `organizers/` | Organizatör profil aksiyonları |
| `payments/` | iyzico/Tosla ödeme sayfaları, iframe breaker |
| `profile/` | Avatar yükleme |
| `providers/` | Tema, dil, auth, çerez onayı, sepet, şehir, EventJoy provider'ları |
| `seo/` | Şehir SEO bölümü |
| `shared/` | SafeImage, takip, paylaş |
| `support/` | Destek merkezi bileşenleri, talep formu |
| `theme/` | Tema init/senkron/seçici/toggle |
| `tickets/` | Bilet tasarımı (`design/`), satın alma adımları (`purchase/`), QR tarayıcı/kamera, devir, aksiyonlar, yazdırma |
| `ui/` | shadcn/Radix tabanlı temel bileşenler |
| kök dosyalar | `app-update-checker.tsx`, `capacitor-splash-overlay.tsx`, `install-app-banner.tsx` |

### 4.3 `hooks/` ve `types/`
- `hooks/use-ticket-scan-validation.ts` — QR doğrulama (`POST /api/tickets/validate`, panel kimliği `/api/auth/panel-me`), `hooks/use-account-mode.ts`, `hooks/use-media-query.ts`.
- `types/index.ts` — `UserRole` (`ROLE_USER|ROLE_ORGANIZER|ROLE_ADMIN|ROLE_SUPER_ADMIN`), `EventStatus` (`draft|pending|published|cancelled|completed`), `OrganizerStatus`, `TicketType` vb.; `types/capacitor-community-apple-sign-in.d.ts`.

### 4.4 `scripts/` (npm script adı varsa parantezde)
| Script | Açıklama |
|---|---|
| `dev-start.sh` (`dev`, `dev:clean`, `dev:fresh`, `dev:fast`) | Port kontrolü + Next dev başlatma |
| `dev-kill.sh` (`dev:kill`) | Tüm Next süreçlerini durdur |
| `fix-workspace-root.sh` (`fix:root`) | Yanlış workspace root düzeltmesi |
| `migrate-deploy.ts` (`build` içinde, `db:migrate:deploy`) | Prod `prisma migrate deploy` (Neon pooler sorunu için) |
| `setup-check.ts` (`setup:check`) | Kurulum/env kontrolü |
| `set-admin.ts` (`set:admin`) | Kullanıcıya admin/süper admin rolü ata |
| `vercel-env-checklist.sh` (`deploy:checklist`) | Vercel env listesi |
| `vercel-env-push.ts` (`deploy:env`) / `vercel-env-push.sh` | `.env.local` → Vercel env |
| `prepare-mobile-assets.sh` (`mobile:assets`) | Favicon'dan mobil ikon üretimi |
| `scrape-events.ts` (`scrape:run`, `events:rescrape`) | Manuel scraper |
| `trigger-cron.ts` (`cron:trigger`, `cron:seed-rules`) | Prod cron'u elle tetikle |
| `event-stats.ts` (`event-stats`) | Yayındaki etkinlik sayıları |
| `preview-ticket-design.ts` (`preview:ticket`) | Statik bilet tasarım önizlemesi `public/ticket-preview` |
| `remove-mock-events.ts` (`events:remove-mocks`) | Seed/demo etkinlikleri sil |
| `purge-scraped-events.ts` (`events:purge-scraped`) | Harici (scraper) etkinlikleri sil |
| `sync-event-counts.ts` (`events:sync-counts`) | Şehir/kategori `eventCount` önbelleğini yenile |
| `seed-event-rules.ts` (`seed:event-rules`, `db:setup` içinde) + `seed-event-rules-{data,types,handcrafted,categories}.ts` | Kural kataloğu seed'i ve verisi |
| `feed-quality-report.ts` (`feed:quality-report`) | Feed kalite özeti |
| `feed-flag-coverless.ts` (`feed:flag-coverless`) | Kapaksız feed yazılarını işaretle |
| `cancel-invitations-by-seats.ts` (`invitations:cancel-seats`) | Koltuk aralığındaki davetiyeleri iptal |
| `sync-antalya-seat-plan.ts` (`seatplan:sync-antalya`) | Antalya Açıkhava tahsis tanımlarını DB'ye senkronla |
| `create-gate-code.ts` | Etkinlik için 10 haneli kapı kodu üret |
| `_check-gate-code.ts`, `_refresh-gate-code.ts` | Geçici kapı kodu tanı/yenileme |
| `_live-gate-validate-smoke.ts` | Canlı kapı oturumu + doğrulama smoke |
| `test-gate-scan.ts`, `test-gate-scan-e2e.ts`, `test-scanner-gate-roundtrip.ts`, `test-manual-scan-input.ts` | Kapı tarama testleri |
| `create-app-review-demo.ts` | Apple App Review demo erişimi |
| `create-gipsy-kings-antalya.ts`, `setup-solstice-polly-venue.ts` | Belirli etkinlik/mekân kurulumları |
| `regenerate-ticket-tokens.ts` | Bilet doğrulama tokenlarını yeni `TICKET_SECRET_KEY` ile yenile |
| `apply-order-payment-columns.ts` | `orders` tablosuna eksik ödeme sütunları (ALTER) |
| `inspect-recent-invoices.ts`, `parasut-test-submit.ts`, `test-gib-*.ts` | Fatura/e-fatura (GİB, Paraşüt) tanı |
| `test-platform-ai.ts` | Scraper AI çıkarım testi |

Diğer npm script'leri: `build` = `tsx scripts/migrate-deploy.ts && prisma generate && next build`; `test`/`test:watch` (vitest); `db:push|migrate|seed|studio|setup`; `mobile:*` (`mobile/` Capacitor projesi); `deploy` (`vercel --prod`).

---

## 5. Kullanıcı Yolculukları

### 5.1 (a) Ziyaretçi: Ana sayfa → Etkinlik → Bilet/Koltuk → Sepet → Ödeme → Başarı → Biletlerim

1. **Ana sayfa** `/` → `app/(site)/page.tsx` (şehir çerezine göre `getCachedHomeCityEventsBundle`). Kartlar (`components/events/eventify-card.tsx`) `/etkinlik/[slug]`'a gider.
2. **Etkinlik detayı** `/etkinlik/[slug]` → `getEventBySlugForViewer` (yayında olmayanı yalnız sahibi görür **[BELİRSİZ: kural services/events içinde]**). Bilet CTA'ları (`event-mobile-ticket-bar`, `event-tablet-ticket-bar`, header) → `/etkinlik/[slug]/bilet`; harici (scraper) etkinlikte `externalUrl`.
3. **Kategori seçimi** `/etkinlik/[slug]/bilet` → `getTicketPurchaseContext` → `TicketTierList` (`components/tickets/purchase/ticket-tier-list.tsx`):
   - `seatPlan.layout==='tables'` → `VenueTablePicker` (masa) → `/etkinlik/[slug]/bilet/[ticketTypeId]`;
   - `seatPlan.layout==='sections'` → `VenueSectionSeatPicker` → `router.push('/etkinlik/[slug]/bilet/koltuklar/odeme?seats=…')` (`venue-section-seat-picker.tsx:237`);
   - aksi halde kategori listesi → `/etkinlik/[slug]/bilet/[ticketTypeId]`.
4. **Adet** `/etkinlik/[slug]/bilet/[ticketTypeId]` → `QuantityStep` (`quantity-step.tsx`): maks. 10; iki seçenek:
   - "Sepete ekle" → `cart.addLine(...)` (localStorage) → "Bilet Sepetine Git" `/sepet`;
   - Doğrudan ödeme → `/etkinlik/[slug]/bilet/[ticketTypeId]/odeme?adet=N`.
5. **Ödeme formu**
   - Tekli/koltuk: `PurchaseCheckoutForm` (`purchase-checkout-form.tsx`) → kupon `POST /api/coupons/validate` (s.144) → `POST /api/orders/checkout` (s.204).
   - Sepet: `/sepet/odeme` → `CartCheckoutForm` → `POST /api/orders/cart-checkout` (`cart-checkout-form.tsx:97`, servis `lib/services/cart-checkout.ts`).
6. **Sunucu** `app/api/orders/checkout/route.ts`: rate limit (15/dk), same-origin, oturum **opsiyonel** (misafir → `resolveCheckoutUser`), zod → `createCheckout()` (`lib/services/orders.ts:535`):
   - Ücretsizse `status:'paid'`, `provider:'free'` → istemci `/etkinlik/[slug]/bilet/basarili?order=`.
   - Ücretliyse bekleyen sipariş (TTL 15 dk, `PENDING_ORDER_TTL_MINUTES`, `lib/payments/config.ts:3`; süresi dolanlar cron `/api/cron/expire-orders` her 15 dk), sağlayıcı `getPaymentProviderName()` (prod varsayılan `iyzico`, dev `mock`) ve `redirectUrl` (`paymentPageRedirectUrl`, `orders.ts:64-77`):
     - iyzico → `/odeme/guvenli/[orderId]?pt=<token>` (`IyzicoCheckoutPageClient`)
     - tosla → `/odeme/kart/[orderId]?pt=<token>` (`ToslaPaymentPageClient`)
     - mock → `/odeme/islem/[orderId]`
7. **Sağlayıcı dönüşü** `app/api/payments/callback/[provider]/route.ts` (POST s.62): `verifyPaymentCallback` → `verifyOrderPaymentAmount` → `fulfillPaidOrder` (bilet üretimi, e-posta/PDF) ya da `failPendingOrder`; tarayıcı yönlendirmeli sağlayıcılarda `302 → /odeme/basarili?order=` veya `/odeme/basarisiz?order=` (s.19–29).
8. **Başarı** `/odeme/basarili` (sipariş hâlâ pending ise `/odeme/islem/[id]`) veya `/etkinlik/[slug]/bilet/basarili` → "Biletlerim" linki.
9. **Biletlerim** `/biletlerim` → `getPurchasedTicketsByUser`; `/biletlerim/[id]` → QR'lı bilet, PDF/Wallet, devir (`TicketTransferForm`). Public bilet linki `/bilet/[code]?token=&id=`, yazdırma `/bilet/[code]/print`.

### 5.2 (b) Organizatör: Kayıt → Kurulum → Sihirbaz → Admin onayı → Yayında

1. **Hesap**: Ana sitede `/kayit` (`RegisterForm` → `useAuth().signUp` → Firebase + `/api/auth/session` çerezi). Panel girişinde kayıt yoktur; `PanelLoginForm` ana site `/giris`'e link verir (`panel-login-form.tsx:206`).
2. **Panele giriş**: `panel.biletfeed.com` → middleware çerez yoksa `/giris` (rewrite `/organizator-panel/giris`) → `PanelLoginForm` → `AuthProvider` panel bağlamında `/api/auth/panel-session` (`panel_session` çerezi). Ana site `session` çerezi (`.biletfeed.com`) varsa SSO ile geçer (`middleware.ts:306`, `verifyOrganizerPanelSession` → `session` fallback).
3. **Kurulum**: `(terminal)/layout.tsx` organizatör kaydı bulamazsa → `/kurulum` → `setup-form.tsx` `POST /api/organizer/profile` (`ensureOrganizerProfile`) + `PATCH` → `window.location = panel /baslangic`.
4. **Profil tamlığı**: `/etkinlik/yeni` → `isOrganizerProfileComplete` (`services/organizer-profile-readiness`) değilse `/ayarlar?complete=1`.
5. **Sihirbaz**: `CreateOrganizerEventWizard` (`components/organizator-panel/create-event-wizard.tsx`, adımlar `event-wizard/wizard-step-{content,venue,participation,rules,publish}.tsx`):
   - Görseller `POST /api/organizer/upload-image`; sanatçı arama/oluşturma `/api/artists`; mekân `/api/organizer/venues`, harita `/api/organizer/venue-map`, Places `/api/organizer/places/autocomplete`; kurallar `/api/organizer/event-rules/catalog|suggest`, şablonlar `/api/organizer/rule-templates`.
   - Kaydet: `POST /api/organizer/events` (düzenlemede `PATCH /api/organizer/events/[id]`) (`create-event-wizard.tsx:877-878`), ardından `PUT /api/organizer/events/[id]/rules` (s.896).
   - Sunucu (`app/api/organizer/events/route.ts:122-225`): profil tam değilse 403; `status:'published'` **yasak** (403 "Onaya gönderin"); `pending` için `organizerTermsAccepted===true` zorunlu; ≥2 seans → `createOrganizerEventSeries`, aksi `createOrganizerEvent`; sanatçı bağları `setEventArtists`.
6. **Admin onayı**: `admin.biletfeed.com/etkinlik-onay` → `listPendingInternalEvents` → `EventApprovalActions` → `POST /api/admin/events/[id]/approve` (veya `/reject`) → `approveInternalEvent` (`lib/services/event-approvals.ts:77-103`): serinin tüm `pending` kayıtları `published` + `approvedAt`, onay e-postası (`sendEventApprovedEmail`). Ret → `draft` (s.105–125).
7. **Yayında**: `/etkinlik/[slug]`, listeler, sitemap. Organizatör `/etkinlik/[id]` panelinden satış/indirim/devir/CSV yönetir.

### 5.3 (c) Kapı ekibi: `giris.` girişi → QR tarama

1. **Kapı kodu üretimi** (organizatör): panel `/tarayici` → `TicketEntryScanner` içindeki `ScannerGateAccessPanel` → `POST /api/organizer/scanner-gate` (GET listeler, DELETE iptal). CLI alternatifi `scripts/create-gate-code.ts`.
2. **Giriş**: `giris.biletfeed.com/` → rewrite `/giris-terminal` (`app/giris-terminal/page.tsx`) → `ScannerGateLoginForm` → `POST /api/auth/scanner-gate-session` (`app/api/auth/scanner-gate-session/route.ts:29-109`): rate limit 120/dk, same-origin, yalnız 6 hane girilirse "tam kodu yapıştırın" hatası, `redeemScannerGateCode` (`lib/auth/scanner-gate.ts:313`) → `panel_session` çerezi + etkinlik kapsamlı `gateScopeToken` çerezi; Capacitor için yanıt gövdesinde `sessionToken`/`gateScopeToken`; `redirect:'/tarayici'`.
3. **Tarayıcı**: `/tarayici` → middleware `panel_session` kontrolü (`middleware.ts:365-374`) → rewrite `/giris-terminal/tarayici` → `TicketEntryScanner` (`/api/organizer/profile`, `/api/organizer/events` ile hesap/etkinlik bilgisi) → `QrScanner` (`components/tickets/qr-scanner.tsx`, kamera `qr-camera-reader.tsx`, manuel giriş `resolveManualScanInput` `lib/tickets/sign.ts`).
4. **Doğrulama**: `useTicketScanValidation` (`hooks/use-ticket-scan-validation.ts:127`) → `POST /api/tickets/validate` (`app/api/tickets/validate/route.ts:96`): `resolveScannerAuth` (çerez veya bearer, `lib/auth/scanner-bearer`), rate limit, `validateTicketInput` (`lib/services/ticket-validation.ts:132`) → sonuç rozetleri (`entry-meta-badges.tsx`).
5. **Çevrimdışı**: `lib/tickets/offline-scan-queue.ts` (`getOrCreateScannerId`, `flushScanQueue` → aynı endpoint, `qr-scanner.tsx:178-180`).
- Mobil: `mobile-giris/` ayrı Capacitor uygulaması (BiletFeed Giriş) aynı uçları kullanır **[BELİRSİZ, incelenmedi]**.

---

## 6. Organizatör Paneli A–Z

Sidebar sırası (`components/organizator-panel/sidebar.tsx:49-65`): Genel Bakış, Etkinlikler, Tarayıcı, Satışlar, Biletler, Davetiyeler, Kuponlar, Organizasyon, Mekânlar, Moderasyon, İletişim, Yardım, Ayarlar.
Tüm organizatör API'leri `app/api/organizer/**` altındadır; sunucu tarafı `resolveOrganizerSession` / `requireOrganizerApi` ile korunur, mutasyonlarda `isSameOriginRequest` CSRF kontrolü vardır.

| Sayfa (panel URL) | Ne yapar | Ana bileşen(ler) | Çağrılan API'ler |
|---|---|---|---|
| **Ayarlar** `/ayarlar` (`?complete=1`) | Organizatör profil/iletişim/marka bilgileri; etkinlik oluşturmadan önce zorunlu alanlar | `settings-form.tsx`, `marketing-assets-form.tsx` | `PATCH /api/organizer/profile`, `POST /api/organizer/upload-image` |
| **Başlangıç** `/baslangic` | Satış istatistik kartları (tarih aralığı), check-in özeti, hızlı aksiyonlar | `sales-stats-grid.tsx`, `check-in-stats.tsx` | `GET /api/organizer/sales-stats?…` |
| **Biletler** `/biletler` | Bilet listesi; etkinlik/tip filtreleri; elle check-in; bilet e-postası yeniden gönder; CSV | `organizer-ticket-actions.tsx`, `organizer-ticket-event-filter.tsx`, `organizer-ticket-type-filters.tsx`, `organizer-csv-download-button.tsx` | `POST /api/organizer/tickets/[ticketId]/check-in`, `POST /api/organizer/tickets/[ticketId]/resend`, `GET /api/organizer/tickets/export` |
| **Davetiyeler** `/davetiyeler?eventId=` | Tekli/toplu davetiye (kategori/koltuk), iptal, PDF/ZIP, gişe bilgisi | `invitations-panel.tsx`, `bulk-invitations-panel.tsx` | `GET /api/organizer/events`, `GET/POST /api/organizer/invitations`, `DELETE /api/organizer/invitations/[id]`, `GET /api/organizer/invitations/[id]/pdf`, `POST /api/organizer/invitations/bulk`, `…/bulk/cancel`, `…/bulk/zip`, `GET /api/organizer/booth?eventId=` |
| **Etkinlik detay** `/etkinlik/[id]` | Etkinlik özeti, satış, bilet tipi düzenleme (fiyat/kota), satış indirimi, başka organizatöre devir, dışa aktarım, toplu bilet basımı | `event-detail-dashboard.tsx`, `event-sale-discount-panel.tsx`, `print-ticket-batch-panel.tsx` | `GET/PATCH /api/organizer/events/[id]`, `PATCH /api/organizer/ticket-types/[id]`, `PATCH /api/organizer/events/[id]/sale-discount`, `POST /api/organizer/events/[id]/transfer`, `GET /api/organizer/search-organizers?q=`, `GET /api/organizer/events/[id]/export`, `GET /api/organizer/tickets/export?eventId=`, `GET/POST /api/organizer/events/[id]/print-tickets`, `GET …/print-tickets/[orderId]/pdf` |
| **Etkinlik düzenle** `/etkinlik/[id]/duzenle` | Sihirbaz düzenleme modu (mevcut kurallar ve seanslarla) | `create-event-wizard.tsx` | `PATCH /api/organizer/events/[id]`, `PUT /api/organizer/events/[id]/rules` + sihirbaz API'leri |
| **Etkinlik oluştur** `/etkinlik/yeni` | Çok adımlı sihirbaz: içerik/sanatçılar, mekân/oturma planı, katılım (soru, şifre, gizli), kurallar, yayın (taslak / onaya gönder) | `create-event-wizard.tsx`, `wizard-form.tsx`, `event-wizard/*`, `cover-image-picker.tsx`, `multi-image-picker.tsx`, `rich-text-editor.tsx` (TipTap) | `POST /api/organizer/events`, `PUT …/rules`, `POST /api/organizer/upload-image`, `GET/POST /api/artists`, `POST /api/artists/[id]/image`, `GET /api/organizer/venues`, `POST /api/organizer/venue-map`, `GET /api/organizer/event-rules/catalog`, `POST /api/organizer/event-rules/suggest`, `GET/POST/DELETE /api/organizer/rule-templates` |
| **Etkinlikler** `/etkinlikler` | Etkinlik tablosu (durum, satış), düzenle/sil | `event-management-table.tsx` | `DELETE /api/organizer/events/[id]` |
| **Giriş** `/giris` | Panel girişi (e-posta/Google/Apple) | `PanelLoginForm`, `PanelAuthRedirect`, `PanelAlreadySignedIn` | `/api/auth/panel-session`, `/api/auth/panel-me`, `/api/auth/panel-custom-token` (Firebase senkron) |
| **İletişim** `/iletisim` | BiletFeed'e destek talebi açma/listeleme, WhatsApp QR | `organizator-contact-page.tsx`, `contact-center.tsx`, `whatsapp-qr.tsx` | `GET/POST /api/organizer/support` |
| **Kuponlar** `/kuponlar` | Kupon oluştur/sil (etkinliğe bağlı) | `organizer-coupons-panel.tsx` | `GET/POST /api/organizer/coupons`, `DELETE /api/organizer/coupons?id=` |
| **Kurulum** `/kurulum` | İlk organizasyon kaydı | `kurulum/setup-form.tsx` | `POST` + `PATCH /api/organizer/profile` |
| **Mekânlar** `/mekanlar` | Mekân CRUD, medya, Google Places, AI oturma planı üret/onayla | `venues-manager.tsx`, `venue-places-autocomplete.tsx` | `GET/POST /api/organizer/venues`, `PATCH /api/organizer/venues/[id]`, `POST /api/organizer/venues/[id]/seat-plan?action=generate|confirm`, `GET /api/organizer/places/autocomplete`, (`/places/details`) |
| **Moderasyon** `/moderasyon` | Etkinlik yorumlarını gizle/sil | `moderation-panel.tsx` | `PATCH/DELETE /api/organizer/reviews/[id]` |
| **Organizasyon** `/organizasyon` | Fatura/şirket profilleri (çoklu), varsayılan seçimi | `organization-panel.tsx` | `GET/POST/PATCH /api/organizer/billing`, `PATCH/DELETE /api/organizer/billing/[id]` |
| **Siparişler (Satışlar)** `/siparisler` | Sipariş listesi + özet, etkinlik filtresi, iade | `orders/event-filter-select.tsx`, `organizer-order-actions.tsx` | `POST /api/organizer/orders/refund` (liste sunucu tarafında `services/organizer-dashboard`) |
| **Tarayıcı** `/tarayici` | Panel içi QR tarama + kapı kodu üretimi/iptali | `ticket-entry-scanner.tsx`, `scanner-gate-access-panel.tsx`, `ticket-booth.tsx` (gişe) | `GET /api/organizer/profile`, `GET /api/organizer/events`, `GET/POST/DELETE /api/organizer/scanner-gate`, `POST /api/tickets/validate`, `GET /api/organizer/booth` |
| **Yardım** `/yardim`, `/yardim/kategori/[slug]`, `/yardim/makale/[slug]` | Statik organizatör yardım merkezi | `organizer-help-center.tsx` | — (`lib/data/organizer-help-center.ts`) |

Kullanımı sayfaya bağlanmamış ya da dolaylı uçlar: `POST /api/organizer/feed` (organizatör feed gönderisi **[BELİRSİZ: çağıran bileşen bulunamadı]**), `GET /api/organizer/places/details`.

---

## 7. Yeni Mühendis İçin Notlar / Tuzaklar
1. Panel/admin/destek linki üretirken **daima** `panelHref`, `adminHref`, `supportHref`, `girisHref`, `siteHref` kullanın; sabit yol yazmayın (dev ↔ prod farkı).
2. Panel sayfalarına yeni rota eklerken dosyayı `app/organizator-panel/(terminal)/` altına koyun; prod URL'si öneksiz olur. Ana sitede kalması gereken bir yol ise `ACCOUNT_SITE_PATH_PREFIXES`/`LEGAL_SITE_PATH_PREFIXES`'e ekleyin.
3. Admin'e sayfa eklerken `lib/auth/admin-permissions.ts` (`ADMIN_NAV_PERMISSIONS`) ve sayfada `enforceAdminPageAccess` kullanın; admin host'unda `/feed/<uuid>` dışındaki `/feed/*` ana siteye gider.
4. `revalidate` beyanları şu an etkisiz; performans için `unstable_cache` / servis seviyesinde önbellek gerekir (bkz. `home-city-events.ts`).
5. Kök `[cityEtkinlik]` dinamik segmenti, eşleşmeyen tüm tek-segment yolları yakalar — yeni üst düzey sayfa eklerken statik klasör adının öncelikli olduğunu unutmayın.
6. Ödeme sağlayıcısı env ile seçilir (`PAYMENT_PROVIDER`); prod'da `ENABLE_MOCK_PAYMENTS=true` build'i durdurur (`assertProductionPaymentConfig`).
7. Özellik bayrakları: `NEXT_PUBLIC_ENABLE_EVENTJOY`, `SCRAPER_ENABLED`, `WALLET_ENABLED`, `TICKET_PREVIEW_ENABLED`, `ENABLE_HOT_TICKETS`, `NEXT_PUBLIC_ENABLE_AI` (`lib/config/features.ts`, `lib/config/site.ts`).
