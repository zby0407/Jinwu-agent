"""Project cognitive workbench metadata, pinned ground truth, and context budget.

Extends ``projects/<project_id>/project.json`` with backward-compatible fields:
- ``instructions``: Project charter markdown (supports ``## pinned`` semantic blocks).
- ``pinned_ground_truth``: Ordered list of core reference items (anchor papers
  with ``R#`` codes, baseline metric tables, data dictionaries, project files,
  or inline excerpts), each carrying explicit ``mode`` (``"pinned"`` vs
  ``"on_demand"``) and optional ``on_demand_meta``.
- ``context_budget_tokens``: Token budget for the always-resident system prefix.

All readers smoothly degrade when older ``project.json`` files only contain
``display_name`` / ``description`` / ``created_at``.
"""

from __future__ import annotations

import hashlib
import json
import math
import re
import uuid
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from jw.workspaces import (
    DEFAULT_PROJECT_ID,
    SCHEMA_VERSION,
    _PROJECT_ID,
    _atomic_write_json,
    _run_file_lock,
    utc_now,
)

DEFAULT_CONTEXT_BUDGET_TOKENS = 8000
MIN_CONTEXT_BUDGET_TOKENS = 500
MAX_CONTEXT_BUDGET_TOKENS = 64000

MAX_INSTRUCTIONS_CHARS = 32000
MAX_PINNED_ITEMS = 64
MAX_ITEM_TITLE_CHARS = 160
MAX_ITEM_SUMMARY_CHARS = 800
MAX_ITEM_CONTENT_CHARS = 16000
MAX_ITEM_SOURCE_CHARS = 512
MAX_ITEM_REF_CODE_CHARS = 24
MAX_AUTO_FILE_EXCERPT_CHARS = 4000

VALID_PINNED_KINDS = (
    "anchor_paper",
    "baseline_table",
    "data_dictionary",
    "project_file",
    "note",
)
VALID_PINNED_MODES = ("pinned", "on_demand")

_KIND_LABELS = {
    "anchor_paper": "锚点论文",
    "baseline_table": "基线指标表",
    "data_dictionary": "数据字典",
    "project_file": "项目文件",
    "note": "基准摘录",
}
_PINNED_HEADING_RE = re.compile(r"(?im)^##\s+pinned\b.*$")
_H2_HEADING_RE = re.compile(r"(?m)^##\s+")
_SAFE_ITEM_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
_TEXT_FILE_SUFFIXES = frozenset(
    {
        ".md",
        ".markdown",
        ".txt",
        ".csv",
        ".tsv",
        ".json",
        ".jsonl",
        ".yaml",
        ".yml",
        ".toml",
        ".ini",
        ".cfg",
        ".py",
        ".r",
        ".sql",
        ".tex",
        ".bib",
    }
)


class ProjectWorkspaceError(ValueError):
    """Validation or lookup failure for project workbench operations."""

    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def estimate_tokens(text: str) -> int:
    """Deterministic, zero-dependency token estimate for Chinese + English text."""
    if not text:
        return 0
    non_ascii = sum(1 for ch in text if ord(ch) > 127)
    ascii_chars = len(text) - non_ascii
    return max(1, math.ceil(non_ascii * 0.7 + ascii_chars / 4.0))


def _truncate_to_token_budget(text: str, max_tokens: int) -> tuple[str, bool]:
    """Deterministically clip ``text`` so ``estimate_tokens(out) <= max_tokens``."""
    if max_tokens <= 0:
        return "", bool(text)
    if estimate_tokens(text) <= max_tokens:
        return text, False
    # Binary search on character length for exact deterministic clipping.
    lo, hi = 0, len(text)
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if estimate_tokens(text[:mid]) <= max_tokens:
            lo = mid
        else:
            hi = mid - 1
    clipped = text[:lo].rstrip()
    return clipped, True


def split_pinned_instruction_blocks(instructions: str) -> tuple[str, str, bool]:
    """Split ``instructions`` into ``## pinned`` semantic blocks and the rest.

    Returns ``(pinned_blocks, general_blocks, has_pinned_heading)``.
    Preserves relative order within each group.
    """
    text = (instructions or "").strip()
    if not text:
        return "", "", False
    lines = text.splitlines()
    pinned_lines: list[str] = []
    general_lines: list[str] = []
    in_pinned = False
    found_pinned = False
    for line in lines:
        if _PINNED_HEADING_RE.match(line):
            in_pinned = True
            found_pinned = True
            pinned_lines.append(line)
            continue
        if _H2_HEADING_RE.match(line):
            in_pinned = False
        if in_pinned:
            pinned_lines.append(line)
        else:
            general_lines.append(line)
    return (
        "\n".join(pinned_lines).strip(),
        "\n".join(general_lines).strip(),
        found_pinned,
    )


def validate_project_id(project_id: str) -> str:
    if not isinstance(project_id, str) or not _PROJECT_ID.fullmatch(project_id):
        raise ProjectWorkspaceError(400, "invalid_project_id", "项目目录 ID 无效。")
    return project_id


