import { describe, expect, it } from 'vitest';
import { buildContactMailto } from './contact-mailto';

describe('buildContactMailto', () => {
  it('konu ve gövdeyi kodlar, alıcı sabit kalır', () => {
    const url = buildContactMailto('destek@biletfeed.com', {
      name: 'Ayşe Yılmaz',
      email: 'ayse@example.com',
      subject: 'Bilet & iade?',
      message: 'Merhaba\r\nsatır 2'
    });
    expect(url.startsWith('mailto:destek@biletfeed.com?subject=')).toBe(true);
    const params = new URLSearchParams(url.split('?')[1]);
    expect(params.get('subject')).toBe('Bilet & iade?');
    expect(params.get('body')).toContain('Merhaba\nsatır 2');
    expect(params.get('body')).toContain('Ad Soyad: Ayşe Yılmaz');
    // Kullanıcı girdisi ek alıcı/başlık enjekte edemez
    expect(url).not.toMatch(/[&?](cc|bcc|to)=/i);
  });

  it('boş konuda varsayılan başlık, uzun mesaj kırpılır', () => {
    const url = buildContactMailto('destek@biletfeed.com', { name: '', email: '', subject: '  ', message: 'x'.repeat(5000) });
    const params = new URLSearchParams(url.split('?')[1]);
    expect(params.get('subject')).toBe('Biletfeed iletişim');
    expect(params.get('body')!.startsWith('x'.repeat(2000) + '\n')).toBe(true);
  });
});
