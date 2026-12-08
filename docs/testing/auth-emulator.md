# Firebase Auth Emulator ile izole kimlik doğrulama testleri (GÖREV 08.2)

Bu ortam **yalnızca yerel** çalışır. Gerçek Firebase projesine, production Neon'a, Storage'a, e-posta/push, ödeme veya ücretli AI sağlayıcılarına erişmez. Yeni Firebase projesi **oluşturulmaz**: `demo-` önekli proje ID'si Firebase'in buluta hiç bağlanmayan "demo project" modudur.

## Bileşenler
| Bileşen | Değer |
|---|---|
| Firebase projesi | `demo-biletfeed-auth` (istemci ve Admin SDK aynı ID) |
| Auth Emulator | `127.0.0.1:9099` (`firebase/firebase.emulator.json`) |
| Veritabanı | Yerel PostgreSQL (ör. `auth_e2e_base`), `prisma db push` |
| Uygulama | `next build` + `next start` (production derlemesi, emulator env ile) |
| Tarayıcı | Playwright Chromium (`scripts/auth-e2e/run.ts`) |

## Fail-closed korumalar
- `lib/firebase/emulator.ts`
  - Sunucu: `FIREBASE_AUTH_EMULATOR_HOST` yalnızca şu koşullar **birlikte** sağlanırsa kabul edilir: loopback host + `demo-` proje + aynı `FIREBASE_ADMIN_PROJECT_ID` + gerçek servis hesabı yok + Vercel dışı. Aksi halde `FirebaseEmulatorMisconfiguredError` atılır; sessizce gerçek Firebase'e düşmez.
  - `next.config.ts` → `assertNoEmulatorOnVercel()`: Vercel build'inde (`VERCEL`/`VERCEL_ENV`) emulator değişkeni varsa **build başarısız olur**. Emulator token'larının (imzasız, `alg: none`) Production/Preview'da kabul edilmesi bu yüzden mümkün değildir.
  - İstemci: `connectAuthEmulator` yalnızca demo proje + loopback sayfa host'unda çağrılır.
- `scripts/auth-e2e/preflight.ts`: testten önce çalışır; demo proje, emulator erişimi, yerel DB, uzak DB URL'si yok, Firebase kimlik bilgisi yok, demo bucket, e-posta/push/SMS anahtarı yok, ödeme sağlayıcısı yok (`PAYMENT_PROVIDER=mock`), AI anahtarı yok, Upstash/KV yok. Bir madde bile başarısızsa çalıştırma durur.
- **Production ve Preview env'lerine emulator değişkeni EKLENMEZ.**

## Çalıştırma
```bash
# 1) Emulator (firebase-tools global kurulmasa da olur: npx firebase-tools)
npx firebase-tools emulators:start --only auth --project demo-biletfeed-auth --config firebase/firebase.emulator.json
```
```bash
# 2) Ortam + şema (yerel PostgreSQL URL'si)
source scripts/auth-e2e/e2e.env.sh 3201 "postgresql://.../auth_e2e_base"
npx prisma db push --skip-generate
```
```bash
# 3) Build + start
npx next build && npx next start -p 3201
```
```bash
# 4) Matris (lazy Auth SDK'lı dal için --lazy)
npx tsx scripts/auth-e2e/run.ts --base http://localhost:3201 --label baseline --out auth-baseline.json
```
`run.ts` Playwright'ı proje bağımlılığı olarak istemez (`tsconfig.json`'da hariç); ortamdaki Playwright kullanılır.

## Kapsam ve sınırlar (EMULATOR_LIMIT)
Emulator ile **doğrulanamayan** ve gerçek sağlayıcı (staging) gerektirenler:
- Gerçek e-posta teslimi (doğrulama, şifre sıfırlama) — emulator kodu REST'ten döner.
- Google / Apple OAuth popup/redirect akışı, App Check, reCAPTCHA, SMS.
- Gerçek ID token imzası (RS256) ve `accounts:lookup` üretim davranışı; kota/rate limit.
- Authorized domains, alt alan çerez paylaşımı (`.biletfeed.com`), Secure çerezlerin gerçek HTTPS'te davranışı.
- Capacitor (iOS) native auth.
Bu sonuçlar "gerçek sağlayıcı doğrulaması" olarak sunulmaz.

## Senaryolar
1–30 kullanıcı spesifikasyonundaki matris; 31–34 kritik hesap değiştirme (admin→kullanıcı, organizatör→kullanıcı, admin→organizatör, iki sekme); 35 çıkış sonrası cihazda kalan kullanıcıya bağlı anahtarlar. 24–26 yalnızca lazy SDK yüklemesi olan dalda anlamlıdır (`--lazy`), baseline'da NOT_APPLICABLE.
