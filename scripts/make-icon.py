"""Generate build/icon.png (512) + build/icon.ico (multi-size) for GrafcetMaker.

Motif: dark rounded tile, white IEC spine — initial step (double border),
transition bar, step — drawn with PIL primitives.
"""
from PIL import Image, ImageDraw
import os

S = 512
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
ink = (232, 234, 238, 255)

# rounded tile
d.rounded_rectangle([16, 16, S - 16, S - 16], radius=96, fill=(17, 20, 24, 255), outline=ink, width=10)

spine_x = 256
sw = 17  # stroke width

# initial step (double border square) centred on spine, top
d.rectangle([spine_x - 52, 84, spine_x + 52, 188], outline=ink, width=sw)
d.rectangle([spine_x - 34, 102, spine_x + 34, 170], outline=ink, width=sw - 4)

# spine down to transition bar
d.line([(spine_x, 188), (spine_x, 256)], fill=ink, width=sw)

# transition bar (thick horizontal)
d.line([(120, 256), (392, 256)], fill=ink, width=sw + 8)

# spine continues to lower step
d.line([(spine_x, 256), (spine_x, 330)], fill=ink, width=sw)

# lower step (single border)
d.rectangle([spine_x - 52, 330, spine_x + 52, 434], outline=ink, width=sw)

os.makedirs("build", exist_ok=True)
img.save("build/icon.png")
img.save(
    "build/icon.ico",
    format="ICO",
    sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
)
print("built build/icon.png + build/icon.ico")
