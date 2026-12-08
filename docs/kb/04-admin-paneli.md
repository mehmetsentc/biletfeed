# 04 — Admin Paneli (A'dan Z'ye)

> Kapsam: `admin.biletfeed.com` yönetim paneli — erişim, yetki modeli, tüm sayfalar, tüm `app/api/admin/*` uçları, operasyon playbook'ları, script'ler ve riskler.
> Kaynak: depo kodu (salt okunur inceleme). Tüm referanslar `dosya:satır` biçimindedir; satır numaraları inceleme anındaki koda göredir.
> Not: Bu doküman koddan türetilmiştir; "öneri" diye işaretlenen yerler dışında hiçbir davranış uydurulmamıştır.

---

## 0. Hızlı özet (TL;DR)

- Panel kodu `app/admin/*`, API'leri `app/api/admin/*` (57 `route.ts`), bileşenleri `components/admin/*`.
- Üretimde panel **admin alt alanında** çalışır: `admin.biletfeed.com/<yol>` → içeride `/admin/<yol>`'a rewrite edilir (`middleware.ts:395-472`).
- İki rol seviyesi: `ROLE_ADMIN` (granüler yetkiler) ve `ROLE_SUPER_ADMIN` (tüm yetkiler) — `lib/auth/roles.ts:3-14`.
- 25 granüler yetki anahtarı `lib/auth/admin-permissions.ts:5-31`, DB'de `User.adminPermissions String[]` (`prisma/schema.prisma:278`).
- Yetki atama yalnızca süper admin: `/yoneticiler` sayfası + `/api/admin/access*`.
- **Önemli risk:** Sayfa seviyesinde yetki kontrolü yalnızca 3 sayfada var (bannerlar, etkinlik-onay, yoneticiler). Diğer sayfalar "herhangi bir yetkisi olan admin" tarafından URL yazılarak açılabilir (bkz. §6).
- **Önemli davranış:** Admin "Etkinliği iptal et" yalnızca `status='cancelled'` yapar; iade/bildirim yapmaz (`app/api/admin/events/[id]/cancel/route.ts:28-31`).

---

## 1. Erişim ve yetkilendirme

### 1.1 Alan adı yönlendirmesi (middleware)

| Durum | Davranış | Referans |
|---|---|---|
| Üretimde ana alan `biletfeed.com/admin/...` | 308 ile `admin.biletfeed.com/...`'a yönlendirilir (`/admin` öneki temizlenir) | `middleware.ts:192-203`, `lib/config/domain.ts:184-202` (`normalizeAdminPath`, `getAdminUrl`) |
| `admin.` alt alanında statik dosya / `/api` / `/_next` | Dokunulmaz | `middleware.ts:399-405` |
| `admin.` alt alanında hesap/yasal sayfalar, `/giris`, public feed slug'ları | Ana siteye (`siteHref`) yönlendirilir | `middleware.ts:409-437` |
| Admin alt alanında Feed CMS yolları `/feed`, `/feed/yeni`, `/feed/<uuid>` | Admin'de kalır (`/admin/feed*`'e rewrite) | `middleware.ts:381-393` (`isAdminFeedCmsPath`) |
| `session` çerezi yoksa | `biletfeed.com/giris?redirect=<admin URL>`'e yönlendirir | `middleware.ts:439-452` |
| Alt alanda `/admin/...` yazılırsa | 308 ile temiz yola (`/...`) | `middleware.ts:454-462` |
| `/` | `/admin`'e rewrite | `middleware.ts:464-466` |
| Diğer yollar | `/admin<yol>`'a rewrite | `middleware.ts:468-471` |
| Ana yönlendirici | `isAdminSubdomain` → `handleAdminSubdomain` | `middleware.ts:490-491`, `523-524` |
| Geliştirme (localhost) `/admin` | Sadece `session` çerezi var mı bakar | `middleware.ts:567-574` |
| **Middleware `/api` yollarını hiç işlemez** | `matcher` `api`'yi hariç tutar → API koruması tamamen route içi guard'lara bağlıdır | `middleware.ts:579-581` |

Çerez: `session`, üretimde `domain=.biletfeed.com` ile tüm alt alanlarda geçerli (`lib/auth/session-cookie.ts:6-15`, `lib/config/domain.ts:378-383`). Middleware yalnızca çerezin **varlığına** bakar; imza/rol doğrulaması sunucu tarafında yapılır.

Oturumdaki rol her istekte **DB'den** yeniden çözülür (`lib/auth/session.ts:67-90`, `resolveSessionFromToken`) — rol değişikliği anında etkili olur.

### 1.2 Layout guard'ı (`app/admin/layout.tsx`)

1. `requireAdmin()` (`app/admin/layout.tsx:14` → `lib/auth/guards.ts:81-88`):
   - oturum yoksa → `/giris?redirect=…` (`lib/auth/guards.ts:37-44`)
   - rol `< ROLE_ADMIN` ise → `/giris?...&error=admin_required` (`lib/auth/guards.ts:45-51`)
   - `getAdminAccessByFirebaseUid` sonucu yoksa **veya süper admin değil ve yetki listesi boşsa** → `biletfeed.com/?error=unauthorized`.
2. Layout aynı kontrolü tekrar yapar (`app/admin/layout.tsx:15-19`) ve `AdminShell`'e `isSuperAdmin` + `permissions` geçirir.
3. `AdminShell` menüyü filtreler: `canAccessAdminNavPath` (`app/admin/admin-shell.tsx:135-140`); `yoneticiler` linki `superAdminOnly` (`app/admin/admin-shell.tsx:121-126`).

> Layout yalnızca "admin mi + en az bir yetkisi var mı" kontrol eder. **Sayfa bazlı yetkiyi kontrol etmez.** Menü filtresi sadece görünürlüktür.

### 1.3 Roller

`lib/auth/roles.ts:3-14`: `ROLE_USER(0) < ROLE_ORGANIZER(1) < ROLE_ADMIN(2) < ROLE_SUPER_ADMIN(3)`; `hasRole` hiyerarşiktir (`lib/auth/roles.ts:17-19`), `isSuperAdmin` tam eşitlik (`lib/auth/roles.ts:29-31`).

### 1.4 Granüler yetki sistemi

- Liste: `ADMIN_PERMISSION_KEYS` — `lib/auth/admin-permissions.ts:5-31`:
  `dashboard, users.view, users.manage, organizers.view, organizers.manage, events.view, events.manage, events.approve, events.scrape, feed.view, feed.manage, categories.manage, cities.manage, venues.manage, orders.view, orders.refund, tickets.view, tickets.manage, transactions.view, analytics.view, banners.manage, accounting.view, accounting.manage, settings.manage, admins.manage`
