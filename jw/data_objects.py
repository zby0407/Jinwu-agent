"""Verified, task-local scientific originals shared by receipts and experiments."""

from __future__ import annotations

import hashlib
import os
import re
import shutil
import stat
import sys
import tempfile
from pathlib import Path

from filelock import FileLock

OBJECTS = "scientific_data/objects"


def sha256_file(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def clone_file(source: Path, destination: Path) -> None:
    """Make a private inode, sharing blocks where possible. Never link mutable files."""
    if sys.platform == "darwin":
        import ctypes

        libc = ctypes.CDLL(None, use_errno=True)
        if libc.clonefile(os.fsencode(source), os.fsencode(destination), 0) == 0:
            return
    with source.open("rb") as src, destination.open("xb") as dst:
        if sys.platform.startswith("linux"):
            import fcntl

            try:
                fcntl.ioctl(dst, getattr(fcntl, "FICLONE", 0x40049409), src.fileno())
                return
            except OSError:
                pass
        shutil.copyfileobj(src, dst, length=1024 * 1024)


class DataObjects:
    """Immutable, content-addressed originals. The workspace owns the namespace."""

    def __init__(self, workspace: Path):
        self.workspace = workspace.resolve()
        self.root = self.workspace / OBJECTS / "sha256"

    @staticmethod
    def _check_object_path(path: Path) -> None:
        # On Windows a non-strict resolve() can change spelling while a peer
        # creates the missing shard. Inspect each existing component in place,
        # including ancestors of a new workspace and dangling leaf links.
        for current in (*reversed(path.parents), path):
            try:
                info = current.lstat()
            except FileNotFoundError:
                return
            if stat.S_ISLNK(info.st_mode) or (
                os.name == "nt"
                and info.st_reparse_tag == stat.IO_REPARSE_TAG_MOUNT_POINT
            ):
                raise ValueError("scientific object path cannot follow a symlink")

    def _path(self, digest: str, suffix: str) -> Path:
        if not re.fullmatch("[0-9a-f]{64}", digest) or not re.fullmatch(
            r"(?:\.[a-z0-9]{1,16})?", suffix
        ):
            raise ValueError("invalid scientific object key")
        path = self.root / digest[:2] / (digest + suffix)
        self._check_object_path(path)
        return path

    def resolve_ref(self, reference: str, sha256: str) -> Path:
        """Resolve a portable receipt only within this workspace's object namespace."""
        if (
            not isinstance(reference, str)
            or not isinstance(sha256, str)
            or not sha256.startswith("sha256:")
        ):
            raise ValueError("invalid scientific object reference")
        digest = sha256.removeprefix("sha256:")
        path = self._path(digest, Path(reference).suffix)
        if path.relative_to(self.workspace).as_posix() != reference:
            raise ValueError("invalid scientific object reference")
        return path

    def retain_from(self, worktree: Path) -> None:
        """Keep originals acquired on a disposable branch, even when archived."""
        other = DataObjects(worktree)
        other._check_object_path(other.root)
        if not other.root.exists():
            return
        for shard in other.root.iterdir():
            other._check_object_path(shard)
            if not re.fullmatch("[0-9a-f]{2}", shard.name):
                raise ValueError("invalid experiment object directory")
            for path in shard.iterdir():
                if path.name == ".publish.lock":
                    continue
                if other.verify(path.stem, path.suffix) != path:
                    raise ValueError("invalid experiment object location")
                self.put(path, path.stem, path.suffix)

    def verify(self, digest: str, suffix: str = "") -> Path:
        path = self._path(digest, suffix)
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or sha256_file(path) != digest:
            raise ValueError("stored original hash changed")
        if info.st_mode & 0o222:
            raise ValueError("stored original is no longer read-only")
        return path

    def put(
        self, source: bytes | Path, digest: str, suffix: str = ""
    ) -> tuple[Path, bool]:
        """Publish completed content once. Only format aliases inside this store may link."""
        path = self._path(digest, suffix)
        path.parent.mkdir(parents=True, exist_ok=True)
        lock = path.parent / ".publish.lock"
        self._check_object_path(lock)
        with FileLock(str(lock), timeout=30):
            if path.exists():
                return self.verify(digest, suffix), True
            # Readers dispatch on the suffix. Different formats of identical bytes
            # can share an inode inside the immutable store, never with the caller.
            for candidate in path.parent.glob(digest + "*"):
                if candidate.name != digest + candidate.suffix:
                    continue
                original = self.verify(digest, candidate.suffix)
                if os.name != "nt":
                    try:
                        os.link(original, path)
                        return path, True
                    except FileExistsError:
                        raise
                    except OSError:
                        pass
                source = original
                break
            with tempfile.TemporaryDirectory(dir=path.parent) as directory:
                tmp = Path(directory) / "original"
                if isinstance(source, bytes):
                    tmp.write_bytes(source)
                else:
                    clone_file(source, tmp)
                if not stat.S_ISREG(tmp.lstat().st_mode) or sha256_file(tmp) != digest:
                    raise ValueError("scientific original changed during import")
                tmp.chmod(0o444)
                os.replace(tmp, path)
            return path, False
