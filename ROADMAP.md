# BiletFeed — Yol Haritası

Öncelik: **P0** acil güvenlik/veri · **P1** yüksek · **P2** orta · **P3** düşük. Tamamlananlar [`CHANGELOG.md`](CHANGELOG.md)'de.

## Yayına alma (bu dal)
- [x] `claude/beautiful-goldberg-saldk7` → `main` (production, 2026-12-06)
- [ ] Bozuk feed kapaklarını yeniden üret (admin)
- [ ] Admin → Feed → "Son 30 günü oluştur ve yayınla" çalıştır
- [ ] Production'da `EINVOICE_PROVIDER` değerini doğrula (gib + kimlik bilgisi yoksa faturalar artık "skipped")

## Görev sırası (kullanıcı onaylı, 2026-12-07)
- [x] **GÖREV 01** — P2024/P1017 DB stabilizasyonu (dalda; Preview + production onayı bekliyor)
- [x] **GÖREV 01.1** — Production readiness doğrulaması (rapor sunuldu; production onayı bekliyor)
- [ ] **GÖREV 02** — Ödeme sonrası stok yetersizliğinde güvenli otomatik iade
- [ ] **GÖREV 03** — iyzico ödeme mutabakat sistemi
- [ ] **GÖREV 04** — Baseline migration ve şema güvenliği
- [ ] **GÖREV 05** — Marka kimliği ve merkezi design system standardizasyonu (P2, aşağıda)
- [ ] **GÖREV 06** — Harici etkinlik toplama, güncelleme ve doğrulama
- [ ] **GÖREV 07** — Feed ve AI haber ajanının yeniden aktifleştirilmesi
- [ ] **GÖREV 08** — Mobil, masaüstü, SEO, erişilebilirlik ve performans denetimi

## GÖREV 01 sonrası izleme
- [x] Preview'da smoke test (GET; Preview production verisini kullanıyor)
- [ ] Production onayı sonrası 15 dk / 1 sa / 24 sa / 7 gün gözlem planı (`docs/kb/00-altyapi-vercel-neon-storage.md` → Rollback planı); 7 gün Vercel loglarında `[db] connection_error` ve P1017/P2024 sayısını izle (önceki: 90 günde 12 olay)
- [ ] Neon MCP yetkisi gelince: compute autosuspend süresi, aktif bağlantı sayısı, yavaş sorgular

