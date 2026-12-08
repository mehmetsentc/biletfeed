#!/usr/bin/env python3
"""Uygulama/mağaza ikonlarını marka paletine (#D9F61A / #000000) yeniden renklendirir.

Geometri değişmez: eski turuncu zemin (255,84,1) → siyah, açık gri bilet+B (≈240,239,239)
→ Neon Lime #D9F61A. Kenar yumuşatma pikselleri iki renk arasındaki konuma göre
(turuncu→gri vektörüne izdüşüm) doğrusal karıştırılır. Orijinaller
`*-orange-original.png` olarak korunur; betik her zaman orijinalden üretir (idempotent).

Kullanım: python3 scripts/brand/recolor-app-icons.py
"""
from pathlib import Path
import shutil
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
ORANGE = (255, 84, 1)
GRAY = (240, 239, 239)
NEON = (0xD9, 0xF6, 0x1A)
BLACK = (0, 0, 0)
TARGETS = ['biletfeed_App_icon.png', 'playstore-assets/biletfeed_icon_512.png']


def recolor(src: Image.Image) -> Image.Image:
    src = src.convert('RGB')
    out = Image.new('RGB', src.size, BLACK)
    pi, po = src.load(), out.load()
    d = [g - o for g, o in zip(GRAY, ORANGE)]
    dd = sum(c * c for c in d)
    for y in range(src.height):
        for x in range(src.width):
            p = pi[x, y]
            t = sum((p[i] - ORANGE[i]) * d[i] for i in range(3)) / dd
            t = max(0.0, min(1.0, t))
            po[x, y] = tuple(round(BLACK[i] + (NEON[i] - BLACK[i]) * t) for i in range(3))
    return out


def main() -> None:
    for rel in TARGETS:
        path = ROOT / rel
        orig = path.with_name(path.stem + '-orange-original.png')
        if not orig.exists():
            shutil.copy2(path, orig)
        recolor(Image.open(orig)).save(path, optimize=True)
        print('yeniden renklendirildi:', rel)


if __name__ == '__main__':
    main()
