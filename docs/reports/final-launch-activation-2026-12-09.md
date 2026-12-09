# FINAL LAUNCH ACTIVATION — Rapor (2026-12-09)

Önceki rapor: `7cd9384`. Yeni faz yok. Sır değeri yok.

## 1. Tamamlanan gerçek işlemler

### 1.1 Production DB — runtime rolü (adım 1–7 tamam)
| Adım | Sonuç |
|---|---|
| 1 Neon erişimi | Neon MCP SQL erişimi çalışıyor (PG 18.7, `neondb_owner`, CREATEROLE var). Neon REST API anahtarı hâlâ geçersiz. |
| 2 Rol | `biletfeed_app` SQL ile oluşturuldu: **NOLOGIN, parolasız**. NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION, NOBYPASSRLS. |
| 3 Yönetici yetkisi yok | `neon_superuser` dahil hiçbir role üye değil (0 üyelik). Konsoldan oluşturulan roller otomatik `neon_superuser` üyesi olur ve `neondb_owner` bunu geri alamaz (admin_option yok); bu yüzden rol SQL ile oluşturuldu. |
| 4 Yetkiler | `CONNECT`, `USAGE ON SCHEMA public`, 67 tablonun 66'sında SELECT/INSERT/UPDATE/DELETE; `_prisma_migrations` yalnızca SELECT. TRUNCATE/REFERENCES/TRIGGER yok. 36 enum kullanılabilir. Sequence ve fonksiyon yok (UUID PK). |
| 5 Varsayılan yetkiler | `neondb_owner`'ın gelecekte oluşturacağı tablolar (arwd), sequence'lar (rwU), fonksiyonlar (X), tipler (U) otomatik `biletfeed_app`'e açılır. |
| 6 Rol ayrımı | Migration `scripts/migrate-deploy.ts` → `DIRECT_DATABASE_URL` (yoksa `DATABASE_URL`'den türetilir). Bu nedenle `DATABASE_URL` değişmeden ÖNCE production'a `DIRECT_DATABASE_URL` (owner, pooler'sız) eklenmelidir; aksi halde migration runtime rolüyle denenir ve DDL reddedilir. |
| 7 Doğrulama | Geçici `SET ROLE` ile: okuma, `FOR UPDATE SKIP LOCKED`, UPDATE (geri alındı) ✓. CREATE TABLE, ALTER TABLE, TRUNCATE, `_prisma_migrations` yazma, CREATE ROLE → hepsi **reddedildi** ✓. Geçici üyelik geri alındı. Parolalı bağlantı testi parola atandıktan sonra yapılacak. |

Kalan adımlar 8–14 kullanıcı işlemine bağlı (§3). Güvenlik olayı **açık**.

### 1.2 Preview anahtarları
- 11 kayıt (9 Paraşüt, 2 iyzico) L06'da nötrlendi; hedefleri yalnızca `preview`, production kayıtları ayrı ID'lerde ve dokunulmadı; staging sandbox/test kimlikleri dokunulmadı.
- Nötrleme sonrası oluşan tüm Preview build'leri (`834e98c`, `f9836c6`, `829045f`) nötr değerleri aldı; ayrıca Preview'da `sandbox-` önekli olmayan iyzico anahtarı kod tarafından reddedilir (Release 1).
- Eski Preview deployment'ları: proje ayarında SSO koruması `prod_deployment_urls_and_all_previews` açık → yalnız ekip üyeleri erişebilir; parola koruması/güvenilen IP yok. Eski build'ler eski değerleri taşır; risk kapsamı ekip erişimiyle sınırlı.
- Kalıcı silme: MCP'de silme aracı yok (§3).

### 1.3 Firebase staging
- Mevcut `biletfeed-staging` kullanıldı, yeni proje yok.
- İstemci: staging bundle'ında Firebase yapılandırması `biletfeed-staging` (chunk 3601, `initializeApp`). Tam tarama (`dpl_A1tWYz5w7De2dQCnHTx8sxPYkbZz`): **60 dosya** — ilk listenin 25 chunk'ı, webpack runtime haritasındaki 19 tembel chunk, sayfa HTML'lerinin referans verdiği 11 ek chunk ve 5 HTML (`/`, `/etkinlikler`, `/giris`, `/kayit`, `/hesabim`). Getirilemeyen dosya yok. Staging yapılandırması yalnızca 3601'de; **hiçbir dosyada production izi** (`biletfeed.firebaseapp.com`, `biletfeed.firebasestorage.app`, `biletfeed.appspot.com`, `projectId:"biletfeed"`) ya da başka bir web appId yok. İstemci izolasyonu: **doğrulandı**.
- Admin SDK: staging branch'ine ait servis hesabı yok; genel Preview servis hesabı kullanılıyor ve projesi istemciyle uyuşmadığından tüm Admin yazmaları (Storage yükleme, custom claim, profil) Release 1 korumasıyla **kapalı** (fail-closed). Bu, "istemci ve Admin aynı staging projesi" koşulunu **sağlamıyor**; yalnızca production'a yazmayı engelliyor.
- Authorized domains: `identitytoolkit.googleapis.com` bu ortamda engelli (403) → eklenemedi.
- Auth testleri (Google, e-posta, parola sıfırlama, doğrulama, oturum): **yapılmadı**. Apple: doğrulanmadı. Gerçek cihaz: yapılmadı.

### 1.4 Tarihsel hakedişler
- Tutarsızlık düzeltildi: L05 raporunda 67.191,70 TL için "26" yazıyordu; doğrusu **27** planlı kayıt. İptal siparişi (2.632 TL) hariç **26 kayıt / 64.559,70 TL**.
- Admin hakediş ekranı sınıflandırması hazır (yalnız raporlama, kayıt değiştirmez): Ödenebilir 15 / 50.277,00 · İnceleme gerekli 11 / 14.282,70 (Tosla 11; 1 TL test şüphesi 3; aktif faturası olmayan 9) · İptal edilmiş sipariş 1 / 2.632,00 · Doğrulanmış ödeme 0. Branch `fix/fla-payout-review` (`829045f`), tsc + 547 test + build yeşil, Preview READY. **Production'a alınmadı**: main merge'ü otomatik izin denetiminde reddedildi → açık onayınız gerekiyor.
- Hiçbir kayıt silinmedi, ödendi/iptal işaretlenmedi, fatura oluşturulmadı.

## 2. Production release'leri
| Release | Main | Deployment | Kontrol |
|---|---|---|---|
| Checkout Focus Mode | `64e2d05` | `dpl_BwvZAVnx1NSNaJ7poc8jW5bVszoD` | READY; `/api/health/ready`, `/`, `/etkinlikler` 200 |

Ön koşullar: güncel main ile birleştirildi (`f9836c6`), migration yok, tsc + 541 test + yerel build yeşil, Preview başarılı. 3D Secure/PSP ve çerez onayı akışına dokunulmadı. Rollback: `dpl_HCvZhXNDX4vabegza4ENDoVYFcKc` (DB kimlik bilgisi değişmediği için güvenli).
Test kapsamı (L06'dan): iPhone 13 / Pixel 7 (Instagram) / masaüstü — **emülasyon**, gerçek cihaz değil.

## 3. Kullanıcının zorunlu işlemleri (sırayla)

**A. DB (8–14). Toplam ~15 dk, kesinti yok.**
1. Neon Console → `biletfeed` → SQL Editor (`neondb` / `neondb_owner`): parola yöneticinizde 32+ karakterlik rastgele parola üretin ve şunu çalıştırın:
   `ALTER ROLE biletfeed_app WITH LOGIN PASSWORD '<parola>';`
2. Vercel → biletfeed → Settings → Environment Variables → **Add**:
   - `DIRECT_DATABASE_URL` · Production · Sensitive · Neon Console "Connection string"te **Pooled connection kapalı**, rol `neondb_owner` değeri.
   - `DATABASE_URL` · **Preview** · Git branch `ops/db-runtime-check` · Sensitive · `postgresql://biletfeed_app:<parola>@ep-proud-wind-asr5k41d-pooler.c-4.eu-central-1.aws.neon.tech/neondb?sslmode=require`
3. Bana "DB adım 1–2 tamam" yazın. Ben: `ops/db-runtime-check` Preview'ında yeni rolün bağlantısını ve uygulama okumalarını doğrularım.
4. Doğrulamadan sonra: Production `DATABASE_URL` değerini aynı `biletfeed_app` adresiyle değiştirin (Edit). Ben yeni deployment + health/ready/auth/admin/muhasebe/etkinlik/QR kontrolü yaparım.
5. Neon Console → Roles → `neondb_owner` → **Reset password**; yeni değeri yalnızca Production `DIRECT_DATABASE_URL`'e yazın. Ben: eski parolalı deployment'ın DB'ye bağlanamadığını doğrular, eski `neondb_owner` oturumlarını değerlendirip kapatır, yeni rollback hedefini belirlerim.

**B. Preview:** Vercel → Settings → Environment Variables → filtre "Preview" → yorumu "L06: …" olan 11 kaydı **Delete** (Production satırlarına dokunmayın).

**C. Firebase staging:**
1. Console → `biletfeed-staging` → Authentication → Settings → Authorized domains → Add: `biletfeed-git-staging-launch-03-shenteam1.vercel.app`.
2. Console → `biletfeed-staging` → Project settings → Service accounts → Generate new private key → Vercel'de `FIREBASE_SERVICE_ACCOUNT_JSON` · Preview · Git branch `staging/launch-03` · Sensitive. (İstemci ve Admin aynı staging projesi olur; ben `PREVIEW_FIREBASE_ISOLATED=true`'yu ancak doğrulamadan sonra açarım.)
3. Google girişi için test hesabınızla staging'de giriş yapmanız gerekecek (gerçek Google hesabı).

**D. Resend:** Resend → API Keys → yalnız "Sending access", staging'e özel anahtar → Vercel `RESEND_API_KEY` · Preview · Git branch `staging/launch-03` · Sensitive. Test alıcı adreslerini (tam adres) bana yazın.

**E. Paraşüt:** test şirketi bilgisinin (şirket ID'si) gerçekten test şirketi olduğunu teyit edin.

**F. iyzico Sandbox (en son):** sandbox-merchant.iyzipay.com → Ayarlar → API anahtarları → `IYZICO_API_KEY` / `IYZICO_SECRET_KEY` · Preview · Git branch `staging/launch-03` · Sensitive (değerler `sandbox-` ile başlar).

**G. Onaylar:** (1) `fix/fla-payout-review` production yayını. (2) Canlı iyzico/Paraşüt anahtar rotasyonu için işletme onayı (§5).

## 4. 20 kabul kriteri
| # | Kriter | Durum |
|---|---|---|
| 1 | Production kararlı, migration geçmişi temiz | PRODUCTION VERIFIED |
| 2 | Auth çıkış/no-store/cache izolasyonu | PRODUCTION VERIFIED |
| 3 | Gerçek sağlayıcı auth, iOS | BLOCKED |
| 4 | G02 production | BLOCKED |
| 5 | G03 | BLOCKED |
| 6 | iyzico Sandbox 16 senaryo | BLOCKED (0/16) |
| 7 | Neon staging | STAGING PASS |
| 8 | Finansal migration'lar PG18 | STAGING PASS |
| 9 | Restore testi | STAGING PASS |
| 10 | Sipariş → bilet → muhasebe | LOCAL PASS |
| 11–13 | QR | LOCAL PASS (gerçek cihaz BLOCKED) |
| 14 | e-Fatura test ortamı | BLOCKED |
| 15 | E-posta akışları | PARTIAL |
| 16 | Yasal sayfalar | PARTIAL (tam sayılmadı; MERSİS uydurulmadı) |
| 17 | Müşteri iletişim kanalı | PRODUCTION VERIFIED |
| 18 | İptal sonrası iade/bildirim | PARTIAL |
| 19 | Uçtan uca staging kabulü | BLOCKED |
| 20 | Rollback planı | PASS |

## 5. Açık güvenlik ve finansal engeller
- **Güvenlik olayı açık:** `neondb_owner` parolası döndürülmedi; production hâlâ owner ile çalışıyor (§3-A).
- Canlı iyzico ve Paraşüt anahtarları Preview'da bulunmuştu (artık nötr). Rotasyon planı: iyzico merchant panelinde yeni API/secret üret → Vercel Production'a yaz → redeploy → test tahsilatı yapmadan health + ödeme sayfası açılışını kontrol et → eski anahtarı iptal et. Paraşüt: OAuth client secret ve kullanıcı parolası değişimi → Production env → redeploy → token yenileme kontrolü. Her ikisi de kısa ödeme/fatura kesintisi riski taşır; düşük trafik saatinde ve işletme onayıyla yapılmalı. Tek taraflı değişiklik yapılmadı.
- Firebase staging Admin SDK ayrı proje değil (yazmalar kapalı); gerçek auth testleri yapılmadı.
- iyzico sandbox 0/16; G02 migration onay paketi bu kanıt ve DB rotasyonundan sonra sunulacak; G03 ayrı ve dry-run.
- Tarihsel hakedişler: 27 kaydın hiçbirinde banka referansı yok; banka dökümüyle eşleştirme ve mali müşavir onayı bekleniyor.
- Pilot organizatör: şirket/fatura/IBAN bilgileri mevcut panelden (`/organizasyon`) belgeyle girilecek; doğrulama admin tarafından elle. Uçtan uca staging testi (organizatör → … → mutabakat) iyzico sandbox, Resend ve Paraşüt test şirketi olmadan çalıştırılamaz.

## 6. GO / NO-GO
**NO-GO.** Canlı satış, gerçek tahsilat, otomatik iade ve production migration kapalı.

---

## Ek — FINAL ACTIVATION ONLY (2026-12-09)

### Production release
| Commit | İçerik | Deployment | Doğrulama | Rollback hedefi |
|---|---|---|---|---|
| `3ea898c` | Hakediş ekranı sınıflandırması (yalnız raporlama) | `dpl_8Q3w9okUAvvxX4jMSHtgDXP4NSxD` | READY, `/api/health/ready` 200 (database ok), 15 dk runtime hatası yok | `dpl_BwvZAVnx1NSNaJ7poc8jW5bVszoD` |

- "Ödenebilir" → **"Ödeme incelemesine uygun"**; yeşil rozet yalnızca doğrulanmış ödemelerde.
- Kartlar: Planlı hakediş kaydı (tümü, "banka mutabakatı yok"), Ödeme incelemesine uygun, İnceleme gerekli, İptal edilmiş sipariş, Tosla kaydı (inceleme), 1 TL test şüphesi (inceleme), Doğrulanmış ödeme.
- Yayın sonrası production (salt okunur SQL): planlı 27 kayıt / 67.191,70 TL, Tosla 11 / 14.282,70 TL, 1 TL test 3, ödenmiş kayıt 0. Hiçbir finansal kayıt değişmedi. Migration yok; tsc temiz, 549 test, build 0.

### DB güvenliği — bu turda yapılanlar
- `ALTER ROLE biletfeed_app LOGIN` (parola yok → giriş hâlâ mümkün değil). Süper kullanıcı/CREATEROLE/CREATEDB/BYPASSRLS yok, üyelik 0.
- **Migration ayrımı kararı (en dar yetki):** Owner bağlantısı Vercel'e kalıcı olarak konmayacak (`DIRECT_DATABASE_URL` eklenmeyecek). Yerel izole PostgreSQL'de aynı yetkilerle doğrulandı:
  - Bekleyen migration yokken `prisma migrate deploy` runtime rolüyle başarılı ("No pending migrations") → normal production build'leri çalışır.
  - Bekleyen migration varken runtime rolü `permission denied for table _prisma_migrations` ile durur; tablo oluşmaz, kayıt yazılmaz → build başarısız olur, production değişmez (fail-closed).
  - G02 gibi onaylı migration'lar için owner bağlantısı yalnızca o bakım penceresinde `DIRECT_DATABASE_URL` olarak eklenir, deploy sonrası silinir.
- Bağımlılıklar: CI (`ci.yml`) veritabanı kullanmıyor. Staging Neon branch'inin rolleri production branch'inden ayrı; owner rotasyonu staging'i etkilemez. Mevcut bağlantılar: 6 `neondb_owner` pgbouncer oturumu (5 boşta, 1 aktif).
- Kesintisiz geçiş garanti değil: Vercel env değişikliği yeni deployment ile etkinleşir; geçiş düşük trafik saatinde ~10 dk kontrollü bakım penceresinde yapılmalı. Owner rotasyonu sonrası geçiş öncesi deployment'lar rollback hedefi olarak geçersizleşir.
- Güvenlik olayı **açık**: eski owner parolası henüz geçersizleştirilmedi.

---

## Ek 2 — DB güvenlik olayı kapanışı ve Preview temizliği (2026-12-09, ~17:40 UTC)

Kullanıcı onayıyla, Neon API ve Vercel API üzerinden (ortamın Network secrets'ı; hiçbir parola araç çıktısında/sohbette görünmedi):

| Adım | Sonuç |
|---|---|
| `biletfeed_app` parolası | Kullanıcı SQL Editor'da geçici parola girdi (Neon parolası olmayan role reset yapmıyor), ardından Neon API `reset_password` ile gerçek parola üretildi; geçici parola geçersiz. |
| Gerçek bağlantı | Neon yönetim oturumunda `biletfeed_app` ile: events 134, orders 8514, payouts 28 okundu; `_prisma_migrations` INSERT=false, şema CREATE=false. Üyelik yok, süper/createrole/createdb/bypassrls yok. |
| Yan etki temizliği | SQL Editor örnek kodu `playing_with_neon` (10 örnek satır, bağımlılık yok) oluşturmuştu; kaldırıldı. |
| Vercel `DATABASE_URL` (`tgpJCTjYa8O6iKjM`) | Hedef **production+preview → yalnızca production**; değer `biletfeed_app` pooler adresi; Sensitive. Genel Preview artık production DB'ye bağlanmıyor. `DIRECT_DATABASE_URL` eklenmedi (owner Vercel'de yok). |
| Yeni production | `dpl_F89F8NzwaBKZo7AjAF83Va2M1bcA` (commit `3ea898c` yeniden derleme). Build: "No pending migrations to apply" (runtime rolüyle). |
| Kontroller | `/api/health/ready` 200 (database ok); `/`, `/etkinlikler`, `/giris`, `/kayit`, `/feed`, sitemap 200; etkinlik detayları (`blok3-konseri`, `zeynep-bastik-…`) 200; admin → girişe 307; panel 307; giriş terminali 200; QR `api/tickets/qr` 400 (parametresiz), organizatör tarayıcı API 401 (oturumsuz); runtime hatası yok. DB oturumları: production `biletfeed_app` (6 pgbouncer). |
| `neondb_owner` rotasyonu | Neon API ile sıfırlandı; yeni parola hiçbir yere kaydedilmedi. |
| Eski kimlik geçersiz | Eski parolayı taşıyan `dpl_8Q3w9ok…` `/api/health/ready` → **503 database fail**. Rotasyon öncesi owner pgbouncer oturumları kapanmış; yalnızca Neon konsolu SQL Editor iç oturumu kaldı. |
| Rollback hedefi | **`dpl_F89F8NzwaBKZo7AjAF83Va2M1bcA`**. Geçiş öncesi deployment'lar eski owner parolası taşıdığı için artık geçersiz; geri dönüş gerekirse önceki commit yeniden deploy edilir (güncel env'i alır). |
| Preview temizliği | "L06:" açıklamalı 11 Preview kaydı silindi (kalan 0). Production'daki 12 iyzico/Paraşüt kaydı ve staging branch kayıtları değişmedi. |

**Güvenlik olayı (owner parolası sızıntı riski): KAPANDI.** Eski parola geçersiz, runtime en dar yetkili rolde, owner bağlantısı Vercel'de yok.

Notlar: Genel Preview deployment'larının artık veritabanı yok (yalnızca `staging/launch-03` kendi Neon branch'ine bağlı). G02 migration'ı için owner bağlantısı onaylı bakım penceresinde geçici `DIRECT_DATABASE_URL` olarak verilecek, sonra silinecek. Vercel token'ı 7 gün geçerli.

---

## Ek 3 — Firebase staging doğrulaması (gerçek tarayıcı + gerçek gelen kutusu)

Ortam: staging deployment `dpl_GXybFTo2LWSisutLki2XuByTzLXJ` (`staging/launch-03` @ `919a70b` = main `3ea898c` + çerez düzeltmesi), Chromium/Playwright, Vercel paylaşım bağlantısı. Test hesapları yalnızca `biletfeed-staging` Firebase projesinde ve staging Neon dalında.

| Kontrol | Sonuç | Kanıt |
|---|---|---|
| İstemci projesi | GEÇTİ | İstemci yalnızca `identitytoolkit`/`securetoken` çağırıyor; kullanıcılar `biletfeed-staging` Auth'ta (firebase auth_get_users) |
| Admin SDK aynı projede | BEKLİYOR | Preview'da servis hesabı yok; yalnızca Production'da `FIREBASE_SERVICE_ACCOUNT_JSON` var → Preview'ın production Firebase'e Admin yazma yolu yok. `PREVIEW_FIREBASE_ISOLATED` **etkinleştirilmedi** |
| Production Firebase / DB'ye test yazması | GEÇTİ | Production `users` tablosunda `bf-stg-%` = 0; staging dalında tüm test kullanıcıları mevcut |
| Preview → production DB | GEÇTİ | Genel Preview (`dpl_Fv98Z5…`) `/api/health/ready` = 503 `database: fail`; staging hazır uç 200 (staging dalı) |
| E-posta/şifre kayıt | GEÇTİ | `POST /api/auth/session` 200, `session`+`panel_session` (HttpOnly, Secure, Lax) |
| E-posta doğrulama (gerçek gelen kutusu) | GEÇTİ | Doğrulama e-postası gerçek Gmail kutusuna geldi, bağlantı açıldı → `emailVerified: true` |
| Şifre sıfırlama (tam döngü) | GEÇTİ | UI isteği 200 → e-posta geldi → yeni şifre kaydedildi → eski şifre 400, yeni şifre 200, UI girişi 200 |
| Hesap değiştirme | GEÇTİ | A → çıkış → B kayıt → çıkış → A giriş; `/api/auth/me` her adımda doğru e-posta |
| Yanlış şifre | GEÇTİ | Oturum oluşmadı, `me` 401 |
| Çıkış (UI) | GEÇTİ | `/giris`'e yönlendirme, çerezler silindi, `me` 401 |
| Google ile giriş | BEKLİYOR | Staging alanı Firebase Authorized domains listesinde değil (yalnızca `*.firebaseapp.com`, `*.web.app`) |
| Alt alan cookie davranışı | **HATA BULUNDU → düzeltildi (release onayı bekliyor)** | aşağıda |

### Bulgu 1 — Production'da çıkış `.biletfeed.com` çerezini silmiyordu
`NextResponse.cookies.set` aynı ada sahip ikinci çağrıda ilkini eziyor. Çıkış uçları (`logout-all`, `session` DELETE, `panel-session` DELETE) önce Domain'li, sonra host-only silme yazdığı için yalnızca host-only silme gönderiliyordu. Production yanıt başlıklarında doğrulandı (`Set-Cookie: session=; Path=/; Max-Age=0` — Domain yok). Girişte `Domain=.biletfeed.com` ile yazılan oturum çerezi çıkıştan sonra tarayıcıda kalıyordu.
- Düzeltme: `fix/auth-cookie-domain-clear` @ `4bf6caa` — `appendClearedAuthCookie` iki ayrı Set-Cookie başlığı ekler. Migration yok.
- Test: 5 yeni regresyon testi düzeltme olmadan kırılıyor, düzeltmeyle geçiyor; `tsc` temiz, 554 test geçti.
- Preview `dpl_Fv98Z5rc3uewo2Qn3nBWzjuEAKcm` READY. **Production release ayrı onay bekliyor.**

### Bulgu 2 — Durumsuz oturum çerezi çıkıştan sonra yeniden kullanılabilir (bilinen tasarım sınırı)
Çıkıştan önce kopyalanan `session` çerezi başka bir tarayıcıda `/api/auth/me` 200 döndürdü. HMAC imzalı çerezin sunucu tarafı iptali yok; ömür 5 gün. Şifre sıfırlama da eski çerezleri geçersiz kılmıyor. Düzeltme oturum sürümü alanı ve migration gerektirir; bu fazda yapılmadı, risk olarak kayıtlı.

### Bulgu 3 — Hydration öncesi form gönderimi
`/kayit` formu JS yüklenmeden gönderilirse tarayıcı native GET yapıyor ve alanlar (şifre dahil) URL'ye yazılıyor. Staging testinde gözlendi. Düşük olasılık; forma `method="post"` eklenmesi önerilir (onay bekliyor).

## Ek 4 — G02 yönetici DB bağlantı yolu
- Bu oturumdan Neon'a TCP 5432 erişimi yok (yalnızca HTTPS proxy). `prisma migrate deploy` buradan çalıştırılamaz.
- Doğrulanan yol: Neon API/MCP (HTTPS) üzerinden `neondb_owner` olarak SQL — `_prisma_migrations` INSERT=true, şema CREATE=true, uygulanmış migration 38, son `20260916150000_invitation_only_ticket_type`. Parola Neon dışına çıkmaz, Vercel'e owner bilgisi eklenmez.
- Uygulama planı (onay sonrası): `prepare_database_migration` ile geçici dalda dene → doğrula → `complete_database_migration`; `_prisma_migrations` satırı Prisma checksum'ı (dosyanın SHA-256'sı) ile eklenir; ardından runtime (`biletfeed_app`) ile `migrate deploy` "No pending migrations" doğrulanır.
- Owner parolası test için yalnızca 600 izinli geçici dosyaya alındı, hiçbir çıktıda gösterilmedi ve silindi.

## Ek 5 — Resend / Paraşüt / iyzico ön durum
- Resend: `RESEND_API_KEY` Production+Preview için **aynı anahtar**. Kod Preview'da fail-closed (`PREVIEW_OUTBOUND_MESSAGES` kapalı, `PREVIEW_EMAIL_ALLOWLIST` boş → gönderim yok). Staging testi için ayrı staging anahtarı gerekiyor.
- Paraşüt / iyzico Sandbox: Preview'da kimlik bilgisi yok (yalnızca Production). Doğrulanmış test şirketi ve sandbox anahtarı gelmeden test yapılmadı.

GO/NO-GO: **NO-GO** (Google girişi, Admin SDK izolasyonu, çerez düzeltmesi release'i, Resend/Paraşüt/iyzico sandbox bekliyor).
