import { FORM_GUARD_ACTION } from '@/lib/forms/safe-form';

/**
 * Blocking script — JS açıkken güvenli formların native gönderimini asla
 * gerçekleştirmez. `window` üzerindeki bubble dinleyicisi React'in (document
 * kökü) dinleyicisinden SONRA çalışır: React `onSubmit` içinde
 * `preventDefault` çağırdıysa dokunmaz; çağırmadıysa (hydration henüz
 * tamamlanmadı) gönderimi durdurur ve bekleyen olarak işaretler.
 * `FormHydrationMarker` hydration sonrası bekleyen gönderimi yeniden tetikler.
 * JS kapalıyken bu betik çalışmaz; form POST ile `/api/form-guard`'a gider.
 */
export function FormGuardScript() {
  const script = `
(function() {
  try {
    var guard = ${JSON.stringify(FORM_GUARD_ACTION)};
    window.addEventListener('submit', function(e) {
      var f = e.target;
      if (!f || !f.getAttribute || f.getAttribute('action') !== guard) return;
      if (e.defaultPrevented) return;
      e.preventDefault();
      f.setAttribute('data-bf-pending-submit', '1');
      if (typeof window.__bfFormRetry === 'function') window.__bfFormRetry();
    }, false);
  } catch (e) {}
})();`;
  return <script dangerouslySetInnerHTML={{ __html: script }} />;
}
