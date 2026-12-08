"""Measure the 80/15/5 colour split of a screenshot against the DESIGN.md token families.

Usage: python3 -I scripts/design/measure_split.py <screenshot.png> <tokens.css> <light|dark> [crop_x_max]

Each pixel is assigned to the nearest token in one of three families (within a distance of 30);
everything else (text, icons, tags, state marks) is reported as "text/marks" and excluded from the shares.
Requires Pillow.
"""
import re
import sys

from PIL import Image

FAMILIES = {
    "primary (frost)": ["ground", "surface", "surface-hover", "ground-line", "code-bg"],
    "secondary (steel)": ["rail", "rail-active", "rail-line"],
    "accent (glacier)": ["accent", "accent-hover", "accent-soft", "accent-on-steel",
                         "frost-hatch", "frost-fill"],
}


def tokens(css, theme):
    for sel, body in re.findall(r"(:root(?:\.dark)?) \{(.*?)\}", open(css).read(), re.S):
        if (theme == "dark") == sel.endswith(".dark"):
            return dict(re.findall(r"--color-([\w-]+): (#[0-9A-Fa-f]{6});", body))
    raise SystemExit(f"no {theme} block in {css}")


def main():
    png, css, theme = sys.argv[1:4]
    xmax = int(sys.argv[4]) if len(sys.argv) > 4 else None
    tok = tokens(css, theme)
    ref = [(fam, tuple(int(tok[k][i:i + 2], 16) for i in (1, 3, 5)))
           for fam, keys in FAMILIES.items() for k in keys if k in tok]
    im = Image.open(png).convert("RGB")
    if xmax:
        im = im.crop((0, 0, xmax, im.height))
    counts = {fam: 0 for fam in FAMILIES}
    other = 0
    for n, (r, g, b) in im.getcolors(im.width * im.height):
        fam, rgb = min(ref, key=lambda fr: sum((a - c) ** 2 for a, c in zip(fr[1], (r, g, b))))
        if sum((a - c) ** 2 for a, c in zip(rgb, (r, g, b))) <= 30 ** 2:
            counts[fam] += n
        else:
            other += n
    painted = sum(counts.values())
    print(f"{theme}: " + ", ".join(f"{fam} {v / painted * 100:.1f}%" for fam, v in counts.items())
          + f"  (text/marks excluded: {other / (painted + other) * 100:.1f}% of pixels)")


if __name__ == "__main__":
    main()
