/** GÖREV 07.2 — istemci + sunucu ortak sabitleri (node bağımlılığı yok). */
/** Toplu uygulamada yazılması zorunlu onay ifadesi (yanlış tıklamaya karşı). */
export const RECOVERY_CONFIRM_PHRASE = 'YAYINDAN KALDIR VE INCELEMEYE AL';

export const RECOVERY_CHECKS = ['source', 'facts', 'imageRights', 'originality', 'freshness'] as const;
export type RecoveryCheck = (typeof RECOVERY_CHECKS)[number];

export const RECOVERY_CHECK_LABELS: Record<RecoveryCheck, string> = {
  source: 'Kaynak doğrulandı (orijinal kaynak açıldı ve haberle örtüşüyor)',
  facts: 'Olgular kaynağa karşı kontrol edildi (tarih, rakam, alıntı, satış durumu)',
  imageRights: 'Görsel kullanım hakkı doğrulandı veya görsel değiştirildi',
  originality: 'Metin özgün (kaynaktan kopya / çeviri kopyası değil)',
  freshness: 'Haber güncel ve hâlâ doğru'
};

