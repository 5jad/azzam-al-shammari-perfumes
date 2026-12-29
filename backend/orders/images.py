"""صور الموبايل تجي 5MB وأكثر: نصغرها ونحولها WebP قبل الحفظ."""

from io import BytesIO

from django.core.files.base import ContentFile
from PIL import Image, ImageOps

MAX_SIDE = 1600


def to_webp(upload) -> ContentFile:
    upload.seek(0)
    img = ImageOps.exif_transpose(Image.open(upload))
    if img.mode in ("RGBA", "LA", "P"):
        img = img.convert("RGBA")
        white = Image.new("RGBA", img.size, "white")
        img = Image.alpha_composite(white, img)
    img = img.convert("RGB")
    img.thumbnail((MAX_SIDE, MAX_SIDE))
    out = BytesIO()
    img.save(out, "WEBP", quality=82)  # بدون EXIF، فموقع التصوير ما ينشر
    return ContentFile(out.getvalue(), name="image.webp")
