# Auth Security Closure & Final Provider Activation — 2026-12-09

Kapsam: yalnızca bulunan güvenlik sorunlarının kapatılması ve kalan sağlayıcı aktivasyonu.
Gizli değer içermez (yalnızca env değişkeni isimleri).

## 1. Tamamlanan yeni güvenlik düzeltmeleri

### 1.1 P0 — Çıkış çerezi (Domain + host-only) — PRODUCTION ✅
- Release: `fix/auth-cookie-domain-clear` (`4bf6caa`) → main `6428e67`, migration yok.
- Gerçek production `Set-Cookie` başlıkları www / panel / admin / destek / giris alt alanlarında doğrulandı:
  `logout-all`, `session` DELETE, `panel-session` DELETE → her çerez için hem `Domain=.biletfeed.com` hem host-only `Max-Age=0`.
- Rollback hedefi: `dpl_F89F8NzwaBKZo7AjAF83Va2M1bcA`.

### 1.2 P0 — Hydration öncesi form güvenliği — PRODUCTION ✅
- Release: `fix/form-prehydration-guard` (`5467f0d`, `7bdb7ed`) → main `4b365a5`, deployment `dpl_EfxnZJpFfuoWbsWbDwCPyr2pUXuJ`, migration yok.
- Yöntem (yalnızca `method="post"` değil):
  - 28 dosyadaki 31 hassas forma `method="post" action="/api/form-guard"`.
  - `/api/form-guard` gövdeyi **hiç okumaz**; `?js=gerekli` ile 303 döner, `Cache-Control: no-store`, `Referrer-Policy: no-referrer`.
  - `<head>` içindeki engelleyici betik hydration öncesi gönderimi durdurur; form hydration sonrası `requestSubmit` ile yeniden denenir.
  - Kapsam dışı ikisi: iletişim (`mailto`) ve Tosla (PSP POST).
- Statik test: her `<form>` güvenli props veya açık method+action taşımalı, GET form yasak.
- Gerçek tarayıcı (staging, Chromium):

| Senaryo | Sonuç |
|---|---|
| JS tamamen kapalı (`/kayit`, `/sifremi-unuttum`) | `?js=gerekli`, URL'de veri 0 |
| Yavaş bağlantı + hydration öncesi tıklama | bekletildi → hydration sonrası kayıt tamamlandı, sızıntı 0 |
| Hydration öncesi Enter | aynı, sızıntı 0 |
| Normal + çift tıklama | 1 kayıt, 1 oturum isteği, sızıntı 0 |

- Production doğrulama: `/kayit` ve `/giris` HTML'inde guard aksiyonu var; POST → 303 `/kayit?js=gerekli`; health/ready 200.
- Geçmiş etki (salt okunur):
  - `page_views`: 17.860 satır (2026-07-21 → 2026-12-09), sorgu dizesi içeren satır 0.
  - Vercel runtime logları istek sorgu dizesini tutmuyor.
  - GA (`page_location`, onaylı çerezle) erişimimiz dışında; doğrulanamadı.
  - **Gerçek parola açığa çıkmasına dair kanıt bulunmadı.** Log silinmedi.

### 1.3 P0 — Sunucu taraflı oturum iptali — KOD + STAGING ✅, PRODUCTION ONAY BEKLİYOR
Branch `fix/session-revocation` (`2aca009`, `167e6be`, `f16e460`, `b95286c`).

**Seçilen yöntem:** kullanıcı oturum kesme zamanı + oturum iptal kaydı + Firebase token iptali entegrasyonu. Mevcut PostgreSQL ve Firebase Admin kullanılıyor; Redis ve yeni servis yok.
- Çerez artık `sid` (rastgele) ve `iat` taşıyor. Yenilemeler (`/me`, `sync-session`, panel-bridge, organizer/profile) aynı `sid`/`iat`'ı koruyor.
- Her doğrulamada, merkezi `resolveSessionFromToken` içinde sırayla:
  1. `users.sessions_valid_after` (tüm cihazlar)
  2. `auth_session_revocations.sid` (tekil çıkış)
  3. Firebase `tokensValidAfterTime` / `disabled` (şifre sıfırlama/değişimi, hesap engelleme; uid başına 60 sn önbellek)