- UI grupları (Yönetici atama ekranındaki kutular): `ADMIN_PERMISSION_GROUPS` — `lib/auth/admin-permissions.ts:42-140`.
- Menü→yetki eşlemesi: `ADMIN_NAV_PERMISSIONS` — `lib/auth/admin-permissions.ts:143-163`.
- Yol→yetki çözümü (önek eşleşmeleri dahil): `resolveAdminPathPermission` — `lib/auth/admin-permissions.ts:231-241`.
- Bağlam oluşturma: `buildAdminAccessContext` — süper admin → tüm yetkiler; admin → `sanitizeAdminPermissions(user.adminPermissions)`; diğer roller → `null` (`lib/auth/admin-permissions.ts:184-208`).
- Kontrol: `hasAdminPermission` (`lib/auth/admin-permissions.ts:210-217`).
- **Depolama:** `User.adminPermissions String[] @default([])` (`prisma/schema.prisma:278`).
- **Erişim çözümü:** `getAdminAccessByFirebaseUid` (`lib/services/admin-access.ts:36-74`) — önce firebaseUid, sonra e-posta ile kullanıcı arar; e-posta bootstrap süper admin listesindeyse rol SUPER_ADMIN sayılır (DB'de kullanıcı hiç yoksa bile `userId: 'bootstrap'` ile süper admin bağlamı döner — `lib/services/admin-access.ts:54-61`).

### 1.5 Guard yardımcıları

| Fonksiyon | Ne yapar | Referans |
|---|---|---|
| `requireAdminSession()` | İmzalı oturum + rol ≥ ADMIN | `lib/auth/admin-api.ts:18-24` |
| `requireAdminAccessContext()` | + erişim bağlamı; süper değilse ≥1 yetki şart | `lib/auth/admin-api.ts:26-41` |
| `requireSuperAdminSession()` | rol == SUPER_ADMIN | `lib/auth/admin-api.ts:43-48` |
| `requireAdminPermission(p)` | bağlam + `hasAdminPermission(p)` | `lib/auth/admin-api.ts:50-57` |
| `enforceAdminPageAccess(path)` | Server Component için; yetkisizse `/?error=forbidden` | `lib/auth/admin-api.ts:68-84` |
| `enforceSuperAdminPageAccess()` | Süper admin sayfaları | `lib/auth/admin-api.ts:87-92` |
| `rejectAdminCsrf(req)` | `isSameOriginRequest` değilse 403 | `lib/auth/admin-csrf.ts:6-11`, `lib/auth/csrf.ts:101-136` |
| `guardAdminMutation(req, p)` | CSRF + `requireAdminPermission` | `lib/auth/guard-admin-api.ts:21-32` |
| `guardAdminRead(p)` | sadece `requireAdminPermission` (CSRF yok) | `lib/auth/guard-admin-api.ts:35-39` |
| `isAdminAutomationAuthorized(req)` | `Authorization: Bearer $ADMIN_SECRET` eşitliği | `lib/auth/guard-admin-api.ts:13-18` |
| `guardAdminAutomationOrMutation(req, p)` | ADMIN_SECRET varsa direkt geçer, yoksa `guardAdminMutation` | `lib/auth/guard-admin-api.ts:42-50` |

`enforceAdminPageAccess` kullanan sayfalar: **yalnızca** `app/admin/bannerlar/page.tsx:5` ve `app/admin/etkinlik-onay/page.tsx:9`. `enforceSuperAdminPageAccess`: `app/admin/yoneticiler/page.tsx:6`.

CSRF kuralı (`lib/auth/csrf.ts:101-136`): Origin beklenen listede (platform alt alanları dahil) → geçer; yabancı Origin → red; Referer veya `Sec-Fetch-Site: same-origin|same-site` → geçer. Not: `admin.` ve diğer platform alt alanları birbirleri için "same-origin" sayılır (`lib/auth/csrf.ts:16-37`).

### 1.6 ADMIN_SECRET (otomasyon)

- Sadece şu uçlarda geçerli (`guardAdminAutomationOrMutation` / `isAdminAutomationAuthorized`): `scrape-now` (GET+POST), `purge-all`, `purge-biletix`, `purge-bubilet`, `ai-edit`.
- `CRON_SECRET` ile karıştırılmamalı; `CRON_SECRET` `/api/cron/*` içindir (`lib/auth/guard-admin-api.ts:12`, `scripts/vercel-env-checklist.sh:47-48`).
- Ayarlar sayfasındaki ortam kontrolü ADMIN_SECRET'ın varlığını gösterir (`lib/config/env-status.ts:131-138`).
- ADMIN_SECRET ile çağrıldığında `scrape-now` POST her zaman senkron (`wait`) çalışır (`app/api/admin/scrape-now/route.ts:82-84`).

### 1.7 SUPER_ADMIN_EMAILS bootstrap

- `lib/auth/bootstrap-admins.ts:6-15`: `SUPER_ADMIN_EMAILS` (virgülle ayrılmış) → küçük harfe çevrilir. Env boşsa: **production'da boş liste**, geliştirmede koddaki sabit varsayılan e-posta (`lib/auth/bootstrap-admins.ts:3`).
- Giriş/senkron sırasında bu e-postalar otomatik `ROLE_SUPER_ADMIN` olur (`lib/auth/sync-user.ts:59-71`, `lib/services/users.ts:41,57`).
- Bootstrap süper adminin yetkileri değiştirilemez/kaldırılamaz (`lib/services/admin-access.ts:116-118`, `209-211`).
- `scripts/vercel-env-push.ts:147` env push'ta varsayılan bir değer yazar.

### 1.8 `scripts/set-admin.ts`

- Kullanım: `npm run set:admin -- <email> [admin|super]` (package.json `set:admin`, `.env.local` ile) — `scripts/set-admin.ts:3-6`.
- Son 10 kullanıcının e-posta/rolünü konsola basar (`scripts/set-admin.ts:20-29`), hedef kullanıcının rolünü günceller ve Firebase custom claims'i senkronlar (`scripts/set-admin.ts:48-53`).
- **Tuzak:** `admin` modu sadece `role=ROLE_ADMIN` yazar, `adminPermissions`'a dokunmaz → yetki listesi boş admin, layout'ta `?error=unauthorized` ile dışarı atılır (`app/admin/layout.tsx:17-19`). Sınırlı admin için `/yoneticiler` kullanın. Script en çok `super` modu için anlamlıdır.
- Script `.env.local`'daki `DATABASE_URL` hangi DB'yi gösteriyorsa onu değiştirir — production DB'ye bağlıysa production'ı değiştirir.

### 1.9 `/yoneticiler` ile admin atama akışı

- Sayfa: `app/admin/yoneticiler/page.tsx` (süper admin zorunlu, `:6`), bileşen `components/admin/admin-access-panel.tsx`.
- Atama: `POST /api/admin/access` → `assignAdminByEmail` (`lib/services/admin-access.ts:104-148`): kullanıcı **önceden kayıtlı olmalı**, süper admin olmamalı, ≥1 yetki; `role=ROLE_ADMIN` + `adminPermissions` yazılır.
- Düzenleme: `PATCH /api/admin/access/[userId]` → `updateAdminPermissions` (`lib/services/admin-access.ts:150-191`), yalnız `ROLE_ADMIN` hesaplar.
- Kaldırma: `DELETE /api/admin/access/[userId]` → `revokeAdminAccess` (`lib/services/admin-access.ts:193-227`): kendini kaldıramaz; organizatör sahibi ise `ROLE_ORGANIZER`, değilse `ROLE_USER`; `adminPermissions=[]`.
- `actorUserId` parametresi alınır ama **hiçbir yere yazılmaz** (audit yok) — `lib/services/admin-access.ts:107,153,195`.

---

## 2. Sayfa sayfa admin paneli

Sütunlar: **Menü yetkisi** = `ADMIN_NAV_PERMISSIONS` (sadece menüde görünürlük). **Sayfada zorlanan** = sayfa açılırken gerçekten kontrol edilen. **API yetkisi** = sayfanın çağırdığı uçların istediği yetki.

| URL (admin alt alanı) | Dosya | Menü yetkisi | Sayfada zorlanan | API yetkileri |
|---|---|---|---|---|
| `/` | `app/admin/page.tsx` | dashboard | yok (layout) | — (server) |
| `/kullanicilar` | `app/admin/kullanicilar/page.tsx` | users.view | yok | — (server) |
| `/organizatorler` | `app/admin/organizatorler/page.tsx` | organizers.view | yok | organizers.manage |
| `/etkinlikler` | `app/admin/etkinlikler/page.tsx` | events.view | yok | events.manage |
| `/etkinlikler/[id]` | `app/admin/etkinlikler/[id]/page.tsx` | (önek) events.view | yok | events.manage |
| `/etkinlik-onay` | `app/admin/etkinlik-onay/page.tsx` | events.approve | **events.approve** | events.approve |
| `/feed`, `/feed/yeni`, `/feed/[id]` | `app/admin/feed/*` | feed.view | yok | feed.view / feed.manage |
| `/kategoriler` | `app/admin/kategoriler/page.tsx` | categories.manage | yok | categories.manage |
| `/sehirler` | `app/admin/sehirler/page.tsx` | cities.manage | yok | cities.manage |
| `/mekanlar` | `app/admin/mekanlar/page.tsx` | venues.manage | yok | — (salt liste) |
| `/siparisler` | `app/admin/siparisler/page.tsx` | orders.view | yok | orders.refund |
| `/iade-islemleri` | `app/admin/iade-islemleri/page.tsx` | orders.refund | yok | orders.refund |
| `/biletler` | `app/admin/biletler/page.tsx` | tickets.view | yok | tickets.view / tickets.manage |
| `/islemler` | `app/admin/islemler/page.tsx` | transactions.view | yok | **orders.view** / orders.refund |
| `/analitik` | `app/admin/analitik/page.tsx` | analytics.view | yok | — (server) |
| `/raporlar` | `app/admin/raporlar/page.tsx` | analytics.view | yok | → `/muhasebe` redirect |
| `/bannerlar` | `app/admin/bannerlar/page.tsx` | banners.manage | **banners.manage** | banners.manage |
| `/muhasebe` (+ alt sayfalar) | `app/admin/muhasebe/*` | accounting.view | yok | **accounting.manage** (okuma dahil) |
| `/ayarlar` | `app/admin/ayarlar/page.tsx` | settings.manage | yok | settings.manage |
| `/yoneticiler` | `app/admin/yoneticiler/page.tsx` | (superAdminOnly) | **SUPER_ADMIN** | SUPER_ADMIN |

Sayfa sayısı: 24 `page.tsx` + `layout.tsx` + `admin-shell.tsx`.

### 2.1 `/` — Dashboard
- Dosya: `app/admin/page.tsx:9-44`.
- Gösterir: 4 kart (Toplam Kullanıcı, Organizatör [onaylı], Yaklaşan Etkinlik, Toplam Gelir), ödenmiş sipariş sayısı, etkinlik bazlı satış tablosu.
- Veri: `getAdminStats`, `getAdminEventsSalesOverview` (`lib/services/admin-dashboard.ts:78`, `:17`). Bileşen: `components/admin/admin-events-sales-table.tsx`.
- Aksiyon yok. `?error=forbidden` parametresi sayfada **gösterilmez** (sayfa `searchParams` okumuyor) — yetkisiz yönlendirmede operatör sessizce dashboard'a düşer.

### 2.2 `/kullanicilar` — Kullanıcılar
- `app/admin/kullanicilar/page.tsx:4-44`; veri `getAdminUsers(limit=100)` en yeni 100 kullanıcı (`lib/services/admin-dashboard.ts:105-122`).
- Kolonlar: Ad, E-posta, Rol, Organizatör, Kayıt. **Arama, sayfalama, aksiyon yok** (salt okunur). `users.manage` yetkisini kullanan hiçbir kod yok.

### 2.3 `/organizatorler` — Organizatörler
- `app/admin/organizatorler/page.tsx:5-24`, bileşen `components/admin/organizer-admin-panel.tsx`.
- Gösterir: ad/e-posta araması, Sahip, Etkinlik sayısı, Hizmet bedeli (özel oran veya varsayılan), Durum, Kayıt.
- Aksiyonlar → `PATCH /api/admin/organizers/[id]` (organizers.manage):
  - Durum: Onayla / Beklet / Askıya al (`components/admin/organizer-admin-panel.tsx:229-259`). `approved` yapılırsa sahibin rolü `ROLE_USER` ise `ROLE_ORGANIZER`'a yükseltilir (`lib/services/admin-dashboard.ts:207-231`).
  - Organizatöre özel hizmet bedeli (%) kaydet / varsayılana döndür (null) (`components/admin/organizer-admin-panel.tsx:80-100`, `lib/services/admin-dashboard.ts:233-236`).
- Not: İstemci `res.ok` kontrol etmeden listeyi iyimser günceller (`components/admin/organizer-admin-panel.tsx:66-78`) — 403 alınsa bile UI değişmiş görünür; sayfayı yenileyerek doğrulayın.
- Not: `canManageCommissions` (yalnız SUPER_ADMIN) tanımlı ama hiç kullanılmıyor (`lib/auth/permissions.ts:28-30`); komisyon değiştirmek için `organizers.manage` yeterli.

### 2.4 `/etkinlikler` — Etkinlik editörü listesi
- `app/admin/etkinlikler/page.tsx`. Filtreler: `kategori`, `sehir`, `tarih`, `q` (`EventFilters`, `:58`). Filtre yoksa yalnız yaklaşanlar; filtre varsa geçmiş dahil (`:35-40`).
- Kolonlar: kapak, başlık + "Sitede gör", tarih/saat, kategori, şehir, organizatör, durum (İptal/Yayında/Geçmiş).
- Aksiyonlar: **Düzenle** → `/etkinlikler/[id]` (`:129`); **İptal** → `CancelEventButton` (`:132`) → `POST /api/admin/events/[id]/cancel` (events.manage).
- İptal diyalog metni: "geri alınabilir … iade bildirimi ayrıca yapılmalıdır" (`components/admin/cancel-event-button.tsx:62-68`). Gerçekte admin API'sinde iptali geri alan bir alan yok (PATCH şemasında `status` yok, bkz. §6).

### 2.5 `/etkinlikler/[id]` — Etkinlik detay/düzenleme
- `app/admin/etkinlikler/[id]/page.tsx`: doğrudan Prisma ile etkinlik + bilet tipleri (`:19-30`); satılan bilet, kişi, ciro özetleri (`:32-42`).
- Bileşenler: `CancelEventButton variant="detail"` (`:82`), `AdminEventSaleDiscount` (`:212`, → `PATCH /api/admin/events/sale-discount`: yüzde veya BOGO kampanyası, bilet tipi seçimi, bitiş tarihi), `EventEditorForm` (`:237`).
- `EventEditorForm` (`components/admin/event-editor-form.tsx`): görsel yükleme `POST /api/admin/upload-image` (`:67`), kaydet `PATCH /api/admin/events/[id]` (`:109`), sil `DELETE /api/admin/events/[id]` (`:138`, confirm ile). Düzenlenebilir alanlar: başlık, açıklama, kısa açıklama, kapak, mekan, adres, şehir adı, kategori, tarih, fiyat, ücretsiz, öne çıkan, harici URL, etiketler (`app/api/admin/events/[id]/route.ts:15-29`).
- DELETE = soft delete + `status='draft'` (`app/api/admin/events/[id]/route.ts:167-180`).

### 2.6 `/etkinlik-onay` — Organizatör etkinlik onayı
- `app/admin/etkinlik-onay/page.tsx` (sayfa guard `events.approve`, `:9`), veri `listPendingInternalEvents` (`lib/services/event-approvals.ts:36`), seri etkinlikler tek satır + "(N seans)" (`lib/services/event-approvals.ts:60-73`).
- Aksiyonlar (`components/admin/event-approval-actions.tsx`): **Onayla** / **Reddet** (confirm) → `POST /api/admin/events/[id]/approve|reject`.
  - Onay: serinin tüm `pending` kayıtları `published` + `approvedAt`; her biri için onay e-postası (`lib/services/event-approvals.ts:77-101`).
  - Red: `pending → draft`; **e-posta yok**, gönderilen `reason` servise iletilmez, sadece yanıtta geri döner (`app/api/admin/events/[id]/reject/route.ts:27-36`, `lib/services/event-approvals.ts:105-123`).
- "Önizleme" linki `/etkinlik/<slug>` (yeni sekme).

### 2.7 `/feed`, `/feed/yeni`, `/feed/[id]` — Feed CMS
- Liste: `app/admin/feed/page.tsx` → `components/admin/feed-admin-dashboard.tsx`; veri `GET /api/admin/feed?status=&missingImage=&period=` (feed.view) → istatistik, haberler, editoryal kuyruk (`app/api/admin/feed/route.ts:71-85`).
- Dashboard aksiyonları (hepsi feed.manage):
  - **Yeni Haber** → `/feed/yeni`.
  - İstatistik kartları; "Kapaksız" ve "Kalite düşük" tıklanabilir filtreler; Top 10 görüntülenme grafiği.
  - Keşif kuyruğu: satır başı **AI İşle** (`action:'process-queue'`), **Kuyruğu Toplu İşle** (`process-batch`, 10'arlı döngü, en fazla 200 tur — `components/admin/feed-admin-dashboard.tsx:452-472`).
  - Haber satırı: Düzenle, "sourceUrl üzerinden og:image çek" (`fetch-cover`), "Koyu BiletFeed marka kapağı üret" (`generate-branded-cover`), "Kategori editörü ile AI yeniden yaz" (`POST /api/admin/feed/[id]/ai-regenerate` + PATCH), "Öne çıkarmayı kaldır" (PATCH `isFeatured:false`), **Yayınla** (kapaksızsa devre dışı), **Sil** (`DELETE /api/admin/feed/[id]`).
  - Toplu: **Öne çıkarmayı kaldır** (`bulk-unfeature`), **Seçilenleri Sil** (`bulk-delete` → soft delete + `archived`, `lib/services/feed.ts:973-975`).
- Editör (`components/admin/feed-editor-form.tsx`, `app/admin/feed/yeni/page.tsx`, `app/admin/feed/[id]/page.tsx`): kapak/galeri yükleme (`/api/admin/upload-image` scope=feed, `/api/admin/feed/upload`), **AI ile Oluştur (editör)** (`/api/admin/feed/ai-generate`), AI yeniden üret, durum seçimi (İncelemede / Yayında [kapaksızsa kapalı] / Taslak=`discovered`), Sil.
- Yalnız API'den erişilen (UI butonu yok) feed aksiyonları: `discover` (Tavily+RSS keşif, `app/api/admin/feed/route.ts:121-125`), `reset-failed` (`:151-159`), `fix-images`. Keşif ayrıca günlük cron ile çalışır (`vercel.json` `/api/cron/feed-discovery` 04:00 UTC).

### 2.8 `/kategoriler` ve `/sehirler`
- `app/admin/kategoriler/page.tsx` + `components/admin/category-admin-panel.tsx`; `app/admin/sehirler/page.tsx` + `components/admin/city-admin-panel.tsx`.
- Aksiyonlar: **Yeni** (slug, ad, görsel URL [+kategoride açıklama]) → **Kaydet**; satırda **Düzenle** → kaydet. İkisi de `POST /api/admin/categories|cities` → **slug üzerinden upsert** (`lib/services/admin-dashboard.ts:248-262`, `272-285`). Aynı slug girilirse mevcut kayıt güncellenir.
- **Silme yok.** Görsel yalnızca URL (yükleme alanı yok).

### 2.9 `/mekanlar`
- `app/admin/mekanlar/page.tsx:3-45`: `getAdminVenues` (en çok etkinlikli 200 mekan, `lib/services/admin-dashboard.ts:287-298`). Kolonlar: Mekan/slug, Şehir, Organizatör, Kapasite, Etkinlik, Adres. **Salt okunur.**
- Koltuk planı / AI taslak: admin API'si var (`POST /api/admin/venues/seat-plan?action=generate|confirm`, `app/api/admin/venues/seat-plan/route.ts`) ama **admin UI'da çağıran yok**. Operasyonel kullanım organizatör panelindedir (`components/organizator-panel/venues-manager.tsx:145,163` → `/api/organizer/venues/[id]/seat-plan`). AI hazır mı: `GET /api/admin/ai-status` → `seatPlanAiReady` (`app/api/admin/ai-status/route.ts:29`).
- `venues.manage` yetkisini kullanan kod yok.

### 2.10 `/siparisler`
- `app/admin/siparisler/page.tsx`: filtre `eventId`, `kategori` (`OrdersFilter`); en fazla 200 sipariş; özet istatistik için ayrıca 1000 sipariş çekilir (`:37-58`).
- Satır aksiyonu `AdminOrderActions` (`:144`; yalnızca `status==='paid'`, `components/admin/admin-order-actions.tsx:18-20`):
  - **İptal** → `{cancelOnly:true}`: biletler parasız iptal, stok açılır.
  - **İade** → `{fallbackBankRefund: total>0}`: PSP iadesi + bilet iptali; PSP başarısız ise 422 `needsBankRefund` → istemci hesap sahibi + IBAN sorar ve tekrar dener (`components/admin/admin-order-actions.tsx:41-55`).
- Link: "İade talepleri / banka kuyruğu" → `/iade-islemleri`.

### 2.11 `/iade-islemleri`
- `app/admin/iade-islemleri/page.tsx` → `components/admin/admin-refund-ops-panel.tsx`.
- Üstte **Finansal kontrol merkezi** (GÖREV 03, dalda): `components/admin/admin-finance-queue-panel.tsx` + `admin-finance-control-center.tsx`, veri `GET /api/admin/finance?…filtreler`. Metrikler: doğrulanmış tahsilat, başarılı iade, net müşteri tahsilatı (kâr/ödeme/banka neti değil), bekleyen/belirsiz iade, iade gerektiren sipariş, biletsiz ödeme, açık mutabakat farkları, başarılı mutabakat sayısı ve son zamanı. Filtreler: tarih (İstanbul), etkinlik, organizatör, sipariş/tahsilat/iade/mutabakat durumu, sağlayıcı, işlem no. Bulgu işlemleri ve manuel mutabakat çalıştırma `accounting.manage`; okuma `orders.refund`; REPAIR ek olarak `orders.refund` + `RECONCILIATION_REPAIR_ENABLED`.
- Bölüm 1 — Organizatör iade talepleri (`GET /api/admin/refund-requests?status=pending`): **Onayla** (isteğe bağlı IBAN girişi) / **Reddet** → `POST /api/admin/refund-requests` → `reviewOrganizerRefundRequest` → onayda `processOrderRefund({fallbackBankRefund:true})` (`lib/services/bank-refund.ts:159-172`).
- Bölüm 2 — Banka EFT iade kuyruğu (`GET /api/admin/bank-refunds`): **Gönderildi** (`pending→sent`), **Tamamla** (EFT ref sorulur, `→completed`) → `PATCH /api/admin/bank-refunds` (`components/admin/admin-refund-ops-panel.tsx:63-81`). API `cancelled` durumunu da kabul eder ama UI'da buton yok.

### 2.12 `/biletler`
- `app/admin/biletler/page.tsx` → `components/admin/ticket-search.tsx`: kod / isim / e-posta / token ile arama (`GET /api/admin/tickets?q=`, tickets.view).
- Aksiyonlar (`POST /api/admin/tickets/[ticketId]`, tickets.manage): **Giriş** (`force_check_in`), **İptal** (yalnız VALID; `CANCELLED` + stok iadesi, **para iadesi yok** — `lib/services/ticket-ops.ts:23-40`), **QR Yenile** (`regenerate_qr`).

### 2.13 `/islemler`
- `app/admin/islemler/page.tsx` → `components/admin/orders-panel.tsx`: `GET /api/admin/orders` (**orders.view** ister) — son 200 sipariş, sağlayıcı, ödeme ID, işlem kaydı; **Yenile**; ödenmiş siparişte **İade** (`{reason:'Admin iade'}`, banka yedeği yok).
- Menü yetkisi `transactions.view` ama API `orders.view` ister → yalnız `transactions.view` verilmiş admin boş liste + hata görür. Metin: "Ödeme kuruluşu iadeleri API bağlandığında otomatik işlenecek" (`components/admin/orders-panel.tsx` başlık metni) — eski/yanıltıcı ifade.

### 2.14 `/analitik` ve `/raporlar`
- `app/admin/analitik/page.tsx`: sekmeler `?tab=business|traffic`, `?range=`; iş metrikleri `getAdminAnalytics` (`lib/services/admin-dashboard.ts:302+`), trafik `getTrafficAnalyticsBundle` (`lib/services/site-analytics`). Bileşenler `components/admin/analytics/analytics-tabs.tsx`, `traffic-analytics-panel.tsx`. Aksiyon yok.
- `/raporlar` → `/muhasebe`'ye redirect (`app/admin/raporlar/page.tsx:4-6`).

### 2.15 `/bannerlar` — Ana sayfa bannerları
- `app/admin/bannerlar/page.tsx` (sayfa guard `banners.manage`, `:5`) → `components/admin/banner-admin-panel.tsx`.
- Oluşturma formu: Etkinlik ara (opsiyonel, `GET /api/admin/banners/events`), Başlık*, Alt başlık, Şehir (boş = tüm şehirler), Mobil/Tablet/Web görsel* (`AdminImageSourceField`: URL veya yükleme `scope=banners`), Link (boşsa etkinlik linki), Sabit (o şehirde carousel dönmez).
- Liste: şehir değiştirme, Yukarı/Aşağı taşı (`POST /api/admin/banners/reorder`), Aktif/pasif, Sil (soft — `softDeleteHomeBanner`, `lib/services/home-banners.ts:235`).
- Şema: `app/api/admin/banners/route.ts:14-26`.

### 2.16 `/muhasebe` — Muhasebe
- `app/admin/muhasebe/page.tsx`; sekmeler (`components/admin/muhasebe-tabs.tsx`): `satis` (Satış özeti), `faturalar`, `hakedis`, `vergi` (Vergi & raporlar), `operasyon` (Mutabakat & gider), `izleme`.
  - **satis:** organizatör finans tablosu (`OrganizerFinanceTable`) → `/muhasebe/[organizerId]` (gelecek/geçmiş etkinlikler) → `/muhasebe/[organizerId]/etkinlik/[eventId]` (Etkinlik P&L, giderler, bilet/davetiye kategorileri, satış detayları, hakediş kayıtları).
  - **faturalar:** Paraşüt panosu (`InvoiceGibTable providerMode="parasut"`). Sayfa yüklenirken `archiveLegacyGibInvoices()` çalışır (**GET'te yazma yan etkisi**, `app/admin/muhasebe/page.tsx:250`). Satır aksiyonları: Detay, PDF, Belge tipi (e-Arşiv / e-Fatura; öneriden farklıysa confirm), **Gönder / Paraşüt'e gönder / Tekrar gönder** (`submit-einvoice`), **İade gönder** (credit), **İptal** (confirm; e-Arşiv 7 gün kuralı), **Mükellef kontrol** (`taxpayer-check`), **SMS gönder** + kod **Onayla** (`sms-start`/`sms-confirm`), kesim tarihi (`issued-at`).
  - **hakedis:** `PayoutActionsTable`: "Ödeme ref" girilip **Ödendi** (`mark-paid`) veya **İptal** (`cancel`); dışa aktarım `hakedis`.
  - **vergi:** KDV özeti; dışa aktarım `kdv`, `ba-bs` (`components/admin/accounting-export-buttons.tsx` → `GET /api/admin/accounting/export?type=`).
  - **operasyon:** Ödeme mutabakatı (Stripe, iyzico, PayTR, mock), giderler (`AccountingExpensesPanel`: ekle/düzenle/sil → `/api/admin/accounting/expenses*`).
  - **izleme:** E-posta teslimatı, **Denetim izi** (`AccountingAuditLog`, değişmez muhasebe logu).
- Tüm muhasebe API'leri — okuma (PDF, detay, export, gider listesi) dahil — `accounting.manage` ister. `accounting.view` yetkisi hiçbir API'de kullanılmıyor → yalnız `accounting.view` olan admin sayfayı görür ama PDF/export/detay alamaz.

### 2.17 `/ayarlar` — Sistem ayarları / bakım
- `app/admin/ayarlar/page.tsx` → `components/admin/system-settings-panel.tsx`.
- **Varsayılan Hizmet Bedeli** (`CommissionSettingsCard`): % gir → `PATCH /api/admin/settings/commission` (0–1 oran, settings.manage).
- "Panelden düzenleme **yakında**" uyarısı: diğer ayarlar env değişkenleriyle (Vercel) yönetilir (`components/admin/system-settings-panel.tsx:37-46`).
- Ortam Durumu (env check'leri: ok/warn/fail), yapılandırma bölümleri (değerler maskeli; ör. IBAN "•••• ayarlı" — `lib/config/admin-settings-snapshot.ts:67`).
- **Bakım İşlemleri** (`components/admin/admin-maintenance-panel.tsx`): "Etkinlik Kurallarını Seed Et" → `POST /api/admin/seed-event-rules` (settings.manage).
- Bilgi: `npm run setup:check`, `npm run deploy:checklist`.

### 2.18 `/yoneticiler` — Admin yönetimi (bkz. §1.9)
- "Yeni Admin Ata": e-posta + yetki seçici (`PermissionPicker`, grup bazlı) → **Admin Olarak Ata**. "Mevcut Yöneticiler": süper admin için "Tüm yetkiler" rozeti; diğerleri için Düzenle / Kaldır.

### 2.19 Kullanılmayan / stub bileşenler
- `components/admin/scrape-now-button.tsx` (`ScrapeNowButton`, `:67`) **hiçbir sayfada kullanılmıyor** → panelde "Şimdi scrape et" butonu yok.
- `components/admin/placeholder-page.tsx` admin sayfalarında kullanılmıyor.
- UI karşılığı olmayan admin API'leri: `ai-edit`, `ai-status`, `publish-pending`, `recategorize`, `sync-event-counts`, `fix-categories`, `fix-city-names`, `test-email`, `purge-*`, `scrape-now`, `venues/seat-plan`, `events` (GET liste ve `events/[id]` GET), `me/access` — yalnızca curl/otomasyon ile çağrılabilir.

---

## 3. `app/api/admin` uç tablosu (57 route dosyası)

Guard kısaltmaları: **M(p)** = `guardAdminMutation` (CSRF + yetki p); **R(p)** = `guardAdminRead` (yetki p, CSRF yok); **A/M(p)** = ADMIN_SECRET **veya** M(p); **RP(p)** = `requireAdminPermission(p)` (+ elle `isSameOriginRequest`); **SA** = `requireSuperAdminSession` (+ CSRF mutasyonda).

| # | Metot | Yol | Amaç | Guard |
|---|---|---|---|---|
| 1 | GET | `/api/admin/access` | Admin listesi | SA |
| 2 | POST | `/api/admin/access` | E-posta ile admin ata | SA + CSRF |
| 3 | PATCH | `/api/admin/access/[userId]` | Yetkileri güncelle | SA + CSRF |
| 4 | DELETE | `/api/admin/access/[userId]` | Admin yetkisini kaldır | SA + CSRF |
| 5 | GET | `/api/admin/me/access` | Oturumdaki adminin yetkileri | `requireAdminAccessContext` |
| 6 | GET | `/api/admin/accounting/expenses` | Gider listesi | R(accounting.manage) |
| 7 | POST | `/api/admin/accounting/expenses` | Gider ekle | M(accounting.manage) |
| 8 | PATCH | `/api/admin/accounting/expenses/[expenseId]` | Gider güncelle | M(accounting.manage) |
| 9 | DELETE | `/api/admin/accounting/expenses/[expenseId]` | Gider sil | M(accounting.manage) |
| 10 | GET | `/api/admin/accounting/export?type=kdv\|ba-bs\|payouts\|hakedis` | CSV/dışa aktarım | R(accounting.manage) |
| 11 | GET | `/api/admin/accounting/invoices/[invoiceId]` | Fatura detayı | R(accounting.manage) |
| 12 | GET | `/api/admin/accounting/invoices/[invoiceId]/pdf` | Fatura PDF | R(accounting.manage) |
| 13 | POST | `/api/admin/accounting/invoices/[invoiceId]/cancel` | Fatura iptali (kanal) | M(accounting.manage) |
| 14 | PATCH | `/api/admin/accounting/invoices/[invoiceId]/document-type` | e-Arşiv/e-Fatura tipi | M(accounting.manage) |
| 15 | PATCH | `/api/admin/accounting/invoices/[invoiceId]/issued-at` | Kesim tarihi | M(accounting.manage) |
| 16 | POST | `/api/admin/accounting/invoices/[invoiceId]/sms-start` | GİB SMS imza başlat | M(accounting.manage) |
| 17 | POST | `/api/admin/accounting/invoices/[invoiceId]/sms-confirm` | SMS kodu onayla | M(accounting.manage) |
| 18 | POST | `/api/admin/accounting/invoices/[invoiceId]/submit-einvoice` | e-Fatura/e-Arşiv gönder / tekrar gönder | M(accounting.manage) |
| 19 | POST | `/api/admin/accounting/invoices/[invoiceId]/taxpayer-check` | Mükellef sorgusu | M(accounting.manage) |
| 20 | POST | `/api/admin/accounting/payouts/[payoutId]/mark-paid` | Hakedişi ödendi işaretle (ref zorunlu) | M(accounting.manage) |
| 21 | POST | `/api/admin/accounting/payouts/[payoutId]/cancel` | Hakediş iptali | M(accounting.manage) |
| 22 | POST | `/api/admin/ai-edit` | Pending (scraper) etkinlikleri AI ile onayla/reddet (limit ≤500) | A/M(events.manage) |
| 23 | GET | `/api/admin/ai-status` | AI sağlayıcı hazır mı | R(events.manage) |
| 24 | GET | `/api/admin/bank-refunds` | Banka iade kuyruğu | R(orders.refund) |
| 25 | PATCH | `/api/admin/bank-refunds` | Kuyruk durumu (pending/sent/completed/cancelled) | M(orders.refund) |
| 26 | GET | `/api/admin/banners` | Banner listesi | RP(banners.manage) |
| 27 | POST | `/api/admin/banners` | Banner oluştur | RP(banners.manage) + CSRF |
| 28 | PATCH | `/api/admin/banners/[id]` | Banner güncelle | RP(banners.manage) + CSRF |
| 29 | DELETE | `/api/admin/banners/[id]` | Banner soft sil | RP(banners.manage) + CSRF |
| 30 | GET | `/api/admin/banners/events` | Banner için etkinlik arama | RP(banners.manage) |
| 31 | POST | `/api/admin/banners/reorder` | Sıralama | RP(banners.manage) + CSRF |
| 32 | POST | `/api/admin/categories` | Kategori upsert (slug) | M(categories.manage) |
| 33 | POST | `/api/admin/cities` | Şehir upsert (slug) | M(cities.manage) |
| 34 | GET | `/api/admin/events` | Editör etkinlik listesi | R(events.view) |
| 35 | GET | `/api/admin/events/[id]` | Etkinlik detayı | R(events.view) |
| 36 | PATCH | `/api/admin/events/[id]` | Etkinlik düzenle | M(events.manage) |
| 37 | DELETE | `/api/admin/events/[id]` | Soft delete + draft | M(events.manage) |
| 38 | POST | `/api/admin/events/[id]/approve` | Onayla (seri) + e-posta | RP(events.approve) + CSRF |
| 39 | POST | `/api/admin/events/[id]/reject` | Reddet → draft | RP(events.approve) + CSRF |
| 40 | POST | `/api/admin/events/[id]/cancel` | `status=cancelled` (iade yok) | M(events.manage) |
| 41 | PATCH | `/api/admin/events/sale-discount` | Satış indirimi/BOGO | M(events.manage) |
| 42 | GET | `/api/admin/feed` | Feed istatistik + liste + kuyruk | R(feed.view) |
| 43 | POST | `/api/admin/feed` | `action`: create, discover, process-batch, reset-failed, fetch-cover, generate-branded-cover, fix-images, bulk-delete, bulk-unfeature, process-queue; action yoksa `{postId}` yayınla | M(feed.manage) |
| 44 | GET | `/api/admin/feed/[id]` | Haber detayı | R(feed.view) |
| 45 | PATCH | `/api/admin/feed/[id]` | Haber güncelle | M(feed.manage) |
| 46 | DELETE | `/api/admin/feed/[id]` | Haber sil | M(feed.manage) |
| 47 | POST | `/api/admin/feed/[id]/ai-regenerate` | AI yeniden üret (taslak döner) | M(feed.manage) |
| 48 | POST | `/api/admin/feed/ai-generate` | AI ile yeni haber taslağı | M(feed.manage) |
| 49 | POST | `/api/admin/feed/upload` | Feed medya yükleme | M(feed.manage) |
| 50 | POST | `/api/admin/fix-categories[?recategorize=1]` | Sabit kategori adlarını düzelt (+yeniden eşle) | M(categories.manage) |
| 51 | POST | `/api/admin/fix-city-names` | Sabit şehir adlarını düzelt | M(cities.manage) |
| 52 | GET | `/api/admin/orders` | Son 200 sipariş | R(orders.view) |
| 53 | POST | `/api/admin/orders/[orderId]/refund` | İade / parasız iptal / kısmi (ticketIds) / banka yedeği | M(orders.refund) |
| 54 | PATCH | `/api/admin/organizers/[id]` | Durum + özel komisyon | M(organizers.manage) |
| 55 | POST | `/api/admin/publish-pending` | **Tüm** pending external etkinlikleri published yap | M(events.approve) |
| 56 | POST | `/api/admin/purge-all` | **Tüm external etkinlikleri ve bağlı sipariş/fatura/hakedişleri kalıcı sil** | A/M(events.scrape) |
| 57 | POST | `/api/admin/purge-biletix` | BILETIX etkinliklerini soft sil | A/M(events.scrape) |
| 58 | POST | `/api/admin/purge-bubilet` | BUBILET etkinliklerini **hard delete** | A/M(events.scrape) |
| 59 | POST | `/api/admin/recategorize` | Yayındaki etkinlikleri yeniden kategorile | M(events.manage) |
| 60 | GET | `/api/admin/refund-requests?status=` | Organizatör iade talepleri | R(orders.refund) |
| 61 | POST | `/api/admin/refund-requests` | Talep onay/red | M(orders.refund) |
| 62 | GET | `/api/admin/scrape-now?runId=` | Scrape çalışma durumu | ADMIN_SECRET veya R(events.scrape) |
| 63 | POST | `/api/admin/scrape-now[?wait=1]` | Scraper'ı başlat (arka plan / senkron) | A/M(events.scrape) |
| 64 | POST | `/api/admin/seed-event-rules` | Etkinlik kural kataloğu seed | M(settings.manage) |
| 65 | GET | `/api/admin/settings/commission` | Varsayılan komisyon | R(settings.manage) |
| 66 | PATCH | `/api/admin/settings/commission` | Varsayılan komisyon (0–1) | M(settings.manage) |
| 67 | POST | `/api/admin/sync-event-counts` | Şehir/kategori eventCount yenile | M(events.manage) |
| 68 | POST | `/api/admin/test-email` | Oturum e-postasına Resend test maili | M(settings.manage) |
| 69 | GET | `/api/admin/tickets?q=` | Bilet arama | R(tickets.view) |
| 70 | POST | `/api/admin/tickets/[ticketId]` | force_check_in / cancel / regenerate_qr | M(tickets.manage) |
| 71 | POST | `/api/admin/upload-image` | Görsel yükle (scope events/feed/banners → events.manage/feed.manage/banners.manage), ≤5 MB, içerik doğrulamalı | M(scope'a göre) |
| 72 | POST | `/api/admin/venues/seat-plan?action=generate\|confirm` | Mekan koltuk planı AI taslağı / onay | M(events.manage) |

(57 `route.ts` dosyası, metot bazında 72 handler.) Kaynak satırları için her dosyanın guard satırı: ör. `app/api/admin/purge-all/route.ts:18`, `app/api/admin/scrape-now/route.ts:38-41,72`, `app/api/admin/orders/[orderId]/refund/route.ts:24`.

---

## 4. Operasyon playbook'ları (koddan türetilmiş)

### 4.1 Organizatörün etkinliğini onaylama
1. (Ön koşul) Organizatör onaylı olmalı: `/organizatorler` → ilgili satır **Onayla** (sahip `ROLE_USER` ise `ROLE_ORGANIZER` olur — `lib/services/admin-dashboard.ts:213-225`).
2. `/etkinlik-onay` aç (yetki: `events.approve`).
3. **Önizleme** ile `/etkinlik/<slug>`'ı kontrol et (görsel, tarih, fiyat, mekan, kurallar).
4. **Onayla** → serinin tüm pending seansları `published`, `approvedAt` set, organizatöre onay e-postası (`lib/services/event-approvals.ts:77-101`).
5. Gerekirse **Reddet** → `draft`'a döner. Organizatöre otomatik e-posta/gerekçe **gitmez** → gerekçeyi ayrıca iletin.
6. Yayın sonrası düzeltme: `/etkinlikler` → **Düzenle**.

### 4.2 Etkinliği iptal etme ve alıcılara iade
> Tek tıkla "iptal + toplu iade" yoktur.
1. `/etkinlikler` (veya detay) → **İptal** → onay. Sonuç: sadece `status='cancelled'` (`app/api/admin/events/[id]/cancel/route.ts:28-31`). Bilet geçerliliği, iade, e-posta tetiklenmez.
2. `/siparisler?eventId=<id>` ile etkinliğin siparişlerini listeleyin (filtre `OrdersFilter`).
3. Her `paid` sipariş için **İade**:
   - PSP iadesi başarılıysa biletler `REFUNDED`, stok geri, tüm biletler bittiyse sipariş/işlem `refunded`; arka planda muhasebe (iade/credit note) + iade e-postası (`lib/services/order-refund.ts:227-282`).
   - PSP başarısızsa IBAN istenir → `BankRefundRequest` oluşur.
   - Ücretsiz/davetiye siparişlerinde iade otomatik "tickets_only" olur (`lib/services/order-refund.ts:132-159`).
4. `/iade-islemleri` → Banka kuyruğu: EFT yapıldıkça **Gönderildi** → **Tamamla** (EFT ref).
5. Muhasebe kontrolü: `/muhasebe?tab=faturalar` → iade (credit) satırları için gerekiyorsa **İade gönder**.
6. Dikkat: İptali geri almak için admin UI/API'de alan yok (diyalog "geri alınabilir" dese de). Gerekirse organizatör paneli veya DB müdahalesi gerekir.

### 4.3 Tek sipariş iadesi
- Tam iade: `/siparisler` → satır **İade** (`orders.refund`). Para iadesi istemiyorsanız **İptal** (`cancelOnly`, biletler iptal + stok açılır).
- `/islemler` → **İade** de aynı ucu çağırır, ancak banka yedeği göndermez; PSP başarısızsa hata döner (`components/admin/orders-panel.tsx:43-58`).
- Kısmi iade (belirli biletler): UI yok; API `ticketIds` alır (`app/api/admin/orders/[orderId]/refund/route.ts:8`).
- Kullanılmış (USED) biletler için para iadesi politika gereği kapalı; `cancelOnly` veya kısmi VALID gerekir (`lib/services/order-refund.ts:98-100`).
- Organizatör kaynaklı talepler: `/iade-islemleri` → **Onayla/Reddet**.

### 4.4 Başarısız e-faturayı yeniden gönderme
1. `/muhasebe?tab=faturalar` (API yetkisi `accounting.manage`).
2. Hatalı satırda hata kategorisi/mesajı görülür (`classifyGibError`, `evaluateGibSendEligibility`).
3. Gerekirse **Mükellef kontrol** (VKN e-Fatura mükellefi mi) ve **Belge tipi**'ni düzelt (önerilen tipten farklıysa onay sorulur).
4. **Tekrar gönder** → `POST submit-einvoice {force:true, documentType, overrideConfirmed:true}`. Uygunsuzsa 409 (`blocked`, gerekçe), sağlayıcı hatasında 502 (`app/api/admin/accounting/invoices/[invoiceId]/submit-einvoice/route.ts:70-101`).
5. e-Arşiv portal SMS akışında: **SMS gönder** → gelen kodu gir → **Onayla**.
6. İzleme sekmesinde Denetim izi/e-posta teslimatını kontrol et.

### 4.5 Organizatör hakedişini ödendi işaretleme
1. Bankadan EFT'yi yapın, referans numarasını alın.
2. `/muhasebe?tab=hakedis` → satırda "Ödeme ref" alanına referansı yazın → **Ödendi**.
3. Sadece `pending`/`scheduled` hakediş ödenebilir; iptal/başarısız olanlar reddedilir; zaten `paid` ise idempotent (`lib/accounting/commission.ts:96-106`).
4. Hatalı kayıt: **İptal** (`reason: 'admin_cancel'`).
5. Dökümler: Hakediş dışa aktarımı (`export?type=hakedis`).

### 4.6 Ana sayfa bannerı ekleme
1. `/bannerlar` (yetki `banners.manage`).
2. (Opsiyonel) Etkinlik ara → seç (link boş kalırsa etkinlik linki kullanılır).
3. Başlık*, alt başlık, şehir (boş = tüm şehirler).
4. Mobil, Tablet, Web görselleri* — URL veya yükleme (Firebase Storage gerekir; yoksa 503 "Storage yapılandırılmamış" — `app/api/admin/upload-image/route.ts:28-30`).
5. "Sabit" işaretlenirse o şehirde carousel dönmez.
6. Kaydet; ardından yukarı/aşağı ile sırala, aktif/pasif yap.

### 4.7 Şehir / kategori ekleme
1. `/sehirler` (cities.manage) veya `/kategoriler` (categories.manage) → **Yeni**.
2. slug (ör. `istanbul`, `muzik`), görünen ad, görsel URL (+ kategoride açıklama) → **Kaydet**.
3. Aynı slug varsa kayıt **güncellenir** (upsert). Silme yok.
4. Etkinlik sayıları güncel değilse: `POST /api/admin/sync-event-counts` (UI yok) veya `npm run events:sync-counts`.

### 4.8 Sınırlı yetkili admin oluşturma
1. Kişi önce `biletfeed.com`'a kayıt olmalı/giriş yapmalı.
2. Süper admin `/yoneticiler` → e-posta + yetki kutuları → **Admin Olarak Ata**.
3. Değişiklik anında etkilidir (rol DB'den çözülür).
4. **Uyarı (bkz. §6.1):** Sayfa seviyesinde zorlama zayıf olduğu için herhangi bir yetki verilen admin; kullanıcılar, siparişler, muhasebe, analitik, ayarlar sayfalarını URL ile **görüntüleyebilir** (mutasyonlar API'de korunur). Hassas veriye erişmemesi gereken kişiye admin vermeyin.
5. Öneri (koddan çıkarım, resmi şablon yoktur): İçerik editörü = `feed.view, feed.manage, banners.manage`; Destek = `orders.view, orders.refund, tickets.view, tickets.manage`; Muhasebe = `accounting.view, accounting.manage, orders.view`. `/islemler` için `orders.view` da gerekir; `/muhasebe` okumaları için `accounting.manage` gerekir.
6. `admins.manage` vermek işe yaramaz; admin yönetimi yalnız SUPER_ADMIN'e açık (`app/api/admin/access/route.ts:22,34`).
7. Süper admin yapmak: `SUPER_ADMIN_EMAILS` env + yeniden giriş, veya `npm run set:admin -- <email> super`.

### 4.9 Scraper'ı elle çalıştırma
- Ön koşul: `SCRAPER_ENABLED=true` (varsayılan kapalı; değilse 403 — `lib/config/features.ts:5-6`, `app/api/admin/scrape-now/route.ts:75-80`).
- Panelde buton **yok** (`ScrapeNowButton` kullanılmıyor).
- Seçenekler:
  1. Otomasyon: `POST /api/admin/scrape-now` + `Authorization: Bearer $ADMIN_SECRET` → senkron, sonuç `stats` ile döner (maxDuration 300 sn).
  2. Admin oturumu (tarayıcı, `events.scrape`): `POST /api/admin/scrape-now` → `runId` döner, arka planda (`after`) çalışır; durum `GET /api/admin/scrape-now?runId=…` (`ScrapeRun` tablosu).
  3. Cron tetikleme: `npm run cron:trigger` → `/api/cron/scrape-events` (CRON_SECRET) — `scripts/trigger-cron.ts:9-13`.
  4. Yerel script: `npm run scrape:run` (`.env.local` DB'sine yazar!).
- Zamanlanmış: `vercel.json` cron `/api/cron/scrape-events` her gün 18:00 UTC.
- Sonrası: pending external etkinlikler için `POST /api/admin/ai-edit` (AI onay/red) veya `POST /api/admin/publish-pending` (hepsini yayınla — dikkat).

### 4.10 Feed AI taslaklarını yönetme
1. `/feed` → "Bekleyen keşif" kuyruğu: tek öğe **AI İşle** veya **Kuyruğu Toplu İşle** (10'lu gruplar).
2. Oluşan haberleri listede "Kapaksız" / "Kalite düşük" filtreleriyle tarayın.
3. Kapaksızlar: "og:image çek" (`fetch-cover`) veya "marka kapağı üret" (`generate-branded-cover`). Kapak olmadan Yayınla/öne çıkar engellidir.
4. Metin zayıfsa: "Kategori editörü ile AI yeniden yaz" veya editörde **AI ile Oluştur**.
5. **Yayınla** veya editörde durum: İncelemede / Yayında / Taslak.
6. Hatalı kuyruk öğeleri: `POST /api/admin/feed {action:'reset-failed'}` (UI yok).
7. Toplu temizlik: seçip **Seçilenleri Sil** (soft, `archived`) veya **Öne çıkarmayı kaldır**.
8. Raporlama: `npm run feed:quality-report`, `npm run feed:flag-coverless` (varsayılan dry-run).

---

## 5. Admin ile ilgili script'ler ve npm komutları

| npm script | Komut | Ne yapar |
|---|---|---|
| `set:admin` | `tsx scripts/set-admin.ts` | Rol ata (admin/super) + Firebase claims (§1.8) |
| `setup:check` | `tsx scripts/setup-check.ts` | Kurulum/env kontrolü |
| `deploy:checklist` | `sh scripts/vercel-env-checklist.sh` | Gerekli env listesi (ADMIN_SECRET, CRON_SECRET…) |
| `deploy:env` | `tsx scripts/vercel-env-push.ts` | Vercel env push (SUPER_ADMIN_EMAILS dahil, `:147`) |
| `scrape:run` | `tsx scripts/scrape-events.ts` | Manuel scraper |
| `cron:trigger` | `tsx scripts/trigger-cron.ts [job]` | `/api/cron/<job>` tetikle (varsayılan scrape-events) |
| `cron:seed-rules` | `trigger-cron.ts seed-event-rules` | Kural seed cron'u |
| `seed:event-rules` | `tsx scripts/seed-event-rules.ts` | Kural kataloğu seed (UI karşılığı `/ayarlar` bakım) |
| `events:purge-scraped` | `tsx scripts/purge-scraped-events.ts` | Tüm external etkinlikleri sil (purge-all ile aynı servis) |
| `events:rescrape` | purge + scrape | Sil ve yeniden kazı |
| `events:sync-counts` | `tsx scripts/sync-event-counts.ts` | Şehir/kategori sayaçları |
| `events:remove-mocks` | `tsx scripts/remove-mock-events.ts` | Seed/demo etkinlikleri sil |
| `event-stats` | `tsx scripts/event-stats.ts` | Etkinlik istatistikleri |
| `feed:quality-report` | `tsx scripts/feed-quality-report.ts` | Feed kalite özeti |
| `feed:flag-coverless` | `tsx scripts/feed-flag-coverless.ts` | Kapaksız yayınları işaretle (dry-run varsayılan) |
| `invitations:cancel-seats` | `tsx scripts/cancel-invitations-by-seats.ts` | Koltuk aralığındaki davetiyeleri iptal |
| `seatplan:sync-antalya` | `tsx scripts/sync-antalya-seat-plan.ts` | Özel koltuk planı senkronu |

npm script'i olmayan, doğrudan `npx dotenv -e .env.local -- tsx scripts/<x>.ts` ile çalışanlar: `create-gate-code.ts`, `regenerate-ticket-tokens.ts`, `inspect-recent-invoices.ts`, `parasut-test-submit.ts`, `test-gib-*.ts`, `create-app-review-demo.ts` vb.
Tümü `.env.local`'daki DB'ye yazar — üretim DB'si bağlıysa üretimi değiştirir.

---

## 6. Boşluklar ve riskler (doğrulanmış)

### 6.1 Sayfa seviyesinde yetki zorlaması yalnızca 3 sayfada
- `enforceAdminPageAccess` sadece `app/admin/bannerlar/page.tsx:5`, `app/admin/etkinlik-onay/page.tsx:9`; `enforceSuperAdminPageAccess` `app/admin/yoneticiler/page.tsx:6`.
- Diğer server sayfaları veriyi doğrudan servislerle çeker: `kullanicilar` (tüm e-postalar), `siparisler`, `muhasebe` (+ organizatör/etkinlik P&L), `analitik`, `organizatorler`, `mekanlar`, `kategoriler`, `sehirler`, `ayarlar`, `etkinlikler/[id]`, `feed/[id]`. Layout sadece "admin + ≥1 yetki" kontrol eder (`app/admin/layout.tsx:14-19`).
- Sonuç: ör. yalnız `feed.view` yetkili bir admin `/kullanicilar` veya `/muhasebe` URL'sini yazarak verileri **görebilir**. Mutasyonlar API guard'ları sayesinde engellenir.
- `resolveAdminPathPermission` (`lib/auth/admin-permissions.ts:231-241`) hazır; her sayfaya `enforceAdminPageAccess` eklemek ya da layout'ta pathname bazlı kontrol yapmak çözüm olur.

### 6.2 Kullanılmayan / tutarsız yetkiler
- `users.view`, `users.manage`, `organizers.view`, `venues.manage`, `transactions.view`, `analytics.view`, `accounting.view`, `admins.manage` hiçbir API guard'ında kullanılmıyor (yalnız menü eşlemesi) — doğrulama: `grep` ile `admin-permissions.ts` dışında eşleşme yok.
- `/islemler` menüsü `transactions.view`, API'si `orders.view` (`app/api/admin/orders/route.ts:6`).
- `/muhasebe` menüsü `accounting.view`, okuma API'leri `accounting.manage` (`app/api/admin/accounting/invoices/[invoiceId]/pdf/route.ts:11`, `export/route.ts:24`).
- `admins.manage` atanabilir ama admin yönetimi SUPER_ADMIN'e kilitli (`app/api/admin/access/route.ts:22`).
- `canManageCommissions` (SUPER_ADMIN) tanımlı ama kullanılmıyor (`lib/auth/permissions.ts:28-30`); komisyon `organizers.manage` ile değişir (`app/api/admin/organizers/[id]/route.ts:15,27-29`).

### 6.3 Yıkıcı uçlar
- `POST /api/admin/purge-all`: tüm `listingType='external'` etkinlikleri ve bağlı **siparişleri, faturaları, hakedişleri, işlemleri, biletleri** transaction içinde **kalıcı siler** (`lib/services/purge-scraped-events.ts:40,49,58,83`). Onay adımı yok; ADMIN_SECRET veya `events.scrape` yetkisi yeterli. Muhasebe kayıtlarının fiziksel silinmesi yasal saklama açısından risklidir.
- `POST /api/admin/purge-bubilet`: `deleteMany` hard delete (`app/api/admin/purge-bubilet/route.ts:22`); bağlı kayıt varsa FK hatası.
- `POST /api/admin/purge-biletix`: soft delete (`app/api/admin/purge-biletix/route.ts:24-27`).
- `POST /api/admin/publish-pending`: tüm pending external etkinlikleri incelemesiz yayınlar (`app/api/admin/publish-pending/route.ts:13-16`).
- `POST /api/admin/ai-edit`: AI'nın 500'e kadar etkinliği onaylayıp reddetmesi (`app/api/admin/ai-edit/route.ts:15-18`).
- `events.scrape` yetkisi aynı zamanda purge yetkisidir — "scraper çalıştırabilsin" diye verilen yetki tüm silme uçlarını açar.

### 6.4 Etkinlik iptali iade yapmaz
- `app/api/admin/events/[id]/cancel/route.ts:28-31` yalnız durum günceller. Diyalog "geri alınabilir" der (`components/admin/cancel-event-button.tsx:65-67`) ama PATCH şemasında `status` yok (`app/api/admin/events/[id]/route.ts:15-29`) → admin panelinden geri alınamaz.
- Bilet iptali (`/biletler` İptal) para iadesi yapmaz (`lib/services/ticket-ops.ts:23-40`).

### 6.5 Denetim izi (audit log) eksikliği
- Genel bir admin audit tablosu yok; Prisma'da yalnız `AccountingAuditLog` (`prisma/schema.prisma:1084-1100`), sadece muhasebe olayları yazılıyor (`lib/accounting/audit.ts:23-45`; çağıranlar `lib/accounting/*`, `lib/services/accounting-admin.ts`).
- Kayıt dışı kalan admin işlemleri: yetki atama/kaldırma (`actorUserId` kullanılmıyor — `lib/services/admin-access.ts:104-227`), etkinlik onay/red/iptal/silme, organizatör durum/komisyon, banner, kategori/şehir, purge, publish-pending, ticket force check-in/iptal, varsayılan komisyon. Yalnızca bazı alanlarda `processedBy`/`reviewedBy` saklanıyor (`app/api/admin/bank-refunds/route.ts:37`, `app/api/admin/refund-requests/route.ts:54`) ve sipariş iadesinde `actorId` geçiliyor (`app/api/admin/orders/[orderId]/refund/route.ts:42`).

### 6.6 Diğer
- `/muhasebe?tab=faturalar` GET'te `archiveLegacyGibInvoices()` yazma işlemi yapar (`app/admin/muhasebe/page.tsx:250`).
- `guardAdminRead` CSRF kontrolü yapmaz (GET'ler için normal), `scrape-now` GET'i ADMIN_SECRET ile de okunur.
- Red işleminde `reason` saklanmaz/gönderilmez (`app/api/admin/events/[id]/reject/route.ts:27-36`).
- Organizatör panelinde iyimser güncelleme: hata olsa da UI değişir (`components/admin/organizer-admin-panel.tsx:66-78`).
- `?error=forbidden` dashboard'da gösterilmez (`app/admin/page.tsx`).
- `/kullanicilar` 100 kayıtla sınırlı, arama yok (`lib/services/admin-dashboard.ts:105`).
- `set-admin.ts admin` modu yetkisiz admin yaratır (§1.8).
- Bootstrap süper admin: DB'de kullanıcı yoksa bile e-posta eşleşmesi süper admin bağlamı verir (`lib/services/admin-access.ts:54-61`) — `SUPER_ADMIN_EMAILS`'i dikkatle yönetin; production'da boşsa bootstrap kapalıdır (`lib/auth/bootstrap-admins.ts:13`).
- Middleware API'leri kapsamaz (`middleware.ts:580`); her yeni admin API'sine guard eklemek zorunludur.
- Admin API testleri yok (yalnız `lib/config/domain.test.ts`, `lib/auth/safe-redirect.test.ts` gibi dolaylı testler).
