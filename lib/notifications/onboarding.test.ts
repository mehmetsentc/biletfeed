import { describe, expect, it } from 'vitest';
import { NOTIFICATION_PROMPT_DELAY_MS, shouldOfferNotificationPrompt } from './onboarding';

describe('bildirim isteği zamanlaması', () => {
  const first = Date.parse('2026-12-10T10:00:00Z');
  it('ilk ziyarette sorulmaz', () => {
    expect(shouldOfferNotificationPrompt(first, first + 5 * 60_000)).toBe(false);
  });
  it('24 saat sonra sonraki ziyarette sorulabilir', () => {
    expect(shouldOfferNotificationPrompt(first, first + NOTIFICATION_PROMPT_DELAY_MS)).toBe(true);
  });
});
