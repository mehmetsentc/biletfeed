import { redirect } from 'next/navigation';
import { enforceAdminPageAccess } from '@/lib/auth/admin-api';
import { adminHref } from '@/lib/config/domain';

/**
 * Eski "İşlemler" ekranı, Siparişler'in "Ödeme işlemleri" sekmesine taşındı.
 * Eski bağlantılar çalışsın diye adres korunur ve yönlendirir. Sipariş verisi
 * orders.view ister; yalnız transactions.view yetkisi olan admin bu veriyi
 * zaten okuyamıyordu (API 403), yönlendirme erişimi genişletmez.
 */
export default async function AdminTransactionsRedirect() {
  await enforceAdminPageAccess('/admin/islemler');
  redirect(adminHref('/siparisler?sekme=odemeler'));
}
