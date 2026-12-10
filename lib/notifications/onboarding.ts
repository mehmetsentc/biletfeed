/**
 * İlk açılış bildirim onboarding durumu (cihaz bazlı).
 * Cookie onayından sonra soft prompt gösterilir.
 */

export type NotificationOnboardingStatus = 'pending' | 'accepted' | 'dismissed';

export const NOTIFICATION_ONBOARDING_KEY = 'bf_notification_onboarding';
export const NOTIFICATION_ONBOARDING_EVENT = 'bf-notification-onboarding-change';

export function readNotificationOnboarding(): NotificationOnboardingStatus {
  if (typeof window === 'undefined') return 'pending';
  try {
    const raw = localStorage.getItem(NOTIFICATION_ONBOARDING_KEY);
    if (raw === 'accepted' || raw === 'dismissed') return raw;
  } catch {
    // ignore
  }
  return 'pending';
}

export function saveNotificationOnboarding(status: 'accepted' | 'dismissed') {
  if (typeof window === 'undefined') return;
  localStorage.setItem(NOTIFICATION_ONBOARDING_KEY, status);
  window.dispatchEvent(
    new CustomEvent(NOTIFICATION_ONBOARDING_EVENT, { detail: { status } })
  );
}

/** Cihazın siteyi ilk gördüğü an — bildirim isteği ilk ziyarette sorulmaz. */
export const FIRST_VISIT_KEY = 'bf_first_visit_at';
/** İlk ziyaretten sonra bildirim isteği için bekleme (ilk oturumda üst üste pencere olmasın). */
export const NOTIFICATION_PROMPT_DELAY_MS = 24 * 60 * 60 * 1000;

/**
 * İlk ziyaret zamanını kaydeder (yoksa) ve bildirim isteğinin artık
 * gösterilebilir olup olmadığını döndürür. Saf karar: shouldOfferNotificationPrompt.
 */
export function markVisitAndCheckPromptDue(now = Date.now()): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = localStorage.getItem(FIRST_VISIT_KEY);
    const first = raw ? Number(raw) : NaN;
    if (!Number.isFinite(first)) {
      localStorage.setItem(FIRST_VISIT_KEY, String(now));
      return false;
    }
    return shouldOfferNotificationPrompt(first, now);
  } catch {
    return false;
  }
}

export function shouldOfferNotificationPrompt(firstVisitAt: number, now: number): boolean {
  return now - firstVisitAt >= NOTIFICATION_PROMPT_DELAY_MS;
}
