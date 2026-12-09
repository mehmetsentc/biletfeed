#!/usr/bin/env python3
"""BiletFeed favicon seti — hareketli "B" bilet sembolü, Neon Lime #D9F61A + siyah zemin.

Kaynak: scripts/brand/favicon-source.png (512×512, şeffaf zemin, orijinal geometri).
Geometri değiştirilmez; yalnızca renk #D9F61A'ya eşitlenir ve siyah zemine oturtulur.
Çıktılar: public/brand/favicon.png (512), public/brand/favicon-192.png,
app/apple-icon.png (180), app/icon.png (32), app/favicon.ico (16/32/48).

Kullanım: python3 scripts/brand/generate-favicons.py
"""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
NEON = (0xD9, 0xF6, 0x1A)
BLACK = (0, 0, 0)


def master() -> Image.Image:
    src = Image.open(ROOT / 'scripts/brand/favicon-source.png').convert('RGBA')
    out = Image.new('RGB', src.size, BLACK)
    px_in, px_out = src.load(), out.load()
    for y in range(src.height):
        for x in range(src.width):
            r, g, b, a = px_in[x, y]
            # Kapsama: alfa × parlaklık (kenar yumuşatma pikselleri siyaha karışmış durumda)
            cov = min(1.0, (a / 255) * (max(r, g) / 240))
            px_out[x, y] = tuple(round(c * cov) for c in NEON)
    return out


def main() -> None:
    m = master()
    m.save(ROOT / 'public/brand/favicon.png', optimize=True)
    for size, path in [(192, 'public/brand/favicon-192.png'), (180, 'app/apple-icon.png'), (32, 'app/icon.png')]:
        m.resize((size, size), Image.LANCZOS).save(ROOT / path, optimize=True)
    m.resize((48, 48), Image.LANCZOS).save(ROOT / 'app/favicon.ico', sizes=[(16, 16), (32, 32), (48, 48)])
    print('favicon seti üretildi')


if __name__ == '__main__':
    main()
