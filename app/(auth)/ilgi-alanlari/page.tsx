import { redirect } from 'next/navigation';

/**
 * Eski kayıt sonrası adımı. İlgi alanlarının sunucu tarafı (kalıcı depolama)
 * yok; kaydetmeyen bir form göstermek yerine hesap merkezine yönlendirilir.
 */
export default function InterestsOnboardingPage() {
  redirect('/profil');
}
