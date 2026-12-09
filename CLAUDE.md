# BiletFeed — Claude / AI ajan çalışma kuralları

Bu dosya, projede çalışan AI ajanları (Claude Code vb.) ve yeni geliştiriciler için kalıcı proje hafızasıdır. Önce bunu, sonra **`docs/PROJECT_INSTRUCTIONS.md`** (proje sahibinin kalıcı talimatları — marka, güvenlik, süreç, raporlama formatı), `STATUS.md` ve `docs/kb/` dosyalarını okuyun.

## Proje
BiletFeed: Türkiye odaklı etkinlik keşfi + biletleme platformu (biletfeed.com). Organizatör paneli, kapı (QR) terminali, admin paneli, destek merkezi ve AI destekli etkinlik dergisi (feed) içerir.

## Teknoloji
- Next.js 15 (App Router), React 19, TypeScript, Tailwind 4, zod 4
- Prisma 6 + Neon PostgreSQL (`DATABASE_URL`, pooler). Para alanları Float (bilinen teknik borç).
- Firebase Auth (istemci) + kendi HMAC imzalı oturum çerezi (`session`, `panel_session`; anahtar `NEXTAUTH_SECRET`)
- Firebase Storage (yüklemeler Admin SDK ile sunucuda), iyzico (aktif ödeme), Tosla (pasif yedek)
- Paraşüt / GİB e-Fatura/e-Arşiv, Resend e-posta, Capacitor 6 mobil kabuk
- Vercel (Pro, fra1). Detay: `docs/kb/00-altyapi-vercel-neon-storage.md`

## Alt alanlar (`middleware.ts`)
`panel.` → `/organizator-panel`, `giris.` → `/giris-terminal`, `admin.` → `/admin`, `destek.` → `/destek`. Çerezler `.biletfeed.com` alanında paylaşılır.

## Komutlar
```bash
npm ci                 # bağımlılıklar (postinstall: prisma generate)
npx tsc --noEmit       # tip kontrolü
npm test               # vitest (DB gerektirmez)
npm run test:integration  # yalnızca yerel PostgreSQL: DB_INTEGRATION_URL + DATABASE_URL (bkz. lib/db/prisma.integration.test.ts)
SKIP_MIGRATE=true npx next build   # DB'siz yerel build doğrulaması
```

## Değişmez kurallar
1. **Production'a dokunmadan önce kullanıcı onayı.** `main`'e merge = production deploy. Branch push'ları yalnızca Preview üretir.
2. **Migration yalnızca production build'inde çalışır** (`scripts/migrate-deploy.ts`, `VERCEL_ENV=production`). Preview build'leri prod veritabanının şemasını değiştirmez. Yeni migration eklerken geriye uyumlu (additive) yazın.
3. **Sırları asla yazdırma/commit etme.** Raporlarda yalnızca env değişkeni *isimleri*.
4. **Ödeme/abonelik ayarlarını değiştirme** (Vercel, Neon, iyzico, Firebase faturalandırma) — kullanıcı açıkça istemedikçe.
5. Her mantıksal değişiklik ayrı commit; commit mesajları Türkçe, ne + neden.
6. Kod değişikliği sonrası: `npx tsc --noEmit` + `npm test` (+ gerekiyorsa build) yeşil olmalı.
7. Kullanıcıyla iletişim Türkçe.

## Güvenlik modeli (değiştirirken dikkat)
- **Oturum oluşturma** (`app/api/auth/session`, `panel-session`): Firebase ID token REST `accounts:lookup` ile doğrulanır. E-posta ile *mevcut* hesaba bağlanma ve bootstrap süper admin yalnızca `emailVerified=true` iken (`lib/auth/sync-user.ts`).
- **Kapı kodu oturumu** (`scope: 'scanner'`): yalnızca tarama uçlarında geçerli (`verifyScannerCapableSession`). Varsayılan `verifySessionCookie` / `verifyPanelSessionCookie` scanner oturumlarını reddeder. Yeni bir panel/organizatör API'si yazarken scanner oturumunu kabul ETMEYİN.
- **Admin**: her `app/admin/**/page.tsx` `enforceAdminPageAccess(path)` çağırır; API'ler `requireAdminPermission`. Yeni admin sayfasına izin kontrolü ekleyin.
- **DB yazmaları asla otomatik yeniden denenmez** (`lib/db/connection-policy.ts`); render içinde `void` ile DB işi yapılmaz. Bkz. `docs/DECISIONS.md`.
- **Ortam ayrımı `VERCEL_ENV` ile** (`lib/runtime/deployment-env.ts`); `NODE_ENV` Preview'da da `production`dır. Canlı ödeme/iade/fatura yalnızca production; Preview salt okunur ve e-posta/push göndermez. Yeni bir dış yan etki (PSP, fatura, mesajlaşma) eklerken bu korumayı kullanın.
- **Uzak görsel indirme** sunucuda yalnızca `fetchPublicImageBuffer` ile (SSRF koruması).
- **JSON-LD** yalnızca `serializeJsonLd` / `<JsonLd>` ile gömülür.
- **Ödeme callback'leri**: tutar ve imza doğrulaması; `fulfillPaidOrder` sipariş satırını `FOR UPDATE` ile kilitler; iade biletleri PSP çağrısından önce atomik sahiplenir.

## Bilgi kaynakları
- `docs/PROJECT_INSTRUCTIONS.md` — kalıcı proje talimatları ve açık kod↔marka çelişkileri
- `docs/DECISIONS.md` — kalıcı teknik/ürün kararları (DB bağlantı politikası, marka renkleri)
- `STATUS.md` — neyin çalıştığı / doğrulandığı, açık riskler
- `ROADMAP.md` — öncelikli iş listesi (P0–P3)
- `CHANGELOG.md` — yapılan değişiklikler
- `docs/INFRASTRUCTURE.md` — altyapı envanteri (Firebase / Neon / Storage / Vercel ortamları, eksik erişimler)
- `docs/testing/auth-emulator.md` — izole Firebase Auth Emulator testleri (demo proje, fail-closed)
- `docs/kb/` — sayfa haritası, ödeme, muhasebe, admin, altyapı referansı
- `docs/*.md` — eski konu bazlı dokümanlar (bir kısmı güncel olmayabilir; kodla doğrulayın)

Geçmiş açıklamaları (eski raporlar, CURSOR_FIX_PROMPT.md vb.) uygulanmış kabul etmeyin; kodla doğrulayın.
