import { describe, expect, it } from 'vitest';
import { toSafeEmbed, validateFeedMediaUrl } from '@/lib/feed/embed';

describe('güvenli gömme', () => {
  it('YouTube biçimleri gizlilik modlu oynatıcıya çevrilir', () => {
    for (const u of [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10',
      'https://youtu.be/dQw4w9WgXcQ',
      'https://youtube.com/shorts/dQw4w9WgXcQ',
      'https://m.youtube.com/embed/dQw4w9WgXcQ'
    ]) {
      expect(toSafeEmbed(u)?.embedUrl, u).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    }
  });

  it('izin listesi dışı, http ve javascript adresleri reddedilir', () => {
    expect(toSafeEmbed('https://evil.example.com/embed/x')).toBeNull();
    expect(toSafeEmbed('http://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(toSafeEmbed('javascript:alert(1)')).toBeNull();
    expect(toSafeEmbed('https://www.youtube.com/watch?v=<script>')).toBeNull();
    expect(toSafeEmbed('https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ')).toBeNull();
  });

  it('Vimeo ve Spotify', () => {
    expect(toSafeEmbed('https://vimeo.com/76979871')?.embedUrl).toBe('https://player.vimeo.com/video/76979871?dnt=1');
    expect(toSafeEmbed('https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=x')?.embedUrl).toBe(
      'https://open.spotify.com/embed/track/4uLU6hMCjMI75M1A2tKUQC'
    );
  });

  it('admin medya doğrulaması: harici mp4 hotlink reddedilir', () => {
    expect(validateFeedMediaUrl('embed', 'https://evil.com/x')).toMatch(/YouTube/);
    expect(validateFeedMediaUrl('video', 'https://cdn.other.com/clip.mp4')).toMatch(/kendi depolamamızdan/);
    expect(validateFeedMediaUrl('video', '/uploads/clip.mp4')).toBeNull();
    expect(validateFeedMediaUrl('image', 'https://x.com/a.jpg')).toBeNull();
  });
});
