import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { brandColors, designTokens, neonAlpha } from './design-tokens';
import { EMAIL_BRAND as emailColors } from '@/lib/email/email-shared';

const css = readFileSync(path.join(process.cwd(), 'app/theme.css'), 'utf8');

/** Bir seçicinin ilk bloğundaki `--isim: değer;` çiftleri */
function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  expect(start, `${selector} bloğu bulunamadı`).toBeGreaterThanOrEqual(0);
  const body = css.slice(start, css.indexOf('\n}', start));
  const vars: Record<string, string> = {};
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) vars[m[1]] = m[2].trim().toLowerCase();
  return vars;
}

function resolve(vars: Record<string, string>, name: string, fallback: Record<string, string> = {}): string {
  let v = vars[name] ?? fallback[name];
  for (let i = 0; i < 5 && v?.startsWith('var('); i++) {
    const ref = v.slice(4, -1).trim();
    v = vars[ref] ?? fallback[ref];
  }
  if (!v) throw new Error(`${name} çözümlenemedi`);
  return v;
}

function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

const root = block(':root');
const dark = block('.dark');
const forceLight = block('.force-light-theme');

describe('marka renkleri — tek kaynak', () => {
  it('resmi renkler #D9F61A / #000000 / #FFFFFF', () => {
    expect(brandColors).toEqual({ neonLime: '#D9F61A', black: '#000000', white: '#FFFFFF' });
    expect(neonAlpha(0.5)).toBe('rgba(217, 246, 26, 0.5)');
  });

  it('theme.css ile design-tokens.ts aynı değerleri taşır', () => {
    expect(root['--bf-neon']).toBe(brandColors.neonLime.toLowerCase());
    expect(root['--bf-black']).toBe('#000000');
    expect(root['--bf-white']).toBe('#ffffff');
    expect(root['--bf-neon-on']).toBe('#000000');
    expect(root['--bf-neon-hover']).toBe(designTokens.color.neon.hover.toLowerCase());
    expect(root['--bf-neon-pressed']).toBe(designTokens.color.neon.pressed.toLowerCase());
    expect(root['--bf-text']).toBe(designTokens.color.text.primary.toLowerCase());
    expect(root['--bf-text-muted']).toBe(designTokens.color.text.muted.toLowerCase());
  });

  it('eski marka renkleri (#DFFF00, #FF8A00) token kaynaklarında değer olarak geçmez', () => {
    const values = Object.values({ ...root, ...dark, ...forceLight }).join(' ');
    expect(values).not.toMatch(/#dfff00|#ff8a00|223,\s*255,\s*0|255,\s*138,\s*0/);
  });
});

describe('WCAG AA kontrast', () => {
  const themes = [
    ['light', root, {}],
    ['dark', dark, root],
    ['force-light', forceLight, root]
  ] as const;

  for (const [name, vars, base] of themes) {
    it(`${name}: metin / zemin ≥ 4.5`, () => {
      const bg = resolve(vars, '--bf-bg', base);
      for (const t of ['--bf-text', '--bf-text-secondary', '--bf-text-muted']) {
        expect(contrast(resolve(vars, t, base), bg), `${name} ${t}`).toBeGreaterThanOrEqual(4.5);
      }
    });

    it(`${name}: primary buton metni (neon üstünde) ≥ 7`, () => {
      const primary = resolve(vars, '--primary', { ...root, ...base });
      const onPrimary = resolve(vars, '--primary-foreground', { ...root, ...base });
      expect(contrast(onPrimary, primary)).toBeGreaterThanOrEqual(7);
    });

    it(`${name}: odak halkası zemine karşı ≥ 3 (WCAG 1.4.11)`, () => {
      const ring = resolve(vars, '--bf-focus-ring', base);
      expect(contrast(ring, resolve(vars, '--bf-bg', base))).toBeGreaterThanOrEqual(3);
    });

    it(`${name}: vurgu metni (accent-ink) zemine karşı ≥ 4.5`, () => {
      const ink = resolve(vars, '--bf-accent-ink', { ...root, ...base });
      expect(contrast(ink, resolve(vars, '--bf-bg', base))).toBeGreaterThanOrEqual(4.5);
    });
  }

  it('neon beyaz zeminde metin olarak kullanılamaz (referans: başarısız)', () => {
    expect(contrast(brandColors.neonLime, brandColors.white)).toBeLessThan(1.5);
    expect(contrast(brandColors.neonLime, brandColors.black)).toBeGreaterThan(17);
    // açık temada link hover neon OLMAMALI
    expect(resolve(root, '--bf-text-link-hover')).not.toBe(brandColors.neonLime.toLowerCase());
  });

  it('e-posta: metin ve vurgu metni beyaz zeminde ≥ 4.5', () => {
    expect(contrast(emailColors.text, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrast(emailColors.textMuted, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrast(emailColors.accentDark, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrast(emailColors.onAccent, brandColors.neonLime)).toBeGreaterThanOrEqual(7);
  });

  it('durum renkleri: success dolgu beyaz metinle, warning-text açık zeminde ≥ 4.5', () => {
    expect(contrast('#ffffff', root['--bf-success'])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(root['--bf-warning-text'], '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrast(dark['--bf-warning-text'], '#000000')).toBeGreaterThanOrEqual(4.5);
  });
  it('rozetler: yumuşak durum zemininde durum metni ≥ 4.5 (açık + koyu)', () => {
    /** rgba(r,g,b,a) değerini koyu kart zemininin (#111111) üzerine karıştırır */
    const over = (rgba: string, bg: string): string => {
      const m = rgba.match(/rgba\(([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)\)/);
      if (!m) return rgba;
      const a = Number(m[4]);
      const b = bg.replace('#', '');
      return (
        '#' +
        [1, 2, 3]
          .map((i, k) => Math.round(Number(m[i]) * a + parseInt(b.slice(k * 2, k * 2 + 2), 16) * (1 - a)))
          .map((v) => v.toString(16).padStart(2, '0'))
          .join('')
      );
    };
    for (const kind of ['success', 'danger', 'info'] as const) {
      expect(contrast(root[`--bf-${kind}-text`], root[`--bf-${kind}-soft`]), `açık ${kind}`).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(dark[`--bf-${kind}-text`], over(dark[`--bf-${kind}-soft`], dark['--bf-card'])),
        `koyu ${kind}`
      ).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(root['--bf-warning-text'], root['--bf-warning-soft'])).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(dark['--bf-warning-text'], over(dark['--bf-warning-soft'], dark['--bf-card']))
    ).toBeGreaterThanOrEqual(4.5);
  });
});
