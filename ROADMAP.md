# BiletFeed — Yol Haritası

Öncelik: **P0** acil güvenlik/veri · **P1** yüksek · **P2** orta · **P3** düşük. Tamamlananlar [`CHANGELOG.md`](CHANGELOG.md)'de.

## Yayına alma (bu dal)
- [ ] `claude/beautiful-goldberg-saldk7` Preview deploy kontrolü → kullanıcı onayı → `main`'e merge (production)
- [ ] `firebase/storage.rules` yayınla (`firebase deploy --only storage`)
- [ ] Bozuk feed kapaklarını yeniden üret (admin)
- [ ] Admin → Feed → "Son 30 günü oluştur ve yayınla" çalıştır
- [ ] Production'da `EINVOICE_PROVIDER` değerini doğrula (gib + kimlik bilgisi yoksa faturalar artık "skipped")

## P1
- [ ] iyzico mutabakat cron'u: `pending` + ödeme oturumu olan siparişler için `retrieve`
- [ ] Ödeme sonrası stok yetersizse otomatik iade
- [ ] DB havuzu: Neon pooler `connection_limit`/`pool_timeout`, `directUrl`; `feedView` yazımlarını batch/asenkron yap (P2024 hataları)
- [ ] Baseline migration + `migration_lock` (temel tablolar `db push` ile kurulmuş)
- [ ] Onay sonrası düzenlemede yeniden onay (moderasyon)
- [ ] Gizli etkinlik / erişim şifresi: uygula (hash'li) veya UI'dan kaldır
- [ ] Bülten: abonelikten çıkış linki + `List-Unsubscribe`
- [ ] İçerik: etkinlik girişi ve feed yayın akışını yeniden başlat (site boş)

## P2
- [ ] Para alanlarını `Decimal` / kuruş `Int`'e taşı; eksik index ve unique kısıtlar
- [ ] Kupon `maxUses` atomikliği; ticketType `sold` birimini (birim vs bilet) tekleştir
- [ ] CSP nonce (unsafe-inline/eval kaldır); Upstash tabanlı merkezi rate limit
- [ ] Banner render için kimlik/önbellek sınırı (CPU DoS)
- [ ] Web push service worker; video yüklemeyi istemciden doğrudan Storage'a
- [ ] Entegrasyon/E2E testleri (checkout, callback, check-in, iade); Sentry + uptime izleme
- [ ] Light tema: logo ve neon vurguların kontrastı; hardcoded renkleri token'lara taşı
- [ ] Oturumsuz ziyaretçide `/api/auth/me` ve `panel-me` 401 çağrılarını kaldır (oturum ipucu çerezi)
- [ ] Oturum iptali (revocation) / oturum sürümü
- [ ] Repo hijyeni: mobileprovision, plist, ekran görüntüleri, ölü `/dashboard`, `lib/auth/bootstrap-admins.ts` içindeki kişisel e-postayı env'e taşı

## P3
- [ ] Native iOS/Android projelerini repoya al; mobil push; Wallet pass
- [ ] Sunucu tarafı tam metin arama
- [ ] Scraper'ın hukuki değerlendirmesi (UA, robots.txt)
- [ ] AI asistan
