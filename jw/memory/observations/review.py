"""Human-only status changes for JW observations, with compare-before-write."""

from __future__ import annotations

import argparse
import hashlib
import os
import tempfile
from pathlib import Path

from .store import read_observation_document, write_observation_document


def review_observation(path: Path, expected_hash: str, status: str, note: str) -> None:
    if path.is_symlink() or not note.strip():
        raise ValueError("Review requires a regular observation and a rationale")
    original = path.read_bytes()
    if hashlib.sha256(original).hexdigest() != expected_hash:
        raise ValueError("Observation changed since inspection")
    document = read_observation_document(path)
    if not document or document[0].id != path.stem:
        raise ValueError("Observation identity mismatch")
    metadata, body = document
    if (metadata.status, status) not in {
        ("active", "candidate"),
        ("candidate", "active"),
        ("candidate", "invalidated"),
        ("active", "invalidated"),
    }:
        raise ValueError("Invalid observation review transition")
    metadata.status = status
    metadata.review_note = (
        (metadata.review_note or "") + "\n" + status + ": " + note.strip()
    ).strip()
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        temp = Path(stream.name)
    try:
        write_observation_document(temp, metadata=metadata, body=body)
        if path.read_bytes() != original:
            raise ValueError("Observation changed during review")
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


if __name__ == "__main__":
    from jw.paths import MEMORIES_DIR

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", type=Path)
    parser.add_argument("status", choices=["candidate", "active", "invalidated"])
    parser.add_argument("--sha256", required=True)
    parser.add_argument("--note", required=True)
    args = parser.parse_args()
    if not args.path.resolve().is_relative_to(
        (MEMORIES_DIR / "observations").resolve()
    ):
        parser.error("Expected an observation under JW_MEMORIES_DIR")
    review_observation(args.path, args.sha256, args.status, args.note)
    print(args.path.stem, args.status)
