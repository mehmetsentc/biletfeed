# BiletFeed

Türkiye odaklı etkinlik keşfi ve biletleme platformu — [biletfeed.com](https://biletfeed.com).

- **Ana site:** etkinlikler, şehir sayfaları, sepet ve ödeme (iyzico), biletlerim, AI destekli etkinlik dergisi (feed)
- **Organizatör paneli** (`panel.`): etkinlik oluşturma/onaya gönderme, bilet türleri, koltuk planı, kupon, satış ve muhasebe raporları
- **Kapı terminali** (`giris.`): kapı kodu ile QR bilet tarama
- **Admin paneli** (`admin.`): etkinlik onayı, kullanıcı/organizatör, sipariş/iade, muhasebe, feed, 25 granüler izin
- **Destek merkezi** (`destek.`)

## Teknoloji
Next.js 15 (App Router) · React 19 · TypeScript · Tailwind 4 · Prisma 6 + Neon PostgreSQL · Firebase Auth & Storage · iyzico · Paraşüt / GİB e-Fatura · Resend · Capacitor 6 · Vercel

## Hızlı başlangıç
```bash
npm ci
cp .env.example .env.local        # değerleri doldurun (bkz. docs/KURULUM-TR.md)
docker compose up -d              # yerel Postgres 16
npm run db:setup                  # şema + seed
npm run dev
```

Doğrulama:
```bash
npx tsc --noEmit
npm test
SKIP_MIGRATE=true npx next build
```

## Dağıtım
- `main` → Vercel **Production**; diğer dallar → **Preview** (SSO korumalı).
- Build: `tsx scripts/migrate-deploy.ts && prisma generate && next build`. Migration **yalnızca production build'inde** çalışır.
- Cron'lar `vercel.json` içinde; hepsi `CRON_SECRET` ile korunur.

## Dokümantasyon
| Dosya | İçerik |
|---|---|
| [`CLAUDE.md`](CLAUDE.md) | Çalışma kuralları, güvenlik modeli (AI ajanlar ve geliştiriciler için) |
| [`STATUS.md`](STATUS.md) | Güncel durum, bilinen riskler |
| [`ROADMAP.md`](ROADMAP.md) | Öncelikli iş listesi |
| [`CHANGELOG.md`](CHANGELOG.md) | Değişiklikler |
| [`docs/kb/`](docs/kb/README.md) | Teknik referans: altyapı, sayfalar, ödeme, muhasebe, admin |
| [`docs/`](docs/) | Konu bazlı eski dokümanlar (kodla doğrulayın) |
