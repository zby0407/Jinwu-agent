"""Run one bounded LLM-Wiki maintenance cycle outside the short-lived hook process."""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

_REPO_ROOT = Path(__file__).resolve().parents[2]
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))


def _state_path() -> Path:
    xdg = os.environ.get("XDG_CONFIG_HOME")
    base = Path(xdg).expanduser() / "jw" if xdg else Path.home() / ".config" / "jw"
    return base / "codex_runtime" / "knowledge-growth-last-result.json"


_STATE = _state_path()


def main() -> None:
    try:
        from jw.tools.knowledge_base import _get_store
        from knowledge_base.growth import run_growth_cycle

        result = {"status": "ok", "result": run_growth_cycle(_get_store())}
    except Exception as exc:
        result = {"status": "error", "error": f"{type(exc).__name__}: {exc}"}
    try:
        _STATE.parent.mkdir(parents=True, exist_ok=True)
        _STATE.write_text(
            json.dumps(result, ensure_ascii=False, indent=2, default=str),
            encoding="utf-8",
        )
    except OSError:
        pass
    print(json.dumps(result, ensure_ascii=False, default=str))


if __name__ == "__main__":
    main()