def resolve_project_root(
    base_workspace: str | Path,
    project_id: str,
    *,
    must_exist: bool = True,
) -> Path:
    """Resolve ``<base>/projects/<project_id>`` with strict symlink/traversal checks."""
    valid_id = validate_project_id(project_id)
    base = Path(base_workspace).expanduser().resolve()
    projects_dir = base / "projects"
    if projects_dir.is_symlink():
        raise ProjectWorkspaceError(400, "invalid_projects_dir", "项目根目录无效。")
    if must_exist and not projects_dir.is_dir():
        raise ProjectWorkspaceError(404, "project_not_found", "项目不存在。")
    project_root = projects_dir / valid_id
    if project_root.is_symlink():
        raise ProjectWorkspaceError(400, "invalid_project_dir", "项目目录无效。")
    if must_exist and not project_root.is_dir():
        raise ProjectWorkspaceError(404, "project_not_found", "项目不存在。")
    resolved = project_root.resolve()
    try:
        resolved.relative_to(base)
    except ValueError as exc:
        raise ProjectWorkspaceError(
            400, "project_outside_workspace", "项目目录位于工作区之外。"
        ) from exc
    return resolved


def resolve_project_from_workspace(workspace: Path | None) -> tuple[Path, str] | None:
    """Extract ``(base_workspace, project_id)`` from a run or project directory."""
    if workspace is None:
        return None
    try:
        resolved = workspace.expanduser().resolve()
    except OSError:
        return None
    # <base>/projects/<project_id>/runs/<run_id>
    if (
        resolved.parent.name == "runs"
        and len(resolved.parents) >= 3
        and resolved.parents[2].name == "projects"
    ):
        project_id = resolved.parents[1].name
        base = resolved.parents[3]
        if _PROJECT_ID.fullmatch(project_id):
            return base, project_id
    # <base>/projects/<project_id>
    if resolved.parent.name == "projects" and len(resolved.parents) >= 2:
        project_id = resolved.name
        base = resolved.parents[1]
        if _PROJECT_ID.fullmatch(project_id):
            return base, project_id
    return None


def _clean_str(value: Any, *, max_len: int) -> str:
    if not isinstance(value, str):
        return ""
    return value.strip()[:max_len]


def _normalize_on_demand_meta(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, Mapping):
        return {}
    out: dict[str, Any] = {}
    for key in ("pool", "doi", "url", "entry_id", "source_type", "authors", "sha256"):
        val = raw.get(key)
        if isinstance(val, str) and val.strip():
            out[key] = val.strip()[:400]
    if isinstance(raw.get("year"), int) and 1800 <= raw["year"] <= 2200:
        out["year"] = raw["year"]
    if isinstance(raw.get("bytes"), int) and raw["bytes"] >= 0:
        out["bytes"] = raw["bytes"]
    return out


def normalize_pinned_item(
    raw: Any,
    *,
    strict: bool = False,
    fallback_index: int = 0,
) -> dict[str, Any] | None:
    """Normalize one ``pinned_ground_truth`` entry (fail-soft unless ``strict=True``)."""
    if not isinstance(raw, Mapping):
        if strict:
            raise ProjectWorkspaceError(
                400, "invalid_pinned_item", "置顶基准条目必须为 JSON 对象。"
            )
        return None

    title = _clean_str(raw.get("title"), max_len=MAX_ITEM_TITLE_CHARS)
    if not title:
        if strict:
            raise ProjectWorkspaceError(
                400, "invalid_pinned_item", "置顶基准条目标题不能为空。"
            )
        return None

    kind = str(raw.get("kind") or "note").strip().lower()
    if kind not in VALID_PINNED_KINDS:
        if strict:
            raise ProjectWorkspaceError(
                400,
                "invalid_pinned_kind",
                f"不支持的置顶资料类型：{kind}。",
            )
        kind = "note"

    mode = str(raw.get("mode") or "pinned").strip().lower()
    if mode not in VALID_PINNED_MODES:
        if strict:
            raise ProjectWorkspaceError(
                400,
                "invalid_pinned_mode",
                f"mode 必须为 {' / '.join(VALID_PINNED_MODES)}。",
            )
        mode = "pinned"

    raw_id = str(raw.get("id") or "").strip()
    if raw_id and _SAFE_ITEM_ID_RE.fullmatch(raw_id):
        item_id = raw_id
    else:
        item_id = (
            f"pgt_{uuid.uuid4().hex[:10]}" if strict else f"pgt_{fallback_index + 1}"
        )

    ref_code = _clean_str(raw.get("ref_code"), max_len=MAX_ITEM_REF_CODE_CHARS)
    summary = _clean_str(raw.get("summary"), max_len=MAX_ITEM_SUMMARY_CHARS)
    content = (
        raw.get("content", "")[:MAX_ITEM_CONTENT_CHARS].strip()
        if isinstance(raw.get("content"), str)
        else ""
    )
    source_path = _clean_str(raw.get("source_path"), max_len=MAX_ITEM_SOURCE_CHARS)
    source_id = _clean_str(raw.get("source_id"), max_len=MAX_ITEM_SOURCE_CHARS)
    pinned_at = _clean_str(raw.get("pinned_at"), max_len=64) or utc_now()
    on_demand_meta = _normalize_on_demand_meta(raw.get("on_demand_meta"))

    if "pool" not in on_demand_meta:
        if kind == "anchor_paper":
            on_demand_meta["pool"] = "literature"
        elif kind == "project_file":
            on_demand_meta["pool"] = "project_file"
        else:
            on_demand_meta["pool"] = "inline"

    return {
        "id": item_id,
        "kind": kind,
        "mode": mode,
        "ref_code": ref_code,
        "title": title,
        "summary": summary,
        "content": content,
        "source_path": source_path,
        "source_id": source_id,
        "on_demand_meta": on_demand_meta,
        "pinned_at": pinned_at,
    }


