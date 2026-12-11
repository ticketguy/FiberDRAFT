#!/usr/bin/env python3
"""Print a SHA-256 fingerprint for the exact hand-designed reference file."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path, help="Path to the exact original PDF/DWG/Visio/SVG/KML/KMZ file")
    parser.add_argument("--revision-id", default="manual-reference-001")
    parser.add_argument("--gcs-uri", default="", help="gs:// URI after the unchanged original file has been uploaded")
    parser.add_argument("--author-label", default="Original human-designed reference")
    args = parser.parse_args()

    if not args.file.is_file():
        parser.error(f"file does not exist: {args.file}")

    result = {
        "revision_id": args.revision_id,
        "source_file_name": args.file.name,
        "source_file_uri": args.gcs_uri or "UPLOAD_ORIGINAL_TO_GCS_AND_REPLACE_THIS_URI",
        "sha256": sha256_file(args.file),
        "locked": True,
        "author_label": args.author_label,
    }
    print(json.dumps(result, indent=2))
    if not args.gcs_uri.startswith("gs://"):
        print("\nNOTE: supply --gcs-uri after uploading this exact unchanged file to the private bucket.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
