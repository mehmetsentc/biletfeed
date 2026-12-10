import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAuthTransientStorage } from './logout-cleanup';

/**
 * jsdom bağımlılığı olmadan: Web Storage arayüzünün bellek içi karşılığı.
 * (jsdom package.json'da yoktu; CI'da `npm ci` sonrası test başlatılamıyordu.)
 */
class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number) {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    this.map.set(key, String(value));
  }
}

const localStorage = new MemoryStorage();
const sessionStorage = new MemoryStorage();
vi.stubGlobal('window', globalThis);
vi.stubGlobal('localStorage', localStorage);
vi.stubGlobal('sessionStorage', sessionStorage);

describe('clearAuthTransientStorage', () => {
  afterAll(() => {
    vi.unstubAllGlobals();
  });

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