def _normalize_budget_tokens(raw: Any, *, strict: bool = False) -> int:
    if raw is None or raw == "":
        return DEFAULT_CONTEXT_BUDGET_TOKENS
    if isinstance(raw, bool) or not isinstance(raw, (int, float)):
        if strict:
            raise ProjectWorkspaceError(
                400, "invalid_budget", "context_budget_tokens 必须为整数。"
            )
        return DEFAULT_CONTEXT_BUDGET_TOKENS
    value = int(raw)
    if strict and (
        value < MIN_CONTEXT_BUDGET_TOKENS or value > MAX_CONTEXT_BUDGET_TOKENS
    ):
        raise ProjectWorkspaceError(
            400,
            "invalid_budget",
            f"上下文预算必须在 {MIN_CONTEXT_BUDGET_TOKENS}–{MAX_CONTEXT_BUDGET_TOKENS} tokens 之间。",
        )
    return max(MIN_CONTEXT_BUDGET_TOKENS, min(MAX_CONTEXT_BUDGET_TOKENS, value))


def normalize_project_metadata(
    raw: Mapping[str, Any] | None,
    project_id: str,
) -> dict[str, Any]:
    """Normalize raw ``project.json`` content while preserving backward compatibility."""
    source = dict(raw) if isinstance(raw, Mapping) else {}
    display_name = (
        str(source.get("display_name")).strip()
        if isinstance(source.get("display_name"), str)
        and source.get("display_name").strip()
        else project_id
    )
    description = (
        str(source.get("description")).strip()
        if isinstance(source.get("description"), str)
        else ""
    )
    created_at = (
        str(source.get("created_at")).strip()
        if isinstance(source.get("created_at"), str)
        else ""
    )
    updated_at = (
        str(source.get("updated_at")).strip()
        if isinstance(source.get("updated_at"), str)
        and source.get("updated_at").strip()
        else created_at
    )
    instructions = (
        source.get("instructions")[:MAX_INSTRUCTIONS_CHARS]
        if isinstance(source.get("instructions"), str)
        else ""
    )
    raw_items = source.get("pinned_ground_truth")
    items: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    if isinstance(raw_items, list):
        for idx, entry in enumerate(raw_items[:MAX_PINNED_ITEMS]):
            normalized = normalize_pinned_item(entry, strict=False, fallback_index=idx)
            if normalized is None:
                continue
            item_id = normalized["id"]
            if item_id in seen_ids:
                item_id = f"{item_id}_{idx + 1}"
                normalized["id"] = item_id
            seen_ids.add(item_id)
            items.append(normalized)

    budget_tokens = _normalize_budget_tokens(
        source.get("context_budget_tokens"), strict=False
    )

    return {
        "schema_version": int(source.get("schema_version") or SCHEMA_VERSION),
        "project_id": project_id,
        "display_name": display_name,
        "description": description,
        "created_at": created_at,
        "updated_at": updated_at,
        "instructions": instructions,
        "pinned_ground_truth": items,
        "context_budget_tokens": budget_tokens,
        "continuity_policy": source.get("continuity_policy")
        if isinstance(source.get("continuity_policy"), Mapping)
        else {
            "shared_root": "shared",
            "task_runs_are_isolated": False,
            "prior_runs_are_not_implicitly_loaded": True,
        },
    }


