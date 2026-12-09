/**
 * Hassas form güvenliği (hydration öncesi / JS kapalı gönderim).
 *
 * İstemci formları `onSubmit` ile çalışır. React hydration tamamlanmadan veya
 * JavaScript kapalıyken gönderilen bir `<form>`, `method`/`action` yoksa
 * tarayıcıda native GET ile aynı sayfaya gider ve alanlar (şifre, e-posta,
 * IBAN…) URL'ye, referrer'a ve erişim loglarına düşer.
 *
 * Her istemci formu `{...SAFE_FORM_PROPS}` taşır:
 *  - `method="post"`: alanlar asla URL'ye yazılmaz.
 *  - `action=FORM_GUARD_ACTION`: gövdeyi OKUMAYAN, loglamayan ve 303 ile geri
 *    yönlendiren sunucu ucu. Hydration sonrası React `onSubmit` içinde
 *    `preventDefault` çağırdığı için bu uç normal kullanımda hiç çağrılmaz.
 *  - Hydration öncesi gönderimler `FormGuardScript` tarafından durdurulur ve
 *    hydration bitince bir kez yeniden tetiklenir.
 */
export const FORM_GUARD_ACTION = '/api/form-guard';

export const SAFE_FORM_PROPS = {
  method: 'post',
  action: FORM_GUARD_ACTION
} as const;

/** Yönlendirme hedefi: yalnızca aynı origin'in yolu; sorgu ve hash atılır. */
export function formGuardRedirectPath(referer: string | null, requestUrl: string): string {
  if (!referer) return '/';
  try {
    const ref = new URL(referer);
    const self = new URL(requestUrl);
    if (ref.origin !== self.origin) return '/';
    const path = ref.pathname;
    if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/api/')) return '/';
    return path;
  } catch {
    return '/';
  }
}
