#!/usr/bin/env python3
"""Generate icon128.png for the Fool IQ Plotter extension.

The icon is a generated asset, so it is not committed to the repo.
Run once after cloning:  python3 make-icon.py   (requires Pillow)
"""
from PIL import Image, ImageDraw

SIZE = 128
img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# indigo rounded square
d.rounded_rectangle([4, 4, SIZE - 4, SIZE - 4], radius=28, fill=(84, 87, 214, 255))

# white chart polyline with dots
pts = [(28, 86), (50, 60), (68, 72), (100, 38)]
d.line(pts, fill=(255, 255, 255, 255), width=11, joint="curve")
for (x, y) in pts:
    d.ellipse([x - 8, y - 8, x + 8, y + 8], fill=(255, 255, 255, 255))

img.save("icon128.png")
print("wrote icon128.png")