def read_project_metadata(
    base_workspace: str | Path,
    project_id: str,
    *,
    must_exist: bool = True,
) -> dict[str, Any]:
    """Read and normalize ``projects/<project_id>/project.json``."""
    project_root = resolve_project_root(
        base_workspace, project_id, must_exist=must_exist
    )
    metadata_path = project_root / "project.json"
    raw: dict[str, Any] = {}
    if metadata_path.is_file() and not metadata_path.is_symlink():
        try:
            loaded = json.loads(metadata_path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                raw = loaded
        except (OSError, ValueError):
            raw = {}
    return normalize_project_metadata(raw, project_id)


def write_project_metadata(
    base_workspace: str | Path,
    project_id: str,
    patch: Mapping[str, Any],
) -> dict[str, Any]:
    """Atomically validate and merge updates into ``projects/<project_id>/project.json``."""
    project_root = resolve_project_root(base_workspace, project_id, must_exist=True)
    metadata_path = project_root / "project.json"
    if metadata_path.is_symlink():
        raise ProjectWorkspaceError(400, "invalid_metadata", "项目配置文件无效。")

    with _run_file_lock(metadata_path):
        existing: dict[str, Any] = {}
        if metadata_path.is_file():
            try:
                loaded = json.loads(metadata_path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    existing = loaded
            except (OSError, ValueError):
                existing = {}

        if not existing:
            existing = {
                "schema_version": SCHEMA_VERSION,
                "project_id": project_id,
                "created_at": utc_now(),
                "continuity_policy": {
                    "shared_root": "shared",
                    "task_runs_are_isolated": False,
                    "prior_runs_are_not_implicitly_loaded": True,
                },
            }

        existing["project_id"] = project_id
        existing.setdefault("schema_version", SCHEMA_VERSION)
        existing.setdefault("created_at", utc_now())

        if "display_name" in patch or "name" in patch:
            raw_name = patch.get("display_name", patch.get("name"))
            if not isinstance(raw_name, str) or not raw_name.strip():
                raise ProjectWorkspaceError(400, "invalid_name", "需要有效的项目名称。")
            cleaned_name = raw_name.strip()
            if len(cleaned_name) > 60:
                raise ProjectWorkspaceError(
                    400, "invalid_name", "项目名称不能超过 60 个字符。"
                )
            existing["display_name"] = cleaned_name

        if "description" in patch:
            raw_desc = patch.get("description")
            if raw_desc is None:
                existing["description"] = ""
            elif not isinstance(raw_desc, str):
                raise ProjectWorkspaceError(
                    400, "invalid_description", "项目简介格式无效。"
                )
            else:
                cleaned_desc = raw_desc.strip()
                if len(cleaned_desc) > 240:
                    raise ProjectWorkspaceError(
                        400, "invalid_description", "项目简介不能超过 240 个字符。"
                    )
                existing["description"] = cleaned_desc

        if "instructions" in patch:
            raw_inst = patch.get("instructions")
            if raw_inst is None:
                existing["instructions"] = ""
            elif not isinstance(raw_inst, str):
                raise ProjectWorkspaceError(
                    400, "invalid_instructions", "课题章程必须为字符串。"
                )
            else:
                if len(raw_inst) > MAX_INSTRUCTIONS_CHARS:
                    raise ProjectWorkspaceError(
                        400,
                        "instructions_too_long",
                        f"课题章程不能超过 {MAX_INSTRUCTIONS_CHARS} 个字符。",
                    )
                existing["instructions"] = raw_inst

        if "pinned_ground_truth" in patch:
            raw_items = patch.get("pinned_ground_truth")
            if not isinstance(raw_items, list):
                raise ProjectWorkspaceError(
                    400,
                    "invalid_pinned_ground_truth",
                    "pinned_ground_truth 必须为数组。",
                )
            if len(raw_items) > MAX_PINNED_ITEMS:
                raise ProjectWorkspaceError(
                    400,
                    "too_many_pinned_items",
                    f"置顶基准条目不能超过 {MAX_PINNED_ITEMS} 项。",
                )
            normalized_items: list[dict[str, Any]] = []
            seen_ids: set[str] = set()
            for idx, entry in enumerate(raw_items):
                item = normalize_pinned_item(entry, strict=True, fallback_index=idx)
                assert item is not None
                if item["id"] in seen_ids:
                    item["id"] = f"{item['id']}_{idx + 1}"
                seen_ids.add(item["id"])
                normalized_items.append(item)
            existing["pinned_ground_truth"] = normalized_items

        if "context_budget_tokens" in patch:
            existing["context_budget_tokens"] = _normalize_budget_tokens(
                patch.get("context_budget_tokens"), strict=True
            )

        existing["updated_at"] = utc_now()
        _atomic_write_json(metadata_path, existing)
        return normalize_project_metadata(existing, project_id)


def _has_symlink_component(root: Path, rel_parts: Sequence[str]) -> bool:
    """Return True if ``root`` or any descendant component is a symlink (checked before resolve)."""
    if root.is_symlink():
        return True
    cur = root
    for part in rel_parts:
        cur = cur / part
        if cur.is_symlink():
            return True
    return False


def _read_safe_project_file_excerpt(
    project_root: Path, source_path: str
) -> tuple[str, int]:
    """Read a bounded text excerpt for a pinned ``/project/...`` file."""
    cleaned = source_path.strip()
    if not cleaned:
        return "", 0
    if cleaned.startswith("/project/"):
        rel = cleaned.removeprefix("/project/").lstrip("/")
        root = project_root / "shared"
    elif cleaned.startswith("shared/"):
        rel = cleaned.removeprefix("shared/").lstrip("/")
        root = project_root / "shared"
    else:
        return "", 0
    rel_parts = [part for part in Path(rel).parts if part not in ("", ".")]
    if not rel_parts or any(part == ".." for part in rel_parts):
        return "", 0
    if _has_symlink_component(root, rel_parts):
        return "", 0
    try:
        resolved_root = root.resolve()
        candidate = (resolved_root / Path(*rel_parts)).resolve()
        candidate.relative_to(resolved_root)
    except (OSError, ValueError):
        return "", 0
    if not candidate.is_file() or candidate.suffix.lower() not in _TEXT_FILE_SUFFIXES:
        return "", 0
    try:
        raw_bytes = candidate.read_bytes()
        text = raw_bytes[: MAX_AUTO_FILE_EXCERPT_CHARS * 4].decode(
            "utf-8", errors="replace"
        )
        return text[:MAX_AUTO_FILE_EXCERPT_CHARS].strip(), len(raw_bytes)
    except OSError:
        return "", 0


def _render_pinned_item_block(
    item: Mapping[str, Any],
    *,
    project_root: Path | None = None,
) -> tuple[str, str]:
    """Render one pinned ground-truth entry in a deterministic, cache-friendly format.

    Returns ``(rendered_markdown, effective_body_text)``.
    """
    kind = str(item.get("kind") or "note")
    kind_label = _KIND_LABELS.get(kind, kind)
    ref_code = str(item.get("ref_code") or "").strip()
    title = str(item.get("title") or "").strip()
    header = (
        f"### [{ref_code}] {title} ({kind_label})"
        if ref_code
        else f"### {title} ({kind_label})"
    )

    lines = [header]
    source_path = str(item.get("source_path") or "").strip()
    source_id = str(item.get("source_id") or "").strip()
    meta = (
        item.get("on_demand_meta")
        if isinstance(item.get("on_demand_meta"), Mapping)
        else {}
    )
    meta_bits: list[str] = []
    if source_path:
        meta_bits.append(f"path={source_path}")
    if source_id:
        meta_bits.append(f"id={source_id}")
    if meta.get("doi"):
        meta_bits.append(f"doi={meta['doi']}")
    if meta.get("year"):
        meta_bits.append(f"year={meta['year']}")
    if meta_bits:
        lines.append("Source: " + " | ".join(meta_bits))

    summary = str(item.get("summary") or "").strip()
    if summary:
        lines.append(summary)

    content = str(item.get("content") or "").strip()
    if (
        not content
        and kind == "project_file"
        and source_path
        and project_root is not None
    ):
        excerpt, total_bytes = _read_safe_project_file_excerpt(
            project_root, source_path
        )
        if excerpt:
            content = excerpt
            if total_bytes > len(excerpt.encode("utf-8")):
                content += "\n...(文件已截断摘录，完整内容请直接读取源文件)"

    if content:
        lines.append(content)

    rendered = "\n".join(lines).strip()
    return rendered, content


def count_on_demand_pool(
    base_workspace: str | Path,
    project_id: str,
    *,
    on_demand_refs: int = 0,
) -> dict[str, Any]:
    """Count on-demand retrieval sources (Wiki / literature library / project files)."""
    wiki_entries = 0
    literature_papers = 0
    try:
        from jw.tools.knowledge_base import _get_store

        store = _get_store()
        if store is not None and hasattr(store, "_conn"):
            row_e = store._conn.execute("SELECT COUNT(*) FROM entries").fetchone()
            if row_e is not None:
                wiki_entries = int(row_e[0] or 0)
            row_l = store._conn.execute(
                "SELECT COUNT(*) FROM lit_sources WHERE COALESCE(is_retracted, 0) = 0"
            ).fetchone()
            if row_l is not None:
                literature_papers = int(row_l[0] or 0)
    except Exception:
        pass

    project_files = len(list_project_shared_files(base_workspace, project_id))
    return {
        "mode": "on_demand_retrieval",
        "wiki_entries": wiki_entries,
        "literature_papers": literature_papers,
        "project_files": project_files,
        "on_demand_refs": int(on_demand_refs),
    }


_INTERNAL_SHARED_NAMES = frozenset(
    {
        "data_manifest.json",
        "project_data_catalog.json",
        "derived_lineage.jsonl",
        "experiment_ledger.jsonl",
    }
)


def list_project_shared_files(
    base_workspace: str | Path,
    project_id: str,
    *,
    limit: int = 200,
) -> list[dict[str, Any]]:
    """List user-relevant files under ``projects/<project_id>/shared/``."""
    try:
        project_root = resolve_project_root(base_workspace, project_id, must_exist=True)
    except ProjectWorkspaceError:
        return []
    shared = project_root / "shared"
    if not shared.is_dir() or shared.is_symlink():
        return []
    files: list[dict[str, Any]] = []
    for path in sorted(shared.rglob("*"), key=lambda p: p.as_posix()):
        if path.is_symlink() or not path.is_file():
            continue
        rel = path.relative_to(shared)
        if any(part.startswith(".") for part in rel.parts):
            continue
        if rel.name in _INTERNAL_SHARED_NAMES or rel.name.endswith(
            (".lock", ".provenance.json")
        ):
            continue
        try:
            st = path.stat()
        except OSError:
            continue
        rel_posix = rel.as_posix()
        files.append(
            {
                "path": f"/project/{rel_posix}",
                "relative_path": rel_posix,
                "name": path.name,
                "bytes": int(st.st_size),
                "updated_at": st.st_mtime,
            }
        )
        if len(files) >= limit:
            break
    return files


@dataclass(frozen=True, slots=True)
class ProjectPrefixResult:
    """Stable project system prefix and its budget accounting."""

    project_id: str
    display_name: str
    text: str
    truncated: bool
    raw_tokens: int
    injected_tokens: int
    budget_tokens: int
    omitted_items: tuple[str, ...]
    digest: str


def build_project_system_prefix(
    base_workspace: str | Path,
    project_id: str,
    *,
    metadata: Mapping[str, Any] | None = None,
) -> ProjectPrefixResult:
    """Build a deterministic, cache-friendly ``<project_context>`` system prefix.

    Ordering is fixed so KV/prompt caching stays stable across turns, task
    dispatches, and ``/swarm`` branches:
    1. ``## pinned`` semantic blocks inside ``instructions`` (highest priority)
    2. Remaining ``instructions`` content
    3. ``pinned_ground_truth`` items with ``mode == "pinned"`` in user-defined order

    Items with ``mode == "on_demand"`` are never injected into the permanent prefix.
    When total tokens exceed ``context_budget_tokens``, lower-priority tail content
    is deterministically truncated with an explicit budget warning.
    """
    try:
        project_root = resolve_project_root(base_workspace, project_id, must_exist=True)
    except ProjectWorkspaceError:
        return ProjectPrefixResult(
            project_id=project_id,
            display_name=project_id,
            text="",
            truncated=False,
            raw_tokens=0,
            injected_tokens=0,
            budget_tokens=DEFAULT_CONTEXT_BUDGET_TOKENS,
            omitted_items=(),
            digest="",
        )

    meta = (
        normalize_project_metadata(metadata, project_id)
        if metadata is not None
        else read_project_metadata(base_workspace, project_id, must_exist=True)
    )
    display_name = meta["display_name"]
    budget_tokens = int(meta["context_budget_tokens"])
    instructions = meta["instructions"].strip()
    pinned_items = [
        item
        for item in meta["pinned_ground_truth"]
        if item.get("mode", "pinned") == "pinned"
    ]
    on_demand_items = [
        item for item in meta["pinned_ground_truth"] if item.get("mode") == "on_demand"
    ]

    if not instructions and not pinned_items:
        return ProjectPrefixResult(
            project_id=project_id,
            display_name=display_name,
            text="",
            truncated=False,
            raw_tokens=0,
            injected_tokens=0,
            budget_tokens=budget_tokens,
            omitted_items=(),
            digest="",
        )

    pinned_inst, general_inst, has_pinned_heading = split_pinned_instruction_blocks(
        instructions
    )
    rendered_items: list[tuple[dict[str, Any], str]] = [
        (item, _render_pinned_item_block(item, project_root=project_root)[0])
        for item in pinned_items
    ]

    # Measure raw size before budget clipping.
    raw_sections: list[str] = []
    if instructions:
        raw_sections.append(instructions)
    for _, block in rendered_items:
        raw_sections.append(block)
    raw_tokens = sum(estimate_tokens(part) for part in raw_sections)

    # Reserve small overhead for wrapper tags & notices.
    remaining = budget_tokens
    truncated = False
    omitted_items: list[str] = []

    kept_pinned_inst = ""
    kept_general_inst = ""

    if has_pinned_heading:
        if pinned_inst:
            kept_pinned_inst, did_clip = _truncate_to_token_budget(
                pinned_inst, remaining
            )
            remaining = max(0, remaining - estimate_tokens(kept_pinned_inst))
            if did_clip:
                truncated = True
        if general_inst:
            if remaining > 0:
                kept_general_inst, did_clip = _truncate_to_token_budget(
                    general_inst, remaining
                )
                remaining = max(0, remaining - estimate_tokens(kept_general_inst))
                if did_clip:
                    truncated = True
            else:
                truncated = True
    elif instructions:
        kept_general_inst, did_clip = _truncate_to_token_budget(instructions, remaining)
        remaining = max(0, remaining - estimate_tokens(kept_general_inst))
        if did_clip:
            truncated = True

    kept_item_blocks: list[str] = []
    for item, block in rendered_items:
        cost = estimate_tokens(block)
        if cost <= remaining:
            kept_item_blocks.append(block)
            remaining -= cost
        elif remaining >= 48:
            clipped, _ = _truncate_to_token_budget(block, remaining)
            if clipped:
                kept_item_blocks.append(clipped + "\n…[已按上下文预算截断]")
                remaining = 0
                truncated = True
            else:
                omitted_items.append(str(item.get("title") or item.get("id")))
                truncated = True
        else:
            omitted_items.append(str(item.get("title") or item.get("id")))
            truncated = True

    lines: list[str] = [
        f'<project_context project_id="{project_id}" name="{display_name}">',
        "以下是本课题的常驻认知基座（课题章程与置顶基准库），在课题所有对话、派发任务和 /swarm 分支中保持稳定前缀注入；请严格遵守其中的数据口径、统计红线、防泄漏约束和格式规范。",
    ]

    if kept_pinned_inst or kept_general_inst:
        lines.extend(["", "## 课题章程 (Project Instructions)"])
        if kept_pinned_inst:
            lines.append(kept_pinned_inst)
        if kept_general_inst:
            if kept_pinned_inst:
                lines.append("")
            lines.append(kept_general_inst)

    if kept_item_blocks:
        lines.extend(["", "## 置顶基准库 (Pinned Ground Truth · 常驻上下文)"])
        for block in kept_item_blocks:
            lines.append("")
            lines.append(block)

    if on_demand_items:
        on_demand_labels = [
            f"[{it['ref_code']}] {it['title']}" if it.get("ref_code") else it["title"]
            for it in on_demand_items[:12]
        ]
        lines.extend(
            [
                "",
                "按需检索索引（未常驻注入，需要时请主动读取或查知识库）："
                + "；".join(on_demand_labels),
            ]
        )

    lines.append(
        "检索边界：知识库 Wiki、文献库与未置顶的项目文件属于按需检索池，不自动注入常驻上下文。"
    )

    if truncated:
        omit_note = (
            f"（省略 {len(omitted_items)} 项置顶资料：{', '.join(omitted_items[:5])}）"
            if omitted_items
            else "（尾部内容已按预算截断）"
        )
        lines.append(
            f"[上下文预算提醒：本项目常驻内容约 {raw_tokens} tokens，已超过预算上限 {budget_tokens} tokens；"
            f"已按优先级（## pinned → 其余章程 → 置顶列表顺序）确定性截断{omit_note}。"
            "请在 Project Home 精简课题章程或将非核心资料转为按需检索。]"
        )

    lines.append("</project_context>")
    rendered_text = "\n".join(lines)
    injected_tokens = estimate_tokens(rendered_text)
    prefix_digest = hashlib.sha256(rendered_text.encode("utf-8")).hexdigest()[:16]
    return ProjectPrefixResult(
        project_id=project_id,
        display_name=display_name,
        text=rendered_text,
        truncated=truncated,
        raw_tokens=raw_tokens,
        injected_tokens=injected_tokens,
        budget_tokens=budget_tokens,
        omitted_items=tuple(omitted_items),
        digest=prefix_digest,
    )


def compute_project_context_budget(
    base_workspace: str | Path,
    project_id: str,
    *,
    metadata: Mapping[str, Any] | None = None,
    include_on_demand_pool: bool = True,
) -> dict[str, Any]:
    """Compute permanent context token/char utilization vs on-demand retrieval pool."""
    project_root = resolve_project_root(base_workspace, project_id, must_exist=True)
    meta = (
        normalize_project_metadata(metadata, project_id)
        if metadata is not None
        else read_project_metadata(base_workspace, project_id, must_exist=True)
    )
    budget_tokens = int(meta["context_budget_tokens"])
    instructions = meta["instructions"].strip()
    pinned_inst, general_inst, has_pinned_heading = split_pinned_instruction_blocks(
        instructions
    )
    instructions_chars = len(instructions)
    instructions_tokens = estimate_tokens(instructions)
    pinned_heading_tokens = estimate_tokens(pinned_inst)

    prefix_result = build_project_system_prefix(
        base_workspace, project_id, metadata=meta
    )
    omitted_set = set(prefix_result.omitted_items)

    item_breakdown: list[dict[str, Any]] = []
    pinned_items_tokens = 0
    pinned_items_chars = 0
    pinned_items_count = 0
    on_demand_items_count = 0

    for item in meta["pinned_ground_truth"]:
        mode = item.get("mode", "pinned")
        if mode == "pinned":
            rendered, _ = _render_pinned_item_block(item, project_root=project_root)
            chars = len(rendered)
            tokens = estimate_tokens(rendered)
            pinned_items_chars += chars
            pinned_items_tokens += tokens
            pinned_items_count += 1
            item_breakdown.append(
                {
                    "id": item["id"],
                    "title": item["title"],
                    "kind": item["kind"],
                    "mode": "pinned",
                    "ref_code": item.get("ref_code", ""),
                    "chars": chars,
                    "tokens": tokens,
                    "omitted": item["title"] in omitted_set,
                }
            )
        else:
            on_demand_items_count += 1
            item_breakdown.append(
                {
                    "id": item["id"],
                    "title": item["title"],
                    "kind": item["kind"],
                    "mode": "on_demand",
                    "ref_code": item.get("ref_code", ""),
                    "chars": 0,
                    "tokens": 0,
                    "omitted": False,
                }
            )

    pinned_tokens = instructions_tokens + pinned_items_tokens
    pinned_chars = instructions_chars + pinned_items_chars
    utilization = round(pinned_tokens / budget_tokens, 4) if budget_tokens > 0 else 0.0
    utilization_pct = round(utilization * 100.0, 1)
    if pinned_tokens > budget_tokens:
        status = "exceeded"
    elif utilization >= 0.75:
        status = "warning"
    else:
        status = "ok"

    on_demand_pool = (
        count_on_demand_pool(
            base_workspace, project_id, on_demand_refs=on_demand_items_count
        )
        if include_on_demand_pool
        else {
            "mode": "on_demand_retrieval",
            "wiki_entries": 0,
            "literature_papers": 0,
            "project_files": 0,
            "on_demand_refs": on_demand_items_count,
        }
    )

    return {
        "budget_tokens": budget_tokens,
        "pinned_tokens": pinned_tokens,
        "pinned_chars": pinned_chars,
        "instructions_tokens": instructions_tokens,
        "instructions_chars": instructions_chars,
        "pinned_heading_tokens": pinned_heading_tokens,
        "has_pinned_heading": has_pinned_heading,
        "pinned_items_tokens": pinned_items_tokens,
        "pinned_items_chars": pinned_items_chars,
        "pinned_items_count": pinned_items_count,
        "on_demand_items_count": on_demand_items_count,
        "utilization": utilization,
        "utilization_pct": utilization_pct,
        "status": status,
        "remaining_tokens": max(0, budget_tokens - pinned_tokens),
        "overflow_tokens": max(0, pinned_tokens - budget_tokens),
        "will_truncate": prefix_result.truncated,
        "omitted_items": list(prefix_result.omitted_items),
        "prefix_digest": prefix_result.digest,
        "item_breakdown": item_breakdown,
        "on_demand_pool": on_demand_pool,
    }


def list_project_deliverables(
    base_workspace: str | Path,
    project_id: str,
    *,
    limit: int = 80,
) -> list[dict[str, Any]]:
    """Collect deliverable files under ``projects/<project_id>/runs/*/deliverables/``."""
    try:
        project_root = resolve_project_root(base_workspace, project_id, must_exist=True)
    except ProjectWorkspaceError:
        return []
    runs_dir = project_root / "runs"
    if not runs_dir.is_dir() or runs_dir.is_symlink():
        return []

    rows: list[dict[str, Any]] = []
    for run_dir in sorted(runs_dir.iterdir(), key=lambda p: p.name):
        if (
            run_dir.is_symlink()
            or not run_dir.is_dir()
            or not run_dir.name.startswith("run_")
        ):
            continue
        deliverables_dir = run_dir / "deliverables"
        if not deliverables_dir.is_dir() or deliverables_dir.is_symlink():
            continue
        thread_id = ""
        task_path = run_dir / "task.json"
        if task_path.is_file() and not task_path.is_symlink():
            try:
                tdata = json.loads(task_path.read_text(encoding="utf-8"))
                if isinstance(tdata, Mapping):
                    thread_id = str(tdata.get("thread_id") or "")
            except (OSError, ValueError):
                pass
        for path in deliverables_dir.rglob("*"):
            if path.is_symlink() or not path.is_file():
                continue
            rel = path.relative_to(run_dir)
            if any(part.startswith(".") for part in rel.parts):
                continue
            try:
                st = path.stat()
            except OSError:
                continue
            rel_posix = rel.as_posix()
            rows.append(
                {
                    "id": f"run:{run_dir.name}:{rel_posix}",
                    "name": path.name,
                    "path": rel_posix,
                    "source": "run_deliverable",
                    "run_id": run_dir.name,
                    "thread_id": thread_id,
                    "size_bytes": int(st.st_size),
                    "updated_at": st.st_mtime,
                    "task_id": None,
                    "task_code": None,
                    "artifact_id": None,
                    "download_url": None,
                }
            )
    rows.sort(key=lambda item: (float(item["updated_at"]), item["path"]), reverse=True)
    return rows[:limit]


def summarize_project(
    base_workspace: str | Path,
    project_id: str,
    *,
    include_on_demand_pool: bool = False,
) -> dict[str, Any]:
    """Return a normalized project record suitable for API responses."""
    project_root = resolve_project_root(base_workspace, project_id, must_exist=True)
    meta = read_project_metadata(base_workspace, project_id, must_exist=True)
    runs = 0
    runs_dir = project_root / "runs"
    if runs_dir.is_dir() and not runs_dir.is_symlink():
        runs = sum(
            1
            for entry in runs_dir.iterdir()
            if entry.is_dir()
            and not entry.is_symlink()
            and entry.name.startswith("run_")
        )
    budget = compute_project_context_budget(
        base_workspace,
        project_id,
        metadata=meta,
        include_on_demand_pool=include_on_demand_pool,
    )
    return {
        "id": project_id,
        "name": meta["display_name"],
        "display_name": meta["display_name"],
        "description": meta["description"],
        "created_at": meta["created_at"],
        "updated_at": meta["updated_at"],
        "runs": runs,
        "is_default": project_id == DEFAULT_PROJECT_ID,
        "instructions": meta["instructions"],
        "pinned_ground_truth": meta["pinned_ground_truth"],
        "context_budget_tokens": meta["context_budget_tokens"],
        "has_instructions": bool(meta["instructions"].strip()),
        "pinned_count": budget["pinned_items_count"],
        "pinned_tokens": budget["pinned_tokens"],
        "utilization_pct": budget["utilization_pct"],
        "budget_status": budget["status"],
    }


def list_all_projects(base_workspace: str | Path) -> list[dict[str, Any]]:
    """List all valid project directories under ``<base>/projects/``."""
    base = Path(base_workspace).expanduser().resolve()
    projects_dir = base / "projects"
    if not projects_dir.is_dir() or projects_dir.is_symlink():
        return []
    rows: list[dict[str, Any]] = []
    for entry in projects_dir.iterdir():
        if entry.is_symlink() or not entry.is_dir():
            continue
        if _PROJECT_ID.fullmatch(entry.name) is None:
            continue
        try:
            rows.append(
                summarize_project(base, entry.name, include_on_demand_pool=False)
            )
        except ProjectWorkspaceError:
            continue
    rows.sort(
        key=lambda item: (
            not item["is_default"],
            item["name"].casefold(),
            item["id"],
        )
    )
    return rows


def next_anchor_ref_code(items: Sequence[Mapping[str, Any]]) -> str:
    """Suggest the next ``R#`` reference code for a new anchor paper."""
    used: set[int] = set()
    for item in items:
        code = str(item.get("ref_code") or "").strip().upper()
        if code.startswith("R") and code[1:].isdigit():
            used.add(int(code[1:]))
    n = 1
    while n in used:
        n += 1
    return f"R{n}"
