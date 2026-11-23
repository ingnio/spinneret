"""Rebuild the small-size icons from the simplified logo.

Three versions of the logo, by size (sources in src-tauri/icons/source):
  16-24px   spinneret-mark.png        spider in a ring, nothing else
  32-48px   spinneret-simplified.png  spider, window and thumbnails
  64px up   ../icon.png               the detailed logo

spinneret-mark.png is a render of spinneret-mark.svg. After editing the SVG:
  npx tauri icon src-tauri/icons/source/spinneret-mark.svg -o <tmp> --png 512
and copy <tmp>/512x512.png over it.

Usage (from the repo root):
  python scripts/build-small-icons.py

Do not run a plain `tauri icon` over src-tauri/icons afterwards without
re-running this: it would put the detailed logo back into the small sizes.
"""
import io
import struct
from pathlib import Path

from PIL import Image, ImageFilter

root = Path(__file__).resolve().parent.parent
icons = root / "src-tauri" / "icons"

MARK_SIZES = [16, 24]              # spider-only mark
SIMPLE_SIZES = [32, 48]            # simplified logo
DETAIL_SIZES = [64, 128, 256]      # detailed logo

simple = Image.open(icons / "source" / "spinneret-simplified.png").convert("RGBA")
mark = Image.open(icons / "source" / "spinneret-mark.png").convert("RGBA")
detail = Image.open(icons / "icon.png").convert("RGBA")


def small(size: int) -> Image.Image:
    if size <= 24:
        return mark.resize((size, size), Image.LANCZOS)
    im = simple.resize((size, size), Image.LANCZOS)
    # A touch of sharpening keeps the thin strokes from washing out
    if size == 32:
        im = im.filter(ImageFilter.UnsharpMask(radius=0.6, percent=80, threshold=0))
    return im


def png_bytes(im: Image.Image) -> bytes:
    buf = io.BytesIO()
    im.save(buf, "PNG", optimize=True)
    return buf.getvalue()


frames = [(s, png_bytes(small(s))) for s in MARK_SIZES + SIMPLE_SIZES]
frames += [(s, png_bytes(detail.resize((s, s), Image.LANCZOS))) for s in DETAIL_SIZES]

# ICO with PNG-encoded frames (supported since Windows Vista).
header = struct.pack("<HHH", 0, 1, len(frames))
offset = 6 + 16 * len(frames)
entries, blobs = b"", b""
for size, data in frames:
    dim = 0 if size >= 256 else size
    entries += struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(data), offset)
    blobs += data
    offset += len(data)
(icons / "icon.ico").write_bytes(header + entries + blobs)

small(32).save(icons / "32x32.png", optimize=True)
small(30).save(icons / "Square30x30Logo.png", optimize=True)
small(44).save(icons / "Square44x44Logo.png", optimize=True)
small(50).save(icons / "StoreLogo.png", optimize=True)
# Browser tabs show the favicon at 16-32px: the spider mark reads best there
mark.resize((64, 64), Image.LANCZOS).save(root / "public" / "favicon.png", optimize=True)
print("wrote icon.ico (%s) and the small PNGs" % ", ".join(str(s) for s, _ in frames))
