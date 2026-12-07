# BiletFeed — Yol Haritası

Öncelik: **P0** acil güvenlik/veri · **P1** yüksek · **P2** orta · **P3** düşük. Tamamlananlar [`CHANGELOG.md`](CHANGELOG.md)'de.

## Yayına alma (bu dal)
- [x] `claude/beautiful-goldberg-saldk7` → `main` (production, 2026-12-06)
- [ ] Bozuk feed kapaklarını yeniden üret (admin)
- [ ] Admin → Feed → "Son 30 günü oluştur ve yayınla" çalıştır
- [ ] Production'da `EINVOICE_PROVIDER` değerini doğrula (gib + kimlik bilgisi yoksa faturalar artık "skipped")

## Görev sırası (kullanıcı onaylı, 2026-12-07)
- [x] **GÖREV 01** — P2024/P1017 DB stabilizasyonu (dalda; Preview + production onayı bekliyor)
- [ ] **GÖREV 02** — Ödeme sonrası stok yetersizliğinde güvenli otomatik iade
- [ ] **GÖREV 03** — iyzico ödeme mutabakat sistemi
- [ ] **GÖREV 04** — Baseline migration ve şema güvenliği
- [ ] **GÖREV 05** — Marka kimliği ve merkezi design system standardizasyonu (P2, aşağıda)
- [ ] **GÖREV 06** — Harici etkinlik toplama, güncelleme ve doğrulama
- [ ] **GÖREV 07** — Feed ve AI haber ajanının yeniden aktifleştirilmesi
- [ ] **GÖREV 08** — Mobil, masaüstü, SEO, erişilebilirlik ve performans denetimi

## GÖREV 01 sonrası izleme
- [ ] Preview'da smoke test; production onayı sonrası 7 gün Vercel loglarında `[db] connection_error` ve P1017/P2024 sayısını izle (önceki: 90 günde 12 olay)
- [ ] Neon MCP yetkisi gelince: compute autosuspend süresi, aktif bağlantı sayısı, yavaş sorgular

## P1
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
- [ ] `ensureDbConnection()` no-op çağrılarını (128 dosya) kaldır
- [ ] Repo hijyeni: mobileprovision, plist, ekran görüntüleri, ölü `/dashboard`, `lib/auth/bootstrap-admins.ts` içindeki kişisel e-postayı env'e taşı

## P3
- [ ] Native iOS/Android projelerini repoya al; mobil push; Wallet pass
- [ ] Sunucu tarafı tam metin arama
- [ ] Scraper'ın hukuki değerlendirmesi (UA, robots.txt)
- [ ] AI asistan
