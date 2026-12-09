"""Runtime-independent inventory of installed skills."""

import re
from dataclasses import dataclass, field
from pathlib import Path

import yaml

from . import paths
from .memory.shell import _builtin_skill_roots


@dataclass
class SkillInfo:
    """Information about an installed skill."""

    name: str
    description: str
    path: Path
    source: str  # "workspace", "global", or "builtin"
    tags: list[str] = field(default_factory=list)


def _normalize_tags(raw: object) -> list[str]:
    """Normalize a tags value to a list of strings."""
    if isinstance(raw, list):
        return [str(t).strip() for t in raw if str(t).strip()]
    if isinstance(raw, str):
        return [t.strip() for t in raw.split(",") if t.strip()]
    return []


def _parse_skill_md(skill_md_path: Path, *, source: str = "") -> SkillInfo:
    """Parse SKILL.md frontmatter to extract name, description, and tags.

    SKILL.md format:
        ---
        name: skill-name
        description: A brief description...
        tags: [tag1, tag2]
        metadata:
          tags: [tag1, tag2]   # fallback location
        ---
        # Skill Title
        ...

    Args:
        skill_md_path: Path to the SKILL.md file.
        source: Origin label (e.g. "workspace", "global", "builtin").

    Returns:
        SkillInfo with path set to the skill's parent directory.
    """
    parent = skill_md_path.parent
    content = skill_md_path.read_text(encoding="utf-8")

    def _info(name: str, description: str, tags: list[str] | None = None) -> SkillInfo:
        return SkillInfo(
            name=name,
            description=description,
            path=parent,
            source=source,
            tags=tags or [],
        )

    # Extract YAML frontmatter
    frontmatter_match = re.match(r"^---\s*\n(.*?)\n---", content, re.DOTALL)
    if not frontmatter_match:
        # No frontmatter, use directory name
        return _info(parent.name, "(no description)")

    try:
        frontmatter = yaml.safe_load(frontmatter_match.group(1))
        if not isinstance(frontmatter, dict):
            return _info(parent.name, "(empty frontmatter)")
        # Tags: check top-level first, fall back to metadata.tags
        tags = _normalize_tags(frontmatter.get("tags"))
        if not tags:
            metadata = frontmatter.get("metadata")
            if isinstance(metadata, dict):
                tags = _normalize_tags(metadata.get("tags"))
        return _info(
            frontmatter.get("name", parent.name),
            frontmatter.get("description", "(no description)"),
            tags,
        )
    except yaml.YAMLError:
        return _info(parent.name, "(invalid frontmatter)")


def _validate_skill_dir(path: Path) -> bool:
    """Check if a directory contains a valid skill (has SKILL.md)."""
    return (path / "SKILL.md").is_file()


def list_skills(
    include_system: bool = False, *, builtin_root: Path | None = None
) -> list[SkillInfo]:
    """List all installed skills across all tiers.

    Priority order: workspace > global > builtin.
    Higher-priority skills shadow lower-priority skills with the same name.

    Args:
        include_system: If True, also include built-in (PyPI) skills.

    Returns:
        List of SkillInfo objects for each skill, deduplicated by name.
    """
    skills: list[SkillInfo] = []
    seen: set[str] = set()  # dedup by parsed skill name (not directory name)

    def _add_tier(skill_dir: Path, source: str, check_seen: bool = True) -> None:
        if not skill_dir.exists():
            return
        for entry in sorted(skill_dir.iterdir()):
            if entry.is_dir() and _validate_skill_dir(entry):
                info = _parse_skill_md(entry / "SKILL.md", source=source)
                if check_seen and info.name in seen:
                    continue
                skills.append(info)
                seen.add(info.name)

    # Tier 1: workspace-local skills (always highest priority, no dedup needed)
    _add_tier(Path(paths.USER_SKILLS_DIR), source="workspace", check_seen=False)

    # Tier 2: global skills (~/.jw/skills/)
    _add_tier(Path(paths.GLOBAL_SKILLS_DIR), source="global")

    # Tier 3: built-in skills (optional)
    if include_system:
        builtin_root = builtin_root or Path(__file__).parent / "subagents"
        bundle_roots = _builtin_skill_roots(builtin_root)
        # The runtime backend flattens bundle-owned skills (for example
        # ``subagents/core/skills``) into the /skills namespace. Use the same
        # roots for the UI/system listing, while retaining support for legacy
        # skills placed directly under the built-in root.
        for root in bundle_roots:
            _add_tier(root, source="builtin")
        if bundle_roots != (builtin_root,):
            _add_tier(builtin_root, source="builtin")

    return skills
