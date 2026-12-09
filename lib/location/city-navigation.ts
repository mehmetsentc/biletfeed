/**
 * Şehir seçiminden sonra kullanıcının bulunduğu sayfada kalıp kalmayacağı.
 *
 * Otomatik açılan (ilk ziyaret, konum tespit edilemedi) şehir penceresi
 * kullanıcıyı bulunduğu sayfadan koparmamalıdır: ödeme sayfasına doğrudan
 * gelen alıcı şehir seçince etkinlik listesine atılıyordu.
 * Yalnızca kullanıcının kendi açtığı seçimde etkinlik listesine gidilir.
 */
export function shouldStayOnPageAfterCityChoice(params: {
  pathname: string;
  refreshOnly?: boolean;
  autoPrompted: boolean;
}): boolean {
  if (params.refreshOnly) return true;
  if (params.pathname === '/') return true;
  return params.autoPrompted;
}
