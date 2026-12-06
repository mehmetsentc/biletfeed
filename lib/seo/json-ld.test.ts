import { describe, expect, it } from 'vitest';
import { serializeJsonLd } from '@/lib/seo/json-ld';

describe('serializeJsonLd', () => {
  it('</script> kaçışı yapar ve geri parse edilebilir kalır', () => {
    const data = { name: '</script><script>alert(1)</script> & <!--' };
    const out = serializeJsonLd(data);
    expect(out).not.toContain('<');
    expect(out).not.toContain('>');
    expect(JSON.parse(out)).toEqual(data);
  });
});
