"""Resolve deterministic domain packages in source checkouts and installs.

The domain implementations are independent Python packages under ``src/`` in a
repository checkout. Wheels install those packages top-level, so no path hook is
needed there. Centralizing the checkout-only path fallback keeps tool wrappers
from each owning a slightly different import bootstrap.
"""

from __future__ import annotations

import sys
from pathlib import Path

from jw.runtime_layout import src_root

DOMAIN_PACKAGES = (
    "automatic_experiment",
    "knowledge_base",
    "research_layout",
    "research_planner",
    "research_quality",
    "research_review",
    "scientific_hypothesis",
)


def ensure_domain_source_path() -> Path | None:
    """Make a checkout's ``src/`` importable; no-op for installed packages."""

    root = src_root()
    if not root.is_dir():
        return None
    value = str(root)
    if value not in sys.path:
        sys.path.insert(0, value)
    return root
