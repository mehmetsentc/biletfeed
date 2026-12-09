/**
 * Ana site, panel ve kapı oturum çerezlerini temizler ve oturumu sunucuda iptal eder.
 * `false` → sunucu taraflı iptal doğrulanamadı (çerezler yine temizlenmiş olabilir);
 * kullanıcıya başarılı iptal bildirimi gösterilmemelidir.
 */
export async function clearAllServerSessions(): Promise<boolean> {
  const run = () =>
    fetch('/api/auth/logout-all', {
      method: 'DELETE',
      credentials: 'same-origin',
      cache: 'no-store'
    });

  try {
    // Yanıt geldiyse yeniden deneme yok: ilk yanıt çerezleri zaten temizler,
    // çerezsiz ikinci istek yanlışlıkla "başarılı" görünür.
    return (await run()).ok;
  } catch {
    try {
      // Yalnızca ağ hatasında tek yeniden deneme (istek sunucuya ulaşmadı)
      return (await run()).ok;
    } catch {
      return false;
    }
  }
}
