#!/usr/bin/env python3
"""Açık zemin için yüksek kontrastlı tek renk (siyah) logo varyantı.

`logo-dark.png` açık temada "bilet" siyah + "feed" Neon Lime kullanır; lime beyaz zeminde
düşük kontrastlıdır (≈1.2:1). Bu betik aynı alfa kanalını (geometri birebir) koruyarak
tüm harfleri #000000 yapar. Orijinal logolar değiştirilmez.

Kullanım: python3 scripts/brand/generate-logo-mono.py
"""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
PAIRS = [('logo-dark.png', 'logo-mono-black.png'), ('logo-dark-sm.png', 'logo-mono-black-sm.png')]


def main() -> None:
    for src, dst in PAIRS:
        im = Image.open(ROOT / 'public/brand' / src).convert('RGBA')
        alpha = im.getchannel('A')
        out = Image.new('RGBA', im.size, (0, 0, 0, 0))
        out.paste(Image.new('RGBA', im.size, (0, 0, 0, 255)), mask=alpha)
        out.putalpha(alpha)
        out.save(ROOT / 'public/brand' / dst, optimize=True)
        print('üretildi:', dst)


if __name__ == '__main__':
    main()
