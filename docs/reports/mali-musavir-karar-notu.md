# Mali müşavir karar notu — BiletFeed satış modeli

Tarih: 09.12.2026 · Tek sayfa · Kararınız gerektiren konular

## Soru: BiletFeed aracı mı (pazaryeri), yoksa doğrudan satıcı mı?

| | **A) Aracı (pazaryeri / komisyoncu)** | **B) Doğrudan satıcı** |
|---|---|---|
| Biletin satıcısı | Organizatör | BiletFeed |
| BiletFeed'in geliri | Yalnızca hizmet bedeli / komisyon | Biletin tamamı |
| BiletFeed'in kestiği fatura | Komisyon için **organizatöre**; müşteriye yalnızca hizmet bedeli faturası (varsa) | Bilet bedelinin tamamı için **müşteriye** |
| Bilet bedeli faturası | Organizatör keser (veya organizatör adına düzenleme) | BiletFeed keser; organizatör BiletFeed'e fatura keser |
| KDV matrahı (BiletFeed) | Komisyon tutarı | Bilet bedelinin tamamı |
| Tahsil edilen para | Organizatörün emanet parası; hakediş olarak ödenir | BiletFeed'in hasılatı; organizatöre alım bedeli ödenir |

## Sistemin bugün yaptığı (kod gereği, değiştirilmedi)

- Komisyon oranı: platform varsayılanı **%6** (organizatöre özel oran tanımlanabiliyor).
- KDV: **%20**; brüt satış tutarından ayrıştırılıyor.
- Hakediş: brüt − komisyon. Örnek: 100 TL satış → 6 TL komisyon → 94 TL hakediş.
- Ödeme sağlayıcısı kesintisi: ekranlarda "**Tahmini**" olarak gösteriliyor. Sağlayıcı verisiyle doğrulanmadı (`providerVerified: false`). Kesin kayıt değildir.
- Fatura: Paraşüt üzerinden e-Arşiv (bireysel) / e-Fatura (kurumsal, 10 haneli VKN). Bireysel alıcıda vergi numarası istenmiyor.

## Sizden istenen kararlar

1. Model **A mı, B mi**? Paraşüt'te fatura kalemleri ve alıcının kim olacağı bu karara göre ayarlanacak.
2. Müşteriye kesilen faturada **bilet bedeli** ve **hizmet bedeli** ayrı kalem mi olmalı?
3. %6 komisyon KDV dahil mi, hariç mi? Hesaplamada %20 KDV doğru mu? (Etkinlik türüne göre bilet KDV oranı farklı olabilir.)
4. İade/iptal: komisyonun iadesi ve iade faturası / iptal faturası kuralı.
5. Ödeme sağlayıcısı kesintisini kim üstlenir: BiletFeed mi, organizatör mü?
6. Organizatörler komisyon faturası alabilmek için hangi bilgileri vermeli? (VKN/TCKN, vergi dairesi ve adres şu anda toplanıyor.)
7. MERSİS numarasının web sitesinde gösterilmesi zorunlu mu? Doğrulanmış numara nedir?

Bu kararlar gelmeden vergi veya fatura kuralları değiştirilmeyecek ve gerçek mali belge düzenlenmeyecek.
