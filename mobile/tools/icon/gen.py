# /// script
# dependencies = ["resvg-py", "pillow"]
# ///
"""Icônes de lancement et écrans de démarrage Android, d'après icon.svg (version claire de web/public/icon.svg).

uv run mobile/tools/icon/gen.py

La tuile de 512 unités d'icon.svg occupe la zone visible (72 dp) de l'icône adaptative de 108 dp.
La couche monochrome (res/drawable/ic_launcher_monochrome.xml) reprend les mêmes formes, écrites à la main,
comme l'icône de notification (res/drawable/ic_stat_ecampus.xml).
"""
import io
import re
from pathlib import Path

import resvg_py
from PIL import Image

HERE = Path(__file__).resolve().parent
RES = HERE.parents[1] / 'android/app/src/main/res'

source = (HERE / 'icon.svg').read_text()
background = re.search(r'<rect [^>]*fill="(#[0-9a-f]{6})"', source).group(1)
shapes = re.search(r'<rect [^>]*/>(.*)</svg>', source, re.S).group(1)


def render(size, view, body):
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{view}">{body}</svg>'
    data = resvg_py.svg_to_bytes(svg_string=svg, width=size, height=size)
    return Image.open(io.BytesIO(bytes(data))).convert('RGBA')


def legacy(size, clip):
    """Icône non adaptative : la tuile découpée en carré arrondi ou en rond, marge transparente."""
    body = (f'<clipPath id="c">{clip}</clipPath>'
            f'<g clip-path="url(#c)"><rect width="512" height="512" fill="{background}"/>{shapes}</g>')
    return render(size, '0 0 512 512', body)


for density, scale in {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}.items():
    out = RES / f'mipmap-{density}'
    # 108 dp pour 72 dp visibles : la tuile (512) est centrée dans un canevas de 768.
    render(round(108 * scale), '-128 -128 768 768', shapes).save(out / 'ic_launcher_foreground.png', optimize=True)
    size = round(48 * scale)
    legacy(size, '<rect x="42" y="42" width="428" height="428" rx="96"/>').save(out / 'ic_launcher.png', optimize=True)
    legacy(size, '<circle cx="256" cy="256" r="235"/>').save(out / 'ic_launcher_round.png', optimize=True)

# Écrans de démarrage : mêmes tailles qu'en place, logo (260 unités, centré en 260,259) sur un cinquième du petit côté.
for path in RES.glob('drawable*/splash.png'):
    with Image.open(path) as old:
        width, height = old.size
    scale = 0.2 * min(width, height) / 260
    vw, vh = width / scale, height / scale
    x, y = 260 - vw / 2, 259 - vh / 2
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x} {y} {vw} {vh}">'
           f'<rect x="{x}" y="{y}" width="{vw}" height="{vh}" fill="{background}"/>{shapes}</svg>')
    data = resvg_py.svg_to_bytes(svg_string=svg, width=width, height=height)
    Image.open(io.BytesIO(bytes(data))).convert('RGB').save(path, optimize=True)

(RES / 'values/ic_launcher_background.xml').write_text(
    '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
    f'    <color name="ic_launcher_background">{background.upper()}</color>\n</resources>')
