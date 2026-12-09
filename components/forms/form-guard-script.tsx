import { FORM_GUARD_ACTION } from '@/lib/forms/safe-form';

/**
 * Blocking script — React hydration tamamlanana kadar güvenli formların
 * native gönderimini durdurur; hydration sonrası `FormHydrationMarker`
 * bekleyen gönderimi bir kez yeniden tetikler (React onSubmit çalışır).
 */
export function FormGuardScript() {
  const script = `
(function() {
  try {
    var guard = ${JSON.stringify(FORM_GUARD_ACTION)};
    window.__bfFormsHydrated = false;
    document.addEventListener('submit', function(e) {
      var f = e.target;
      if (window.__bfFormsHydrated || !f || !f.getAttribute) return;
      if (f.getAttribute('action') !== guard) return;
      e.preventDefault();
      f.setAttribute('data-bf-pending-submit', '1');
    }, true);
  } catch (e) {}
})();`;
  return <script dangerouslySetInnerHTML={{ __html: script }} />;
}
