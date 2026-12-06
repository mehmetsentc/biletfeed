import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * sharp/librsvg SVG metinlerini fontconfig ile çizer. Vercel'de sistem fontu
 * (Arial vb.) yok → metinler □□□ (tofu) çıkar. Repodaki Noto Sans dosyalarını
 * gösteren bir fontconfig dosyası üretip FONTCONFIG_FILE ile tanıtır.
 *
 * Fontconfig süreç başına bir kez başlatılır: SVG metni çizilmeden ÖNCE çağırın.
 * Fontlar `outputFileTracingIncludes` ile /api/** fonksiyonlarına dahil edilir.
 */
export const SVG_FONT_FAMILY = "'Noto Sans', Arial, Helvetica, sans-serif";

let configured = false;

export function ensureSvgFontconfig(): void {
  if (configured) return;
  configured = true;
  try {
    const fontDir = path.join(process.cwd(), 'assets/fonts');
    if (!fs.existsSync(fontDir)) return;
    const dir = path.join(os.tmpdir(), 'biletfeed-fontconfig');
    fs.mkdirSync(path.join(dir, 'cache'), { recursive: true });
    const confPath = path.join(dir, 'fonts.conf');
    fs.writeFileSync(
      confPath,
      `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
  <dir>${fontDir}</dir>
  <cachedir>${path.join(dir, 'cache')}</cachedir>
  <alias><family>Arial</family><prefer><family>Noto Sans</family></prefer></alias>
  <alias><family>sans-serif</family><prefer><family>Noto Sans</family></prefer></alias>
</fontconfig>
`
    );
    process.env.FONTCONFIG_FILE = confPath;
  } catch (err) {
    console.error('[fonts] fontconfig hazırlanamadı', err);
  }
}
