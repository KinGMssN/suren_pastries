"""Copy app static assets to content-hashed names and write their manifest."""

import hashlib
import json
from pathlib import Path
import re


STATIC_ROOT = Path(__file__).resolve().parent / "app" / "static"
PUBLIC_STATIC_ROOT = Path(__file__).resolve().parent / "public" / "static"


def build(static_root=STATIC_ROOT):
    static_root = Path(static_root)
    manifest_path = static_root / "manifest.json"
    public_root = PUBLIC_STATIC_ROOT
    public_root.mkdir(parents=True, exist_ok=True)
    manifest = {}
    for source in sorted(static_root.rglob("*")):
        if (
            not source.is_file()
            or source == manifest_path
            or re.search(r"\.[a-f0-9]{16}\.[^.]+$", source.name)
        ):
            continue
        relative = source.relative_to(static_root).as_posix()
        data = source.read_bytes()
        digest = hashlib.sha256(data).hexdigest()[:16]
        hashed_name = f"{source.stem}.{digest}{source.suffix}"
        target = source.with_name(hashed_name)
        target.write_bytes(data)
        public_source = public_root / relative
        public_source.parent.mkdir(parents=True, exist_ok=True)
        public_source.write_bytes(data)
        public_hashed = public_source.with_name(hashed_name)
        public_hashed.write_bytes(data)
        manifest[relative] = target.relative_to(static_root).as_posix()
    manifest_path.write_text(
        json.dumps(manifest, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    (public_root / "manifest.json").write_text(
        json.dumps(manifest, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    return manifest


if __name__ == "__main__":
    result = build()
    print(f"Built {len(result)} hashed static assets; wrote {STATIC_ROOT / 'manifest.json'}")
