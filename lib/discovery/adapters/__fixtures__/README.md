# Keşif adaptör fixture'ları

- `izmir-*.json`: İzmir Büyükşehir Belediyesi Açık Veri Portalı, Kültür Sanat Etkinlikleri API
  (https://openapi.izmir.bel.tr/api/ibb/kultursanat/), 2026-12-08 tarihli gerçek yanıtlar.
  Lisans: CC BY 4.0 — https://acikveri.bizizmir.com/tr/license. Değişiklik: uzun HTML
  açıklama alanları 700 (mekan bilgisi 300) karaktere kısaltıldı; yapı korundu.
  `izmir-detail-notfound.json`: var olmayan kimlik için API'nin döndürdüğü yanıt (200, tüm alanlar null).
- `ticketmaster-*.json`: Ticketmaster Discovery API v2 belgelerindeki yanıt yapısına göre
  ELLE HAZIRLANMIŞ sentetik veri (gerçek API yanıtı değildir; API anahtarı yok).
