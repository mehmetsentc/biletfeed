import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { FORM_GUARD_ACTION, SAFE_FORM_PROPS, formGuardRedirectPath } from './safe-form';

const ROOT = join(__dirname, '..', '..');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.tsx') && !p.includes('.test.')) out.push(p);
  }
  return out;
}

describe('hassas form güvenliği (statik tarama)', () => {
  const files = [...walk(join(ROOT, 'app')), ...walk(join(ROOT, 'components'))];
  const forms = files.flatMap((f) => {
    const src = readFileSync(f, 'utf8');
    return [...src.matchAll(/<form\b([^>]*)>/g)].map((m) => ({ f: f.replace(ROOT, ''), attrs: m[1] }));
  });

  it('en az bir form bulunur (tarama çalışıyor)', () => {
    expect(forms.length).toBeGreaterThan(20);
  });

  it('her <form> ya SAFE_FORM_PROPS taşır ya da açık method+action tanımlar', () => {
    const unsafe = forms.filter(
      ({ attrs }) =>
        !attrs.includes('SAFE_FORM_PROPS') && !(/\bmethod=/.test(attrs) && /\baction=/.test(attrs))
    );
    expect(unsafe).toEqual([]);
  });

  it('açık method kullanan formlar GET değildir', () => {
    const get = forms.filter(({ attrs }) => /method=["'{]?\s*["']?get/i.test(attrs));
    expect(get).toEqual([]);
  });

  it('kök layout guard betiğini ve hydration işaretçisini içerir', () => {
    const layout = readFileSync(join(ROOT, 'app', 'layout.tsx'), 'utf8');
    expect(layout).toContain('<FormGuardScript />');
    expect(layout).toContain('<FormHydrationMarker />');
  });
});

describe('SAFE_FORM_PROPS', () => {
  it('POST ve guard ucunu hedefler', () => {
    expect(SAFE_FORM_PROPS).toEqual({ method: 'post', action: FORM_GUARD_ACTION });
  });
});

describe('formGuardRedirectPath', () => {
  const self = 'https://www.biletfeed.com/api/form-guard';
  it('aynı origin yolunu döndürür, sorgu ve hash atılır', () => {
    expect(formGuardRedirectPath('https://www.biletfeed.com/kayit?email=a%40b.c#x', self)).toBe('/kayit');
  });
  it('başka origin veya geçersiz referer → /', () => {
    expect(formGuardRedirectPath('https://evil.example/kayit', self)).toBe('/');
    expect(formGuardRedirectPath(null, self)).toBe('/');
    expect(formGuardRedirectPath('not a url', self)).toBe('/');
    expect(formGuardRedirectPath('https://www.biletfeed.com/api/x', self)).toBe('/');
  });
});

describe('POST /api/form-guard', () => {
  it('gövdeyi okumadan 303 ile aynı sayfaya döner; alanlar URL\'ye taşınmaz', async () => {
    const { POST } = await import('@/app/api/form-guard/route');
    let bodyRead = false;
    const req = new NextRequest('https://www.biletfeed.com/api/form-guard', {
      method: 'POST',
      headers: {
        referer: 'https://www.biletfeed.com/kayit',
        'content-type': 'application/x-www-form-urlencoded'
      },
      body: 'email=a%40b.c&password=GizliSifre123'
    });
    const origText = req.text.bind(req);
    req.text = async () => {
      bodyRead = true;
      return origText();
    };
    const res = await POST(req);
    expect(res.status).toBe(303);
    const loc = res.headers.get('location') ?? '';
    expect(loc).toBe('https://www.biletfeed.com/kayit?js=gerekli');
    expect(loc).not.toContain('Gizli');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(bodyRead).toBe(false);
  });
});
