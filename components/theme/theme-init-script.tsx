import {
  DEFAULT_THEME_PREFERENCE,
  THEME_COOKIE_NAME,
  THEME_STORAGE_KEY
} from '@/lib/cookies/theme-preference.constants';
import { COOKIE_CONSENT_NAME } from '@/lib/cookies/consent';

/** Blocking script — applies theme class before first paint (cookie > localStorage > system). */
export function ThemeInitScript() {
  const script = `
(function() {
  try {
    var cookieKey = ${JSON.stringify(THEME_COOKIE_NAME)};
    var storageKey = ${JSON.stringify(THEME_STORAGE_KEY)};
    var cookieMatch = document.cookie.match(new RegExp('(?:^|; )' + cookieKey + '=([^;]*)'));
    var stored = cookieMatch ? decodeURIComponent(cookieMatch[1]) : null;
    if (!stored) {
      try { stored = localStorage.getItem(storageKey); } catch (e) {}
    }
    var theme = stored === 'light' || stored === 'dark' || stored === 'system'
      ? stored
      : ${JSON.stringify(DEFAULT_THEME_PREFERENCE)};
    // GÖREV 08.2: next-themes'in satır içi betiği bundan sonra çalışır ve yalnızca
    // localStorage'ı okur. Çerez .biletfeed.com genelinde paylaşılır, localStorage
    // alan başınadır; boş/eski değer ilk boyamada yanlış temaya döndürüyordu.
    if (cookieMatch && theme === stored) {
      try { if (localStorage.getItem(storageKey) !== theme) localStorage.setItem(storageKey, theme); } catch (e) {}
    }
    var resolved = theme;
    if (theme === 'system') {
      resolved = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    var root = document.documentElement;
    if (resolved === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.style.colorScheme = resolved;
    // GÖREV 08: çerez tercihi daha önce verildiyse SSR'daki onay şeridi ilk boyamadan önce gizlenir
    var consentMatch = document.cookie.match(new RegExp('(?:^|; )' + ${JSON.stringify(COOKIE_CONSENT_NAME)} + '=(all|necessary)(?:;|$)'));
    if (consentMatch) root.setAttribute('data-consent', consentMatch[1]);
  } catch (e) {}
})();
`.trim();

  return (
    <script
      dangerouslySetInnerHTML={{ __html: script }}
      suppressHydrationWarning
    />
  );
}