## P1
- [ ] **Hatırlatma cron'ları:** 24 saat hatırlatması yalnızca 06–08 / 14–16 UTC başlangıçlı etkinlikleri kapsıyor → saatlik çalıştırma veya "gönderildi" işaretiyle pencere; bildirim kullanıcı+etkinlik başına tekil; `take` üstü için sayfalama; yarıda kesilen çalıştırma telafisi
- [ ] Vercel build'indeki `npm install` açıkları (46, 2 kritik) — `npm ci` kullanımı ve audit
- [ ] DB sağlık ucu (yalnızca `SELECT 1`, kimlik/limit korumalı) — uptime izleme için
- [ ] iyzico mutabakat cron'u: `pending` + ödeme oturumu olan siparişler için `retrieve` (GÖREV 03)
- [ ] Ödeme sonrası stok yetersizse otomatik iade (GÖREV 02)
- [x] DB havuzu / P2024-P1017 (GÖREV 01 — `connection_limit` bilerek değiştirilmedi; ölçüm sonrası gerekirse ayrıca karar)
- [ ] Baseline migration + `migration_lock` (temel tablolar `db push` ile kurulmuş) (GÖREV 04)
- [ ] Onay sonrası düzenlemede yeniden onay (moderasyon)
- [ ] Gizli etkinlik / erişim şifresi: uygula (hash'li) veya UI'dan kaldır
- [ ] Bülten: abonelikten çıkış linki + `List-Unsubscribe`
- [ ] İçerik: etkinlik girişi ve feed yayın akışını yeniden başlat (site boş)

## P2
- [ ] **GÖREV 05 — Marka renkleri standardizasyonu.** Resmi: Primary Neon Lime `#D9F61A`, Brand Black `#000000`, Brand White `#FFFFFF`. `#DFFF00` eski/hatalı token; `#FF8A00` eski marka. Turuncunun uyarı/durum gibi semantik kullanımları otomatik değiştirilmeyecek. Kapsam: merkezi token sistemi, `app/theme.css`, `docs/DESIGN_SYSTEM.md`, dijital bilet görselleri, e-posta şablonları, QR bilet tasarımları, light/dark tema, admin ve organizatör panelleri, mobil navigasyon, PWA/favicon, Open Graph görselleri, ödeme arayüzleri. Neon Lime beyaz zeminde metin olarak kullanılmaz (WCAG kontrast).
- [ ] `gate-open-reminders`: uygulama içi bildirim tekrarını önle (notification tablosunda tekillik); `email_deliveries(order_id, template)` index'i (GÖREV 04 ile)
- [ ] Para alanlarını `Decimal` / kuruş `Int`'e taşı; eksik index ve unique kısıtlar
- [ ] Kupon `maxUses` atomikliği; ticketType `sold` birimini (birim vs bilet) tekleştir
- [ ] CSP nonce (unsafe-inline/eval kaldır); Upstash tabanlı merkezi rate limit
- [ ] Banner render için kimlik/önbellek sınırı (CPU DoS)
- [ ] Web push service worker; video yüklemeyi istemciden doğrudan Storage'a
- [ ] Entegrasyon/E2E testleri (checkout, callback, check-in, iade); Sentry + uptime izleme
- [ ] Light tema: logo ve neon vurguların kontrastı; hardcoded renkleri token'lara taşı
- [ ] Oturumsuz ziyaretçide `/api/auth/me` ve `panel-me` 401 çağrılarını kaldır (oturum ipucu çerezi)
- [ ] Oturum iptali (revocation) / oturum sürümü
- [ ] `ensureDbConnection()` no-op çağrılarını kaldır — 127 dosya / 321 çağrı (etkinlik/katalog 53, organizatör 48, admin 46, bilet/davetiye 40, feed 30, muhasebe 20, kullanıcı 18, bildirim/e-posta 15, ödeme 13, auth 11, sipariş 10, QR/kapı 7, cron 3, diğer 7). Hepsi tek başına `await ensureDbConnection();` ifadesi; dönüş değeri kullanan ya da bağlantı garantisine dayanan çağrı yok. Mekanik silme, alan bazında ayrı commit'ler.
- [ ] **ESLint:** Next.js 15.5'te `next lint` kullanımdan kalkıyor; ESLint CLI + flat config. Adımlar: `npm i -D eslint eslint-config-next @eslint/eslintrc`; kökte `eslint.config.mjs` (`FlatCompat` ile `next/core-web-vitals` + `next/typescript`); `package.json` → `"lint": "eslint ."`; önce yalnızca uyarı seviyesinde çalıştırıp mevcut bulguları ayrı commit'lerde temizle, sonra CI/build adımına ekle (`next build` lint'i `eslint.ignoreDuringBuilds` ile kontrol edilir). Kurallar: `react-hooks/exhaustive-deps`, `@next/next/no-img-element`, `no-floating-promises` (typescript-eslint, tip bilgili) — `void` ile DB işi yasağını otomatik yakalar.
- [ ] Feed görüntülenme: dağıtık rate limit (`rateLimitOrNullAsync`/Upstash), `ipHash`/`userId` doldurma ve IP+haber başına tekilleştirme penceresi, `feed_views` için saklama/özetleme politikası (≈150–200 B/satır; günlük 10 bin görüntülenme ≈ yılda 0,5–0,7 GB) — ürün kararı gerekli
- [ ] Repo hijyeni: mobileprovision, plist, ekran görüntüleri, ölü `/dashboard`, `lib/auth/bootstrap-admins.ts` içindeki kişisel e-postayı env'e taşı

## P3
- [ ] Native iOS/Android projelerini repoya al; mobil push; Wallet pass
- [ ] Sunucu tarafı tam metin arama
- [ ] Scraper'ın hukuki değerlendirmesi (UA, robots.txt)
- [ ] AI asistan
