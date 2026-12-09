import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ClickToLoadEmbed } from '@/components/feed/click-to-load-embed';
import { toSafeEmbed } from '@/lib/feed/embed';

describe('ClickToLoadEmbed', () => {
  it('ilk çizimde üçüncü taraf iframe/istek yok; erişilebilir oynat düğmesi var', () => {
    const embed = toSafeEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ')!;
    const html = renderToStaticMarkup(
      createElement(ClickToLoadEmbed, { provider: embed.provider, embedUrl: embed.embedUrl, watchUrl: embed.watchUrl, title: 'Klip' })
    );
    expect(html).not.toContain('<iframe');
    expect(html).not.toContain('youtube-nocookie.com/embed');
    expect(html).not.toContain('i.ytimg.com');
    expect(html).toMatch(/<button[^>]*aria-label="Klip — YouTube oynatıcısını yükle ve oynat"/);
    expect(html).toContain('rel="noopener noreferrer"');
  });
});
