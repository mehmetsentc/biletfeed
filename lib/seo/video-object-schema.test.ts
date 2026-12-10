import { describe, expect, it } from 'vitest';
import { buildFeedVideoObjectSchema } from '@/lib/seo/schemas';

const base = {
  name: 'Video',
  description: 'Açıklama',
  embedUrl: 'https://www.youtube-nocookie.com/embed/abc',
  contentUrl: 'https://www.youtube.com/watch?v=abc',
  thumbnailUrl: 'https://i.ytimg.com/vi/abc/hqdefault.jpg',
  pageUrl: 'https://biletfeed.com/feed/ornek'
};

describe('buildFeedVideoObjectSchema', () => {
  it('gerçek yükleme tarihi yoksa VideoObject üretmez (tarih uydurulmaz)', () => {
    expect(buildFeedVideoObjectSchema({ ...base, uploadDate: null })).toBeNull();
  });

  it('küçük görsel yoksa üretmez (Google zorunlu alanı)', () => {
    expect(
      buildFeedVideoObjectSchema({ ...base, thumbnailUrl: null, uploadDate: '2026-12-01T10:00:00Z' })
    ).toBeNull();
  });

  it('tarih ve görsel varsa zorunlu alanlarla üretir', () => {
    const v = buildFeedVideoObjectSchema({ ...base, uploadDate: '2026-12-01T10:00:00Z' });
    expect(v).toMatchObject({
      '@type': 'VideoObject',
      uploadDate: '2026-12-01T10:00:00Z',
      thumbnailUrl: [base.thumbnailUrl]
    });
  });
});
