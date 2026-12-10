# FAZ 4: kullanıcı deneyimi altyapı envanteri

Dal: `design/faz4-user-experience` (FAZ 3 dalının üzerinden). Bu belge, geliştirmeden önce kod üzerinde yapılan incelemenin çıktısıdır. Kural: yalnız arka ucu var olan özellikler ekrana taşınır, auth ve QR güvenliği değişmez, finans bekleme modunda kalır.

## Mevcut sayfalar: `app/(site)/(account)`, `AccountShell`

| Kapsam | Rota | Arka uç | Durum |
|---|---|---|---|
| Profil | `/profil`, `/profil/bilgilerim`, `/profil/duzenle` | `GET/PATCH /api/users/profile`, avatar | var |
| Biletlerim | `/biletlerim` | `getPurchasedTicketsByUser`, aktarım listesi | var |
| Bilet detayı / QR | `/biletlerim/[id]` | `getTicketById(id, uid)`, `/api/tickets/[id]/pdf\|image\|download\|wallet`, `/api/tickets/qr` | var |
| Bilet aktarma | detay içinde | `/api/tickets/[id]/transfer`, `/transfers/[id]/accept` | var |
| Dijital cüzdan | detay içinde | `/api/tickets/[id]/wallet`; `WALLET_ENABLED` bayrağıyla | **bayrakla kapalı**, açılmayacak |
| Favoriler | `/favorilerim` | `GET/POST /api/favorites` | var |
| Takip edilenler | `/profil` alt bölümü | `GET/POST /api/follows` | var |
| Değerlendirmeler | `/degerlendirmelerim` | `/api/reviews` | var |
| Bildirimler | `/bildirimler` | `GET/PATCH /api/notifications` | var |
| Bildirim tercihleri | `/profil/ayarlar` | `GET/PATCH /api/account/notification-preferences` | var |
| İlgi alanları | `/profil/ilgi-alanlari` | profil | var |
| E-posta / şifre | `/profil/email`, `/profil/sifre` | Firebase istemci | var; auth akışı değişmeyecek |
| Oturum yönetimi | `/profil/ayarlar` | `POST /api/auth/revoke-all-sessions`, `logout-all` | var |
| Destek | `/profil/destek` | `POST /api/support` | var |
| **Sipariş geçmişi** | **yok** | `GET /api/orders/[orderId]` (oturum sahibine) var; liste ucu yok | yeni sayfa için sunucu bileşeni gerekir (yalnız okuma, yeni API/migration gerekmez) |
| Fatura bilgileri | yok | e-Arşiv akışı finans bekleme modunda | **bekleme**: yalnız bilgilendirme |

## FAZ 4 iş sırası (öneri, kapsam onaylı brief'ten)
1. Hesap kabuğu ve mobil navigasyon: ortak başlık, alt gezinme, koyu/açık tema doğrulaması.
2. Biletlerim: yaklaşan / geçmiş ayrımı, kart düzeni, boş durum; bilet detayında QR ekranı (parlaklık uyarısı, çevrimdışı kod gösterimi). QR üretimi ve doğrulama anahtarı mantığı değişmez.
3. Sipariş geçmişi: oturum sahibinin siparişleri, salt okunur, sunucu bileşeni; ödeme/iade eylemi yok.
4. Favoriler, takip edilenler, bildirimler: ortak liste ve boş durum bileşenleri.
5. Güvenlik ve oturumlar: mevcut "tüm oturumları kapat" ucunu açık bir bölümde göstermek.
6. Destek: mevcut talep formu; gerçek müşteriye test mesajı gönderilmez.

## Değişmeyecekler
Firebase token doğrulama, oturum çerezleri, scanner kapsamı, `validationToken` üretimi ve doğrulaması, ödeme / iade / fatura akışları, `WALLET_ENABLED` varsayılanı, migration'lar.
