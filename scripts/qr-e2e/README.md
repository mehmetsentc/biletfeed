# QR kapı tarayıcı E2E (yerel, sentetik)

Gerçek cihaz değildir: Chromium sahte kamera (`--use-file-for-fake-video-capture`) ile
gerçek tarayıcı arayüzü + `html5-qrcode` + `/api/tickets/validate` uçtan uca çalışır.
Yalnızca yerel PostgreSQL; `seed.ts` başka bir host'u reddeder.

1. Boş yerel DB: `DATABASE_URL=postgresql://...@127.0.0.1/e2e_qr npx prisma db push --skip-generate`
2. Aynı sentetik `TICKET_SECRET_KEY` hem seed hem sunucu için dışa aktarılmalı.
3. `npx tsx scripts/qr-e2e/seed.ts > $W/qr/seed.json`
4. `node scripts/qr-e2e/make-videos.cjs $W/qr/seed.json $W/qr/y4m` (ffmpeg gerekir)
5. `SKIP_MIGRATE=true npx next build && npx next start -p 3313`
6. `node scripts/qr-e2e/run-scenarios.cjs $W` ve `node scripts/qr-e2e/run-offline.cjs $W A|B`

Senaryolar: yetkisiz kapı (B kodu, A bileti), geçerli, kullanılmış, yanlış etkinlik,
iptal, iade, iki terminal eşzamanlı, ağ kesintisi ve geri gelme. Görüntü alanı 420 px
(1280 px'te tarama kutusu QR'ı tam kapsamıyor — gerçek cihazda telefon dikey kullanılmalı).