- Fail-closed: DB hatası veya Firebase'e erişilememesi oturumu reddeder. Önbellek 15 dakikadan eskiyse kabul edilmez.
- Oturum oluşturma, Firebase `validSince` veya kullanıcı kesmesinden önce verilmiş ID token'ı reddediyor (`SESSION_REVOKED`).
- panel-handoff köprüsü kaynak oturumu yeniden doğruluyor. Mutlak oturum ömrü 30 gün; `purpose` taşıyan token oturum olarak kabul edilmiyor.
- `logout-all` mevcut çerezlerin `sid`'ini iptal ediyor.
- Yeni `POST /api/auth/revoke-all-sessions`: kullanıcı kesmesi + Firebase `revokeRefreshTokens`. Hesap ayarlarında "Tüm cihazlardan çıkış yap" düğmesi var.
- Şifre değişiminden sonra bu cihazda oturum yeni ID token ile yeniden kuruluyor.
- Rol düşürme her istekte DB'den okunuyor; eski admin/organizatör yetkisi kullanılamıyor.
- Atlanamazlık:
  - Server Action yok; middleware yalnızca çerezin varlığına bakıyor, sayfa ve API'ler merkezi doğrulamadan geçiyor.
  - Admin `requireAdminPermission` → `verifySessionCookie`.
  - QR `verifyScannerCapableSession` aynı katmanı kullanıyor.
  - Kapı kodu token'ları ayrı bir kimlik bilgisi.

**Testler**

Birim testleri (sahte DB/Firebase; gerçek sağlayıcı testi DEĞİL): 13 senaryo. Toplam 567 test yeşil, `tsc` ve build yeşil.

Gerçek tarayıcı, staging (`1ebcb1a`, izole staging Neon branch):

| # | Senaryo | Sonuç |
|---|---|---|
| 1 | Çerez kopyalanır → çıkış → kopya | 200 → **401** |
| 4 | A çıkışı, B cihazı | B 200 kalır |
| 5 | İki sekme, birinde çıkış | diğeri **401** |
| 6 | Tek çıkış → diğer cihaz | 200 |
| 6 | Tüm cihazlardan çıkış → iki cihaz + eski kopya | **401 / 401 / 401** |
| 6 | Sonrasında yeni giriş | 200 |
| 8 | İptal edilmiş kopya ile `panel-me` | **401** |

- DB: 2 tekil iptal kaydı (30 gün saklama) ve kullanıcı kesme zamanı yazıldı.
- 2, 3 ve 7 (Firebase şifre/engelleme, rol, fail-closed) yalnızca birim testiyle doğrulandı. Staging'de Firebase Admin servis hesabı olmadığı için Firebase kontrolü staging'de devre dışı (tasarım gereği `null`).

**Toplu yeniden giriş gerekli mi? HAYIR.**
- Migration yalnızca nullable kolon ve yeni tablo ekliyor; mevcut çerezler `exp`'e kadar (≤5 gün) geçerli kalıyor ve ilk `/me` yenilemesinde `sid` alıyor.
- Not: `sid` almamış eski bir çerezle çıkış yapılırsa tekil iptal mümkün olmadığından o kullanıcının diğer eski oturumları da kapanır (güvenli yön).
- Toplu iptal ve signing secret rotasyonu yapılmadı.

## 2. Onay paketi — Auth migration (`20261207000000_auth_session_revocation`)
- İçerik: `ALTER TABLE users ADD COLUMN sessions_valid_after TIMESTAMP(3)` (nullable), `CREATE TABLE auth_session_revocations` + 2 index + FK `ON DELETE CASCADE`. Veri değişmez; `prisma migrate diff` çıktısıyla birebir aynı.
- **Sıra:** auth migration → auth kodu → G02 (Sandbox kabulü sonrası) → G03 (ayrı release, dry-run). Dosya adı G02/G03'ten önce sıralanıyor; G02/G03 dosyalarına dokunulmadı.
- **Önemli:** production build'deki `migrate deploy` artık `biletfeed_app` ile çalışıyor ve bu rol `users` tablosunu değiştiremiyor. Kod migration'dan önce main'e giderse build başarısız olur ve production eski sürümde kalır (kesinti yok). Bu yüzden migration owner ile ayrıca uygulanmalı.
- Yöntem (tercih sırası):
  1. Yetkili yerel terminal veya runner: main + bu branch ile `DATABASE_URL=<owner, doğrudan> npx prisma migrate deploy`. Bekleyen tek migration budur. Prisma advisory lock, transaction ve checksum'ı kendisi yönetir.
  2. Neon SQL zorunluysa: aynı SQL tek transaction'da, ardından aynı terminalden `npx prisma migrate resolve --applied 20261207000000_auth_session_revocation` ve `prisma migrate status` ile drift kontrolü. `_prisma_migrations` tablosuna doğrudan yazılmaz.
