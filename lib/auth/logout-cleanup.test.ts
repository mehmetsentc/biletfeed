// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { clearAuthTransientStorage } from './logout-cleanup';

describe('clearAuthTransientStorage', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('uid bağlı bildirim tercihlerini siler, misafir tercihlerini korur', () => {
    localStorage.setItem('bf-notification-prefs:uidA', '{"email":true}');
    localStorage.setItem('bf-notification-prefs:uidB', '{"email":false}');
    localStorage.setItem('bf-notification-prefs:guest', '{"push":true}');
    clearAuthTransientStorage();
    expect(localStorage.getItem('bf-notification-prefs:uidA')).toBeNull();
    expect(localStorage.getItem('bf-notification-prefs:uidB')).toBeNull();
    expect(localStorage.getItem('bf-notification-prefs:guest')).toBe('{"push":true}');
  });

  it('yalnızca cihazda tutulan profil ekstralarını ve ilgisiz anahtarları silmez', () => {
    localStorage.setItem('bf-user-profile:uidA', '{"phone":"x"}');
    localStorage.setItem('bf_city', 'istanbul');
    clearAuthTransientStorage();
    expect(localStorage.getItem('bf-user-profile:uidA')).toBe('{"phone":"x"}');
    expect(localStorage.getItem('bf_city')).toBe('istanbul');
  });

  it('OAuth geçici anahtarlarını temizler', () => {
    localStorage.setItem('bf_google_redirect_pending', '1');
    sessionStorage.setItem('bf_google_auth_error', 'x');
    clearAuthTransientStorage();
    expect(localStorage.getItem('bf_google_redirect_pending')).toBeNull();
    expect(sessionStorage.getItem('bf_google_auth_error')).toBeNull();
  });
});
