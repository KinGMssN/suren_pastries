"""Image validation, WebP conversion, and pluggable public image storage."""
import base64
import binascii
import hashlib
import io
import re
import secrets
from pathlib import Path

from flask import current_app
from PIL import Image, ImageOps, UnidentifiedImageError


def store_image_data_uri(data_uri):
    if not isinstance(data_uri, str):
        raise ValueError("Image data is invalid.")
    match = re.fullmatch(r"data:image/(?:png|jpeg|jpg|webp);base64,([A-Za-z0-9+/]*={0,2})", data_uri)
    if not match:
        raise ValueError("Upload a PNG, JPG, or WebP image.")
    try:
        raw = base64.b64decode(match.group(1), validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("Image data could not be decoded.") from exc
    if not raw or len(raw) > 5 * 1024 * 1024:
        raise ValueError("Images must be smaller than 5 MB.")
    try:
        image = Image.open(io.BytesIO(raw))
        image.verify()
        image = Image.open(io.BytesIO(raw))
        image = ImageOps.exif_transpose(image)
        image.thumbnail((1600, 1600), Image.Resampling.LANCZOS)
        if image.mode not in {"RGB", "RGBA"}:
            image = image.convert("RGBA" if "transparency" in image.info else "RGB")
        output = io.BytesIO()
        image.save(output, format="WEBP", quality=82, method=6)
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise ValueError("The uploaded image is not valid.") from exc
    data = output.getvalue()
    digest = hashlib.sha256(data).hexdigest()[:24]
    filename = f"{digest}-{secrets.token_hex(4)}.webp"
    backend = (current_app.config.get("IMAGE_STORAGE") or "local").lower()
    if backend == "local":
        folder = Path(current_app.config.get("IMAGE_STORAGE_DIR", "public/uploads"))
        if not folder.is_absolute():
            folder = Path(current_app.root_path).parent / folder
        folder.mkdir(parents=True, exist_ok=True)
        (folder / filename).write_bytes(data)
        return f"/uploads/{filename}"
    if backend == "vercel-blob":
        from vercel.blob import sync as blob
        uploaded = blob.put_blob(
            filename, data, access="public", content_type="image/webp",
            add_random_suffix=False,
        )
        return uploaded.url
    raise ValueError("IMAGE_STORAGE must be 'local' or 'vercel-blob'.")