- Yetki: `neondb_owner` default privileges sayesinde `biletfeed_app` yeni tabloda arwd yetkisi alır; uygulama sonrası `has_table_privilege` ile doğrulanacak.
- Yayın sonrası kontrol: giriş, `/me` 200, çıkış sonrası kopya 401. Firebase Admin `getUser` hatası durumunda herkes fail-closed olacağı için ilk 10 dakika runtime hataları izlenecek.
- Rollback: kod `dpl_EfxnZJpFfuoWbsWbDwCPyr2pUXuJ`'a anında geri alınabilir. Kolon ve tablo kalır; eski kod onları yok sayar.

## 3. Sağlayıcı durumu

### Resend
- `RESEND_API_KEY` Preview kapsamından kaldırıldı (onaylı). Kayıt artık yalnızca `production`; production değeri değişmedi.
- Eski Preview deployment riski: kaldırma, yalnızca yeni deployment'lara etkili. Önceden oluşturulmuş Preview deployment'larının fonksiyon ortamında anahtar duruyor.
  - Preview e-posta korumasından (L04/L06) önceki deployment'larda gönderim engeli yok.
  - Erişim Vercel koruması veya paylaşım linkiyle sınırlı.
  - Kalıcı çözüm production anahtar rotasyonu.
- **Rotasyon onay paketi:**
  1. Resend'de yeni production anahtarı (yalnız gönderim, `biletfeed.com` alanı) oluşturulur.
  2. Vercel `RESEND_API_KEY` (Production) değeri değiştirilir ve redeploy edilir.
  3. Bir test e-postası gönderilir.
  4. Eski anahtar Resend'de iptal edilir.

  Kesinti penceresi yaklaşık 1 deploy.
- Teslimat testleri (sipariş onayı, QR bilet, iptal, erteleme, destek) için gerekli: staging'e özel, yalnız gönderim yetkili anahtar. **Kullanıcı işlemi.** Gelene kadar test yapılmadı.

### Firebase staging
- Kalan kullanıcı işlemleri:
  - Authorized domain: `biletfeed-git-staging-launch-03-shenteam1.vercel.app`
  - Staging Admin SDK servis hesabı → `FIREBASE_SERVICE_ACCOUNT_JSON` (Preview, branch `staging/launch-03`)
  - Google ve Apple sağlayıcıları
  - Gerçek cihaz testi
- `PREVIEW_FIREBASE_ISOLATED` açılmadı.
- Production servis hesabı yalnızca Production kapsamında; Preview'da yok. Doğrulandı.

### Paraşüt / iyzico
- Değişiklik yok. Test şirketi doğrulanmadan fatura oluşturulmuyor (`EINVOICE_ENABLED=false`).
- iyzico Sandbox anahtarı gelince 16 senaryo doğrudan koşulacak.
- Canlı iyzico/Paraşüt anahtarlarının koordineli rotasyonu (eski Preview'lar) ayrı işletme onayı bekliyor.

## 4. Kalan zorunlu kullanıcı işlemleri
1. Auth migration için açık onay, ardından yetkili terminalden `migrate deploy` (yukarıdaki paket).
2. Firebase staging: authorized domain, staging servis hesabı, Google ve Apple.
3. Resend staging anahtarı; production rotasyon onayı.
4. iyzico Sandbox ve Paraşüt test şirketi kimlik bilgileri.
5. G02 onayı (Sandbox kabulü sonrası), G03 ayrı onay.
6. Mali müşavir, pilot organizatör, gerçek cihaz QR, tek uçtan uca ticari kabul.

## 5. GO / NO-GO
**NO-GO (canlı satış).**
- Güvenlik tarafında çerez ve form düzeltmeleri production'da.
- Oturum iptali migration onayını bekliyor.
- Ödeme, fatura ve e-posta sağlayıcı testleri kimlik bilgisi bekliyor.
- 15 Aralık hedefi için kritik yol: auth migration onayı (bugün) → iyzico Sandbox 16 senaryo + Resend → G02 → uçtan uca kabul.
