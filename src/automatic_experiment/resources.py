"""Resolve executable resources in source checkouts and installed packages."""

from __future__ import annotations

from pathlib import Path

_PACKAGE_ROOT = Path(__file__).resolve().parent


def automatic_experiment_resource(name: str, project_root: Path) -> Path:
    """Return an executable resource path without assuming a source checkout."""

    checkout_path = project_root / "src" / "automatic_experiment" / name
    if checkout_path.is_file():
        return checkout_path
    return _PACKAGE_ROOT / name
