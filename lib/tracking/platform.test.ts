// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { detectNativeAppSync } from './platform';

type W = Window & { Capacitor?: unknown };

describe('detectNativeAppSync (GÖREV 08.2)', () => {
  afterEach(() => {
    delete (window as W).Capacitor;
  });

  it('Capacitor yok → web', () => {
    expect(detectNativeAppSync()).toBe(false);
  });

  it('web sayfasında @capacitor/core window.Capacitor tanımlar → yine web sayılır', () => {
    (window as W).Capacitor = { isNativePlatform: () => false, getPlatform: () => 'web' };
    expect(detectNativeAppSync()).toBe(false);
  });

  it('gerçek native kabuk → native', () => {
    (window as W).Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios' };
    expect(detectNativeAppSync()).toBe(true);
  });
});
