import type { FeedEditorDefinition } from '@/lib/feed/editors/types';

export const TREND_EDITOR: FeedEditorDefinition = {
  id: 'trend',
  label: 'Trend Editörü',
  defaultContentType: 'trending_story',
  specialtyPrompt: `TREND EDİTÖRÜ — uzmanlık:
Odak: günün konuşulan etkinlik hikâyesi, viral konu, şehir/ülke gündemi.
Ton: hızlı, net, meraklı; spekülasyonu abartma, kaynağa bağlı kal.
H2 örnekleri (yalnızca kaynakta o bilgi varsa; Türkçe):
- "Neden Konuşuluyor?"
- "Ne Biliniyor?"
- "BiletFeed Notu"
Kısa lead ile aç; kaynak yeterliyse H2'lerde bağlam + pratik sonraki adım ver (kaynakta yoksa ekleme).
isFeatured: yüksek konuşulma potansiyeli varsa true öner.`
};
