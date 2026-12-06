import { describe, expect, it } from 'vitest';
import { fetchPublicImageBuffer } from '@/lib/security/safe-url';

describe('fetchPublicImageBuffer SSRF koruması', () => {
  it.each([
    'http://example.com/a.jpg',
    'https://169.254.169.254/latest/meta-data',
    'https://127.0.0.1/a.png',
    'https://localhost/a.png',
    'https://metadata.google.internal/x',
    'https://10.0.0.5/a.png'
  ])('%s reddedilir', async (url) => {
    await expect(fetchPublicImageBuffer(url)).rejects.toThrow();
  });
});
