import { describe, expect, it } from 'vitest';
import { buildAllSocialDrafts, buildSocialDraft, SOCIAL_LIMITS, toHashtag } from '@/lib/feed/social';

const post = {
  title: 'Zeytinli Rock Festivali 2027 kadrosu açıklandı ve ilk isimler arasında sürpriz gruplar yer alıyor, biletler satışta',
  summary: 'Festival ağustosta Edremit’te yapılacak. '.repeat(30),
  url: 'https://biletfeed.com/feed/zeytinli-rock-2027-kadro',
  tags: ['festival', 'zeytinli rock', 'konser', '#müzik', 'a']
};

describe('sosyal metin taslakları (yalnızca mimari)', () => {
  it('her platform sınırına uyar ve yalnızca taslaktır', () => {
    for (const d of buildAllSocialDrafts(post)) {
      expect(d.charCount, d.platform).toBeLessThanOrEqual(SOCIAL_LIMITS[d.platform].maxChars);
      expect(d.hashtags.length).toBeLessThanOrEqual(SOCIAL_LIMITS[d.platform].maxHashtags);
      expect(d.status).toBe('draft_only');
    }
  });

  it('Instagram/TikTok metnine bağlantı konmaz; X bağlantıyı 23 karakter sayar', () => {
    expect(buildSocialDraft('instagram', post).link).toBeNull();
    expect(buildSocialDraft('instagram', post).text).toContain('profildeki bağlantı');
    const x = buildSocialDraft('x', post);
    expect(x.text).toContain(post.url);
    expect(x.charCount).toBeLessThanOrEqual(280);
  });

  it('hashtag normalizasyonu', () => {
    expect(toHashtag('zeytinli rock')).toBe('#ZeytinliRock');
    expect(toHashtag('#müzik')).toBe('#Müzik');
    expect(toHashtag('a')).toBeNull();
  });
});
