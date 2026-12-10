/**
 * Etkinlik çalışma alanı sekmeleri — mevcut route'lara etkinlik bağlamıyla
 * bağlanır (yeni backend yok). Her hedef sayfa etkinliği sunucuda
 * organizatöre göre doğrular; burada yalnız bağlantı üretilir.
 */
export type EventWorkspaceTab = 'overview' | 'edit' | 'orders' | 'tickets' | 'invitations';

export function eventWorkspaceTabs(eventId: string): {
  id: EventWorkspaceTab;
  label: string;
  href: string;
}[] {
  const id = encodeURIComponent(eventId);
  return [
    { id: 'overview', label: 'Genel Bakış', href: `/organizator-panel/etkinlik/${id}` },
    { id: 'edit', label: 'Etkinlik Bilgileri', href: `/organizator-panel/etkinlik/${id}/duzenle` },
    { id: 'orders', label: 'Siparişler', href: `/organizator-panel/siparisler?eventId=${id}` },
    { id: 'tickets', label: 'Biletler ve Katılımcılar', href: `/organizator-panel/biletler?event=${id}` },
    { id: 'invitations', label: 'Davetiyeler', href: `/organizator-panel/davetiyeler?eventId=${id}` }
  ];
}
