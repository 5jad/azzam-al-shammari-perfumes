"""يحول renders الـ PNG إلى WebP للموقع: uv run --with pillow python renders/export.py <png_dir>"""
import sys
from pathlib import Path

from PIL import Image

OUT = Path(__file__).parent.parent / "frontend/public/renders"
OUT.mkdir(parents=True, exist_ok=True)
for png in Path(sys.argv[1]).glob("*.png"):
    if png.stem.partition("-")[0] in ("hero", "herowide", "product", "gift"):
        Image.open(png).convert("RGB").save(OUT / f"{png.stem}.webp", quality=82, method=6)
