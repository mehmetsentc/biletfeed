import { describe, expect, it } from 'vitest';
import { sanitizeReferrer } from './referrer';

describe('sanitizeReferrer', () => {
  it('sorgu dizesindeki kişisel veriyi atar, köken + yolu korur', () => {
    expect(
      sanitizeReferrer('https://biletfeed.com/iletisim?name=Ali&email=a%40b.com&message=merhaba#x')
    ).toBe('https://biletfeed.com/iletisim');
  });

  it('dış kaynak referrer yolunu korur', () => {
    expect(sanitizeReferrer('https://www.google.com/')).toBe('https://www.google.com/');
  });

  it('boş, geçersiz veya http(s) dışı değerleri null yapar', () => {
    expect(sanitizeReferrer(null)).toBeNull();
    expect(sanitizeReferrer('  ')).toBeNull();
    expect(sanitizeReferrer('not a url')).toBeNull();
    expect(sanitizeReferrer('android-app://com.google.android.gm/')).toBeNull();
  });
});
