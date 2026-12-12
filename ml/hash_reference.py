#!/usr/bin/env python3
"""Print a SHA-256 fingerprint and local bundle reference for an original source file."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
from pathlib import Path


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "file",
        type=Path,
        help="Path to the exact original PDF/DWG/Visio/SVG/KML/KMZ file",
    )
    parser.add_argument("--revision-id", default="manual-reference-001")
    parser.add_argument("--author-label", default="Original human-designed reference")
    args = parser.parse_args()

    if not args.file.is_file():
        parser.error(f"file does not exist: {args.file}")

    digest = sha256_file(args.file)
    safe_name = re.sub(r"[^a-zA-Z0-9._-]", "_", args.file.name)
    result = {
        "revision_id": args.revision_id,
        "source_file_name": args.file.name,
        "source_file_uri": f"local://references/{digest}/{safe_name}",
        "sha256": digest,
        "locked": True,
        "author_label": args.author_label,
    }
    print(json.dumps(result, indent=2))
    print("\nNOTE: this URI is a stable logical reference inside the exported local source bundle.")
    print("The command reads the original file only; it does not upload or modify it.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
