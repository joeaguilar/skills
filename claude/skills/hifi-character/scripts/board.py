"""board - compose labelled comparison boards from render folders (system Python + Pillow).

    python board.py work/review/r03/boards --cols work/review/r02/source work/review/r03/source \
        --labels "round 2" "round 3" --views face,face34,reverse,eyes
    python board.py work/review/r03/boards --cols work/review/r03/source work/review/r03/glb \
        --labels source glb --views all --suffix parity

One board per view: <out>/<view>[-<suffix>].png, the same view from every column side by
side under its label. `--views all` takes every PNG name found in the first column.
A missing image becomes a grey tile marked "missing" so a skipped render is visible.
"""
import argparse
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


def font(size):
    for name in ('segoeuisb.ttf', 'arialbd.ttf', 'DejaVuSans-Bold.ttf'):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('out')
    ap.add_argument('--cols', nargs='+', required=True)
    ap.add_argument('--labels', nargs='+')
    ap.add_argument('--views', default='all')
    ap.add_argument('--suffix', default='')
    ap.add_argument('--height', type=int, default=900, help='tile height in pixels')
    a = ap.parse_args()
    cols = [Path(c) for c in a.cols]
    labels = a.labels or [c.parent.name + '/' + c.name for c in cols]
    if len(labels) != len(cols):
        raise SystemExit('--labels needs one label per column')
    views = sorted({p.stem for c in cols for p in c.glob('*.png')}) if a.views == 'all' else a.views.split(',')
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    head, pad = 56, 12
    f = font(30)
    for view in views:
        tiles = []
        for c in cols:
            p = c / f'{view}.png'
            if p.exists():
                im = Image.open(p).convert('RGB')
                im = im.resize((round(im.width * a.height / im.height), a.height), Image.LANCZOS)
            else:
                im = Image.new('RGB', (round(a.height * .8), a.height), (90, 90, 90))
                ImageDraw.Draw(im).text((20, 20), 'missing', fill=(230, 80, 80), font=f)
            tiles.append(im)
        w = sum(t.width for t in tiles) + pad * (len(tiles) + 1)
        board = Image.new('RGB', (w, a.height + head + pad), (24, 24, 26))
        draw = ImageDraw.Draw(board)
        x = pad
        for t, label in zip(tiles, labels):
            board.paste(t, (x, head))
            text, size = f'{label} · {view}', 30
            while size > 12 and draw.textlength(text, font=font(size)) > t.width - 8:
                size -= 2
            draw.text((x + 4, 12), text, fill=(235, 235, 235), font=font(size))
            x += t.width + pad
        name = f'{view}-{a.suffix}.png' if a.suffix else f'{view}.png'
        board.save(out / name)
        print(out / name)


if __name__ == '__main__':
    main()
