"""Idempotent sync of the versioned built-in LLM Wiki seed.

The built-in Wiki under ``jw/subagents/.../references/llm_wiki`` is the
reviewed canonical seed. Runtime agents search the SQLite knowledge service,
not those Markdown files, so a missing or stale seed silently degrades
retrieval coverage. This module inserts missing seed entries and safely
updates unmodified ``builtin_seed`` canonical rows when the repository seed
changes, while never resurrecting deprecated/superseded rows or overwriting
user- or agent-edited entries.
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import os
from pathlib import Path
from typing import Any

from .contracts import ENTRY_TYPES, validate_entry
from .export import (
    catalog_receipts,
    export_path,
    parse_frontmatter,
    parse_markdown,
    refresh_wiki_catalog,
    render_markdown,
    write_entry_page,
)
from .store import KnowledgeStore, utc_now

_SEED_OWNERS = frozenset({"builtin_seed", "builtin_seed_sync", "import_initial"})
_SYNC_FIELDS = (
    "type",
    "title",
    "content",
    "source_type",
    "source_ref",
    "confidence",
    "valid_range",
    "related_ids",
)


def _seed_fingerprint(entry: dict[str, Any]) -> str:
    payload = {field: entry.get(field) for field in _SYNC_FIELDS}
    raw = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:24]


def _is_seed_managed(store: KnowledgeStore, existing: dict[str, Any]) -> bool:
    if existing.get("status") not in {"canonical", "candidate"}:
        return False
    provenance = existing.get("provenance") or {}
    if not isinstance(provenance, dict) or provenance.get("grounding_blocked"):
        return False
    imported_by = str(provenance.get("imported_by") or "")
    created_by = str(existing.get("created_by") or "")
    if imported_by not in _SEED_OWNERS and created_by not in _SEED_OWNERS:
        return False
    versions = store.list_versions(str(existing["id"]))
    return bool(versions) and all(v["changed_by"] in _SEED_OWNERS for v in versions)


def _reconcile_page(
    store: KnowledgeStore, entry: dict[str, Any], *, logged: bool
) -> bool:
    """Only replace a stale export if it is exactly the previous seed snapshot."""
    path = export_path(entry, store.export_dir)
    if path.is_symlink() or path.parent.is_symlink():
        raise FileExistsError("symlink at seed export")
    if not path.exists():
        write_entry_page(entry, store.export_dir, overwrite=False)
        return True
    current = path.read_text(encoding="utf-8")
    if current == render_markdown(entry):
        return True
    if logged:
        return False
    previous = store.get_version(entry["id"], entry["version"] - 1)
    if not previous or current != render_markdown(previous):
        raise FileExistsError("edited page at unfinished seed export")
    write_entry_page(entry, store.export_dir)
    return True


_WIKI_RELATIVE = (
    Path("jw")
    / "subagents"
    / "solar"
    / "skills"
    / "solar-cycle"
    / "references"
    / "llm_wiki"
)

_REQUIRED_CONTENT = {
    "concept": "definition",
    "mechanism": "claim",
    "data_source": "collection_method",
    "experiment_paradigm": "design",
    "hypothesis_template": "structure",
    "finding": "statement",
    "counterexample": "statement",
    "lesson": "statement",
}

_PREFIX_TYPES = (
    ("concept_", "concept"),
    ("mechanism_", "mechanism"),
    ("data_source_", "data_source"),
    ("experiment_paradigm_", "experiment_paradigm"),
    ("hypothesis_template_", "hypothesis_template"),
    ("verifier_probe_", "verifier_probe"),
    ("benchmark_suite_", "benchmark_suite"),
)

# Executable page types whose content is structured ``## field`` sections
# (script + self_test / suite) rather than one prose field; seeded through
# the same section parser import uses, so contract validation — including
# the code-recomputed suite fingerprint — applies identically.
_SECTIONED_TYPES = {"verifier_probe", "benchmark_suite"}


def _candidate_roots() -> list[Path]:
    roots: list[Path] = []
    override = os.getenv("JW_BUILTIN_WIKI_DIR", "").strip()
    if override:
        roots.append(Path(override).expanduser())
    roots.append(Path(__file__).resolve().parents[2] / _WIKI_RELATIVE)
    roots.append(Path.cwd() / _WIKI_RELATIVE)
    try:
        spec = importlib.util.find_spec("jw")
    except (ImportError, ValueError):
        spec = None
    if spec is not None and spec.submodule_search_locations:
        for location in spec.submodule_search_locations:
            roots.append(Path(location) / _WIKI_RELATIVE.relative_to("jw"))
    return roots


def builtin_wiki_dir() -> Path | None:
    """Return the first readable built-in Wiki directory, if available."""

    seen: set[Path] = set()
    for root in _candidate_roots():
        resolved = root.resolve()
        if resolved in seen:
            continue
        seen.add(resolved)
        if resolved.is_dir():
            return resolved
    return None


def auto_seed_enabled() -> bool:
    return os.getenv("JW_KB_AUTO_SEED", "1").strip().lower() not in {
        "0",
        "false",
        "no",
        "off",
    }


def _seed_entries(wiki_dir: Path) -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    now = utc_now()
    for path in sorted(wiki_dir.glob("*.md")):
        matched = next(
            (
                (prefix, entry_type)
                for prefix, entry_type in _PREFIX_TYPES
                if path.name.startswith(prefix)
            ),
            None,
        )
        if matched is None:
            continue
        _, entry_type = matched
        text = path.read_text(encoding="utf-8")
        meta, body = parse_frontmatter(text)
        entry_id = str(meta.get("id") or "").strip()
        if not entry_id:
            # An ungoverned seed without a stable id is a repository error;
            # skip it rather than inventing an id.
            continue
        if entry_type in _SECTIONED_TYPES:
            content = parse_markdown(text).get("content", {})
        else:
            required_field = _REQUIRED_CONTENT[entry_type]
            content = {required_field: body.strip()}
        entry = {
            "id": entry_id,
            "type": entry_type,
            "title": str(meta.get("title") or path.stem),
            "content": content,
            "source_type": str(meta.get("source_type") or "textbook"),
            "source_ref": str(meta.get("source_ref") or f"llm_wiki/{path.name}"),
            "confidence": str(meta.get("confidence") or "medium"),
            "status": str(meta.get("status") or "canonical"),
            "valid_range": str(meta.get("valid_range") or ""),
            "related_ids": meta.get("related_ids")
            if isinstance(meta.get("related_ids"), list)
            else [],
            "provenance": {
                "imported_by": "builtin_seed",
                "imported_at": now,
                "seed_path": f"llm_wiki/{path.name}",
            },
            "version": 1,
            "created_at": now,
            "updated_at": now,
            "created_by": "builtin_seed",
        }
        if entry["type"] not in ENTRY_TYPES:
            continue
        validated = validate_entry(entry)
        validated["provenance"]["seed_sha256"] = _seed_fingerprint(validated)
        entries.append(validated)
    return entries


def ensure_builtin_wiki(
    store: KnowledgeStore, wiki_dir: str | Path | None = None
) -> dict[str, Any]:
    """Insert missing seeds and safely sync unmodified canonical seed rows.

    Never resurrects deprecated/superseded rows and never overwrites rows
    edited outside ``builtin_seed`` / ``builtin_seed_sync``.
    """

    root = Path(wiki_dir) if wiki_dir is not None else builtin_wiki_dir()
    if root is None or not root.is_dir():
        return {
            "status": "unavailable",
            "wiki_dir": None,
            "inserted": 0,
            "updated": 0,
            "skipped": 0,
            "errors": [],
        }
    stats: dict[str, Any] = {
        "status": "ok",
        "wiki_dir": str(root),
        "inserted": 0,
        "updated": 0,
        "skipped": 0,
        "errors": [],
    }
    now = utc_now()
    exported = []
    pending = {}
    identities = {}
    try:
        indexed, logged = catalog_receipts(store.export_dir)
    except (OSError, UnicodeError) as exc:
        stats["errors"].append({"id": "catalog", "error": str(exc)})
        indexed, logged = set(), set()
    for entry in _seed_entries(root):
        existing = store.get_entry(entry["id"])
        if existing is not None:
            stats["skipped"] += 1
            desired_fp = entry["provenance"]["seed_sha256"]
            current_fp = _seed_fingerprint(existing)
            path = export_path(existing, store.export_dir)
            recorded = f"{existing['id']}:v{existing['version']}" in logged
            complete = recorded and existing["id"] in indexed and path.is_file()
            upgrade = entry["status"] == "canonical" and desired_fp != current_fp
            if (
                (complete and not upgrade)
                or entry["status"] != existing["status"]
                or not _is_seed_managed(store, existing)
                or existing["provenance"].get("seed_sha256", current_fp) != current_fp
            ):
                continue
            try:
                matches = _reconcile_page(store, existing, logged=recorded)
            except Exception as exc:
                stats["errors"].append({"id": entry["id"], "error": str(exc)})
                continue
            if not complete:
                exported.append(existing)
            if not upgrade or not matches:
                continue
            merged = dict(existing)
            for field in _SYNC_FIELDS:
                merged[field] = entry[field]
            provenance = dict(existing.get("provenance") or {})
            provenance.update(
                {
                    "imported_by": provenance.get("imported_by") or "builtin_seed",
                    "seed_path": entry["provenance"].get("seed_path", ""),
                    "seed_sha256": desired_fp,
                    "synced_at": now,
                }
            )
            merged["provenance"] = provenance
            merged["version"] = int(existing.get("version") or 1) + 1
            merged["updated_at"] = now
            try:
                validated = validate_entry(merged)
                store.update_entry(
                    validated,
                    changed_by="builtin_seed_sync",
                    reason="builtin seed sync",
                )
                stats["updated"] += 1
                stats["skipped"] -= 1
                _reconcile_page(store, validated, logged=False)
                exported.append(validated)
            except Exception as exc:
                stats["errors"].append({"id": entry["id"], "error": str(exc)})
                continue
            continue

        path = export_path(entry, store.export_dir)
        if path.exists() or path.is_symlink():
            stats["errors"].append(
                {"id": entry["id"], "error": "existing export without database row"}
            )
            continue
        identity = (entry["source_ref"], entry["title"])
        collision = (
            pending.get(entry["id"])
            or identities.get(identity)
            or store.find_entry_by_source(*identity)
        )
        if collision is not None:
            stats["errors"].append(
                {
                    "id": entry["id"],
                    "error": f"seed identity collision with {collision['id']}",
                }
            )
            continue
        pending[entry["id"]] = entry
        identities[identity] = entry

    if pending:
        try:
            store.create_entries(
                list(pending.values()), changed_by="builtin_seed", reason="builtin seed"
            )
        except Exception as exc:
            stats["errors"].append({"id": "seed_batch", "error": str(exc)})
        else:
            stats["inserted"] = len(pending)
            for entry in pending.values():
                try:
                    write_entry_page(entry, store.export_dir, overwrite=False)
                    exported.append(entry)
                except Exception as exc:
                    stats["errors"].append({"id": entry["id"], "error": str(exc)})

    if exported:
        try:
            refresh_wiki_catalog(store.export_dir, changed_entries=exported)
        except Exception as exc:
            stats["errors"].append({"id": "catalog", "error": str(exc)})
    if stats["errors"]:
        stats["status"] = "partial"
    return stats


__all__ = ["auto_seed_enabled", "builtin_wiki_dir", "ensure_builtin_wiki"]
