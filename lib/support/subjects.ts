/**
 * Destek talebi konuları. Bağımlılıksız tutulmalı: istemci bileşenleri
 * (destek formu, hesap destek sayfası) bunu import eder. Prisma kullanan
 * servisleri buraya import etmeyin.
 */
export const SUPPORT_SUBJECTS = {
  refund: {
    label: 'İptal/İade',
    description: 'Bilet iptal ve iade işlemleri'
  },
  other: {
    label: 'Diğer Talepler',
    description: 'Genel sorular ve öneriler'
  }
} as const;

export type SupportCategory = keyof typeof SUPPORT_SUBJECTS;
