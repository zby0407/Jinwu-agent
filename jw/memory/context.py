"""Runtime-independent 3-layer profile and observation memory context."""

from __future__ import annotations

import logging
import re
from datetime import datetime
from pathlib import Path

from .. import paths as _paths
from .index_db import EmbedderFn
from .observations import (
    BOT_SCOPE_PRIORITY,
    DEFAULT_SCOPE_PRIORITY,
    atomic_write_text,
    build_observation_index_context,
    create_read_memory_tool,
    create_record_observation_tool,
    create_search_observations_tool,
    list_observation_documents,
    record_hindsight_injection,
    search_observation_files,
)
from .project import resolve_project_id
from .scheduler import MemoryScheduler, ObservationLinkerContext
from .scoring import priority_score_for_index
from .scrubber import build_memory_context_block, sanitize_context
from .types import (
    AgentMemoryContext,
    MemoryKind,
    MemoryScope,
    MemorySourceType,
    ObservationRecordResult,
    sanitize_bot_id,
)

logger = logging.getLogger(__name__)

DEFAULT_MAX_INLINE_PROFILE_CHARS = 24_000
_LEGACY_MEMORY_FILENAME = "MEMORY.md"
_LEGACY_IMPORT_HEADING = "Imported from legacy MEMORY.md"

BOT_MEMORY_TEMPLATE = """# Bot memory

Operational lessons, delegation preferences, and recurring workflow notes for this bot.

## Persona and communication adaptations

## Delegation and swarm lessons

## User workflow preferences

## Pitfalls to avoid
"""

PROFILE_MEMORY_INSTRUCTIONS = """
These profile notes live under `/memories/profile/`.
Every agent can read and update them with normal file tools.

Use these files for:
- `/memories/profile/SOUL.md`: how this copy should usually behave; voice and boundaries.
- `/memories/profile/USER_PROFILE.md`: facts and preferences about the user.
- `/memories/profile/RESEARCH_TASTE.md`: research interests, standards, methods that fit, and things to avoid.
- `/memories/profile/projects/{project_id}/PROJECT_PROFILE.md`: conventions, commands, and pitfalls for this workspace.
- `/memories/profile/bots/{bot_id}/BOT_MEMORY.md`: bot-specific operational lessons and delegation preferences (when running as a bot).

Read the relevant file before editing it. Add small bullets under existing
headings, skip duplicates, and leave out temporary task state.

Profile update scope:
- Review the profile context below and the latest trajectory for stable changes
  to user preferences, research taste, collaboration style, or project
  conventions.
- Do not infer profile facts from task content alone. Profile updates need
  stable evidence about the user, their preferences, or this project.
- When a profile update is warranted, edit the relevant
  `/memories/profile/...` file with a small deduplicated bullet under an
  existing heading.
- When the turn only contains task progress, subagent findings, search results,
  command output, or temporary run context, leave profile files unchanged.
"""

OBSERVATION_MEMORY_READ_INSTRUCTIONS = """
Observation memory lives under `/memories/observations/`:
- `/memories/observations/global/`: cross-project observations.
- `/memories/observations/projects/{project_id}/`: observations for this workspace.
- `/memories/observations/bots/{bot_id}/`: bot-private operational memory (when active).

Required memory preflight:
- For coding, debugging, research, planning, or evaluation tasks, complete this
  preflight before inspecting workspace/task files, running commands, editing
  files, delegating, using `code_interpreter`, or making a plan.
- First use the inlined observation index. If a listed summary clearly matches
  the task, call `read_memory` with that observation ID.
- Otherwise, call `search_observations` with a few distinctive words or short
  phrases that describe the issue, constraint, procedure, or prior result to
  find. If one query misses, try 1-3 focused variants. Use `mode=regex` only
  when exact grep-like matching is required. If a result looks promising but
  the snippet is not enough to act on confidently, call `read_memory` with its
  observation ID.
- After this preflight, use direct tools or `code_interpreter` to do or batch
  the actual workspace work as appropriate.
- Mention the result briefly before continuing: observation IDs used, or that
  no relevant observation was found. Keep this preflight short.
"""

OBSERVATION_MEMORY_WRITE_INSTRUCTIONS = """
Call `record_observation` only for durable, non-obvious, evidence-backed
information that is not already in memory and is likely to change future behavior:
recurring constraints, important decisions, failed approaches future agents might
repeat, verified outcomes, or tool/workflow workarounds.
Provide a one-line `summary` that is specific enough for future agents to decide
whether to read the full observation.

Distill reusable insight rather than saving raw task output or a transcript of
what happened.

A quantitative or scientific result is verified only when the trajectory contains
successful tool evidence from the declared primary input and identifies the source
path plus the transformation or command that produced it. A value copied from
prior memory, reference code, a report, or embedded constants is not verified.
If required tool calls failed, were blocked, or the provenance check did not
complete, record only the failed approach or blocker—never the claimed result.

Use procedural/global for general tool or platform behavior that can recur
outside this workspace; use project scope only for workspace-specific facts,
commands, resources, evaluation setup, or configuration; use bot scope for
bot-private delegation and persona lessons. Do not hand-write observation files.
Do not record routine progress, raw traces, ordinary command output, citation
lists without synthesis, simple filesystem listings, temporary paths/run ids,
one-off environment discoveries, or task summaries."""

PROFILE_TEMPLATES: dict[str, str] = {
    "/profile/SOUL.md": """# JW soul

Default behavior for this copy of JW.

## Operating principles

## Voice

## Lines not to cross
""",
    "/profile/USER_PROFILE.md": """# User profile

Things worth remembering about the person using JW.

## Stable facts

## Preferences

## Collaboration style

## Constraints
""",
    "/profile/RESEARCH_TASTE.md": """# Research taste

Research taste to keep in mind: interests, standards, methods that tend to fit, and things to avoid.

## Interests

## Standards

## Methods that fit

## Things to avoid
""",
    "/profile/projects/{project_id}/PROJECT_PROFILE.md": """# Project profile

Notes about this workspace: conventions, commands, tests, and traps.

## Workspace conventions

## Commands that work

## Evaluation and testing

## Known traps
""",
}

_LAZY_PROFILE_PREFIXES = ("/profile/projects/", "/profile/bots/")


def _is_lazy_profile_path(memory_path: str) -> bool:
    return any(memory_path.startswith(prefix) for prefix in _LAZY_PROFILE_PREFIXES)


def _profile_specs(
    project_id: str,
    *,
    bot_id: str | None = None,
) -> list[tuple[str, str]]:
    """Return the profile files owned by this context and their templates."""
    specs = [
        (path.format(project_id=project_id), template)
        for path, template in PROFILE_TEMPLATES.items()
    ]
    if bot_id:
        safe_bot = sanitize_bot_id(bot_id)
        specs.append((f"/profile/bots/{safe_bot}/BOT_MEMORY.md", BOT_MEMORY_TEMPLATE))
    return specs


def _agent_path(memory_path: str) -> str:
    """Translate a memory-relative path to the virtual path agents see."""
    return f"/memories{memory_path}"


def _is_untouched_template(content: str, template: str) -> bool:
    """Return True when profile content matches its empty scaffold template."""
    return content.strip() == template.strip()


def _legacy_sections(content: str) -> tuple[str, list[tuple[str, str]]]:
    """Split the old ``MEMORY.md`` format into preface and top-level sections."""
    pattern = re.compile(
        r"^## (?P<heading>.+?)\n(?P<body>.*?)(?=^## |\Z)",
        flags=re.MULTILINE | re.DOTALL,
    )
    sections = [
        (match.group("heading").strip(), match.group("body").strip())
        for match in pattern.finditer(content)
    ]
    first = pattern.search(content)
    preface = content[: first.start()].strip() if first else content.strip()
    return preface, sections


def _is_legacy_placeholder_line(line: str) -> bool:
    """Return whether a legacy line is only default-template filler."""
    stripped = line.strip()
    if stripped in {"", "- (none yet)", "- (none)", "(No experiments yet)", "(none)"}:
        return True
    return bool(re.fullmatch(r"- \*\*[^*]+\*\*:\s*\(unknown\)", stripped))


def _clean_legacy_body(body: str) -> str:
    """Drop old template placeholders while keeping real legacy notes."""
    lines = [
        line.rstrip()
        for line in body.strip().splitlines()
        if not _is_legacy_placeholder_line(line)
    ]
    return "\n".join(lines).strip()


def _clean_legacy_preface(preface: str) -> str:
    """Remove the old root heading from pre-section legacy text."""
    lines = [
        line.rstrip()
        for line in preface.strip().splitlines()
        if line.strip() != "# JW Memory"
    ]
    return "\n".join(lines).strip()


def _append_imported_section(content: str, body: str) -> str:
    """Append migrated legacy text under a clear, inspectable heading."""
    return content.rstrip() + f"\n\n## {_LEGACY_IMPORT_HEADING}\n\n{body.strip()}\n"


def _truncate_clean(text: str, budget_chars: int) -> str:
    """Truncate text cleanly at a newline boundary within ``budget_chars``."""
    if budget_chars <= 0:
        return ""
    if len(text) <= budget_chars:
        return text
    if budget_chars <= 24:
        return text[:budget_chars]
    cutoff = text.rfind("\n", 0, budget_chars - 16)
    if cutoff <= budget_chars // 3:
        cutoff = budget_chars - 16
    return text[:cutoff].rstrip() + "\n... [truncated]"


class MemoryContext:
    """Runtime-independent 3-layer profile and observation memory context.

    Lazy-creation contract:
    - Never auto-creates empty ``PROJECT_PROFILE.md`` or ``BOT_MEMORY.md`` files
      on read or initialization (only created on explicit write).
    - Provides two-channel prompt builders:
      1. ``build_static_memory_prefix()`` (KV-cache friendly Channel 1)
      2. ``build_turn_memory_context()`` (ephemeral fenced ``<memory-context>`` Channel 2)
    """

    _resolve_project_id = staticmethod(resolve_project_id)

    def __init__(
        self,
        *,
        memory_dir: str | Path,
        workspace_dir: str | Path | None = None,
        project_id: str | None = None,
        max_inline_profile_chars: int = DEFAULT_MAX_INLINE_PROFILE_CHARS,
        source_type: MemorySourceType = MemorySourceType.TURN,
        source_agent: str = "JW",
        enable_profile_memory: bool = True,
        enable_observation_memory: bool = True,
        enable_observation_tool: bool = True,
        memory_scheduler: MemoryScheduler | None = None,
        bot_id: str | None = None,
    ) -> None:
        self._memory_dir = Path(memory_dir).expanduser()
        workspace = Path(workspace_dir or _paths.workspace_root()).expanduser()
        self._workspace_dir = workspace
        self._project_id = (
            project_id.strip()
            if isinstance(project_id, str) and project_id.strip()
            else self._resolve_project_id(workspace)
        )
        self._bot_id = sanitize_bot_id(bot_id) if bot_id else None
        self._enable_profile_memory = enable_profile_memory
        self._enable_observation_memory = enable_observation_memory
        self._memory_scheduler = memory_scheduler
        self._profile_specs = _profile_specs(self._project_id, bot_id=self._bot_id)
        pointer_lines = ["Profile files are available at:"]
        pointer_lines.extend(
            f"- {_agent_path(path)}" for path, _ in self._profile_specs
        )
        self._profile_pointer_context = "\n".join(pointer_lines)
        self._max_inline_profile_chars = max_inline_profile_chars
        self._enable_observation_tool = (
            enable_observation_memory and enable_observation_tool
        )
        self._static_prefix_cache: tuple[tuple[object, ...], str] | None = None
        self.tools = []
        if enable_observation_memory:
            self.tools.append(
                create_search_observations_tool(
                    memory_dir=self._memory_dir,
                    project_id=self._project_id,
                    bot_id=self._bot_id,
                )
            )
            self.tools.append(
                create_read_memory_tool(
                    memory_dir=self._memory_dir,
                    project_id=self._project_id,
                    bot_id=self._bot_id,
                )
            )
        if self._enable_observation_tool:
            self.tools.append(
                create_record_observation_tool(
                    memory_dir=self._memory_dir,
                    workspace_dir=self._workspace_dir,
                    project_id=self._project_id,
                    bot_id=self._bot_id,
                    source_type=source_type,
                    source_agent=source_agent,
                    on_observation_recorded=self._record_observation_created,
                )
            )
        self._observation_index_context = ""
        if not enable_observation_memory:
            return

        self._refresh_observation_index_context()

    @property
    def project_id(self) -> str:
        """Stable project id used for this context's project memory paths."""
        return self._project_id

    @property
    def bot_id(self) -> str | None:
        """Optional active bot id when running in bot memory context."""
        return self._bot_id

    def _record_observation_created(self, result: ObservationRecordResult) -> None:
        if self._memory_scheduler is None:
            return
        project_id = str(result.get("project_id") or self._project_id)
        self._memory_scheduler.record_observation_created(
            ObservationLinkerContext(
                memory_dir=self._memory_dir,
                workspace_dir=self._workspace_dir,
                project_id=project_id,
                observation_ids=(result["observation_id"],),
            )
        )

    def _file_path(self, memory_path: str) -> Path:
        """Resolve a memory-relative path against the memory directory."""
        return self._memory_dir / memory_path.lstrip("/")

    def _read_text(self, path: Path) -> str | None:
        """Read UTF-8 text, returning None only when the file is absent."""
        try:
            return path.read_text(encoding="utf-8")
        except FileNotFoundError:
            return None
        except (OSError, UnicodeDecodeError) as e:
            logger.warning("Failed to read profile memory %s: %s", path, e)
            raise

    def _write_text(self, path: Path, content: str) -> bool:
        """Atomically write UTF-8 text, creating parent directories as needed."""
        try:
            atomic_write_text(path, content)
        except OSError as e:
            logger.warning("Failed to write profile memory %s: %s", path, e)
            return False
        return True

    def _delete_legacy_memory(self, legacy_path: Path) -> bool:
        """Remove the old memory file after it has no content left to preserve."""
        try:
            legacy_path.unlink()
        except FileNotFoundError:
            pass
        except OSError as e:
            logger.warning("Failed to delete legacy memory %s: %s", legacy_path, e)
            return False
        return True

    def _ensure_observation_dirs(self) -> None:
        """Create non-project observation directories agents are prompted to search."""
        try:
            self._file_path("/observations/global").mkdir(parents=True, exist_ok=True)
        except OSError as e:
            logger.warning("Failed to create observation memory dir: %s", e)

    def _ensure_profile_files(self) -> list[tuple[str, str]]:
        """Read profile files lazily without auto-creating PROJECT_PROFILE/BOT_MEMORY.

        Global profile scaffolds (SOUL/USER_PROFILE/RESEARCH_TASTE) are
        bootstrapped so legacy migration and global reads stay consistent, while
        per-project ``PROJECT_PROFILE.md`` and per-bot ``BOT_MEMORY.md`` are
        NEVER created on read — if absent, their template hint is returned
        in-memory only until explicitly written.
        """
        records: list[tuple[str, str]] = []
        for memory_path, template in self._profile_specs:
            path = self._file_path(memory_path)
            content = self._read_text(path)
            if content is None:
                if _is_lazy_profile_path(memory_path):
                    # Lazy: do NOT touch disk; present template hint gracefully.
                    content = template
                else:
                    if not self._write_text(path, template):
                        raise OSError(f"Failed to bootstrap profile file: {path}")
                    content = template
            records.append((memory_path, content))
        return records

    def _migrate_legacy_memory(self) -> bool:
        """Import recognized sections from legacy ``MEMORY.md`` into profiles."""
        legacy_path = self._memory_dir / _LEGACY_MEMORY_FILENAME
        legacy = self._read_text(legacy_path)
        if legacy is None:
            return True
        if not legacy.strip():
            return self._delete_legacy_memory(legacy_path)

        user_profile_path = "/profile/USER_PROFILE.md"
        research_taste_path = "/profile/RESEARCH_TASTE.md"
        imports: dict[str, list[str]] = {
            user_profile_path: [],
            research_taste_path: [],
        }
        recognized_paths = {
            "User Profile": user_profile_path,
            "Research Preferences": research_taste_path,
            "Experiment History": user_profile_path,
            "Learned Preferences": user_profile_path,
        }

        preface, legacy_sections = _legacy_sections(legacy)
        preface_body = _clean_legacy_preface(preface)
        if preface_body:
            imports[user_profile_path].append(f"### Notes\n{preface_body}")
        for heading, body in legacy_sections:
            cleaned = _clean_legacy_body(body)
            if not cleaned:
                continue
            target_path = recognized_paths.get(heading, user_profile_path)
            imports.setdefault(target_path, []).append(f"### {heading}\n{cleaned}")

        imported_any = False
        for memory_path, bodies in imports.items():
            if not bodies:
                continue
            path = self._file_path(memory_path)
            content = self._read_text(path)
            if content is None:
                logger.warning(
                    "Skipping legacy memory migration for missing profile %s", path
                )
                return False
            body = "\n\n".join(bodies)
            if not self._write_text(path, _append_imported_section(content, body)):
                return False
            imported_any = True

        if not imported_any:
            logger.debug("Legacy MEMORY.md contained no real content to migrate")

        return self._delete_legacy_memory(legacy_path)

    def _read_bootstrapped_profile_records(self) -> list[tuple[str, str]]:
        records = self._ensure_profile_files()
        if self._migrate_legacy_memory():
            refreshed: list[tuple[str, str]] = []
            for memory_path, fallback in records:
                disk_text = self._read_text(self._file_path(memory_path))
                refreshed.append(
                    (memory_path, disk_text if disk_text is not None else fallback)
                )
            records = refreshed
        return records

    def _read_profile_records(self) -> list[tuple[str, str]]:
        """Load profile records after global bootstrap and legacy migration."""
        if not self._enable_observation_memory:
            return self._read_bootstrapped_profile_records()

        self._ensure_observation_dirs()
        return self._read_bootstrapped_profile_records()

    def _profile_context_from_records(self, records: list[tuple[str, str]]) -> str:
        """Inline profile contents unless they exceed the prompt budget."""
        full = "\n\n".join(
            f"File: {_agent_path(path)}\n\n{content.strip()}"
            for path, content in records
            if content.strip()
        ).strip()
        if len(full) <= self._max_inline_profile_chars:
            return full
        return self._profile_pointer_context

    def _read_profile_memory(self) -> str:
        """Return profile context, falling back to file pointers."""
        try:
            records = self._read_profile_records()
            return (
                self._profile_context_from_records(records)
                or self._profile_pointer_context
            )
        except Exception as e:
            logger.debug("Failed to read profile memory: %s", e)
            return self._profile_pointer_context

    def _refresh_observation_index_context(self) -> str:
        """Refresh the prompt observation index from current memory files."""
        if not self._enable_observation_memory:
            return ""
        try:
            self._ensure_observation_dirs()
            context = build_observation_index_context(
                memory_dir=self._memory_dir,
                project_id=self._project_id,
                bot_id=self._bot_id,
            )
        except OSError as e:
            logger.warning("Failed to refresh observation memory index: %s", e)
            return self._observation_index_context
        except Exception as e:
            logger.debug("Failed to refresh observation memory index: %s", e)
            return self._observation_index_context
        self._observation_index_context = context
        return context

    def _observation_memory_instructions(self) -> str:
        if not self._enable_observation_memory:
            return ""

        instructions = OBSERVATION_MEMORY_READ_INSTRUCTIONS.format(
            project_id=self._project_id,
            bot_id=self._bot_id or "jinwu",
        )
        if not self._enable_observation_tool:
            return instructions
        return instructions + OBSERVATION_MEMORY_WRITE_INSTRUCTIONS

    def _memory_instructions_context(self) -> str:
        """Return static memory instructions for enabled memory features."""
        instructions = []
        if self._enable_profile_memory:
            instructions.append(
                PROFILE_MEMORY_INSTRUCTIONS.format(
                    project_id=self._project_id,
                    bot_id=self._bot_id or "jinwu",
                )
            )
        if observation_instructions := self._observation_memory_instructions():
            instructions.append(observation_instructions)
        if not instructions:
            return ""
        return "\n".join(
            [
                "<memory_instructions>",
                "\n\n".join(part.strip() for part in instructions if part.strip()),
                "</memory_instructions>",
            ]
        )

    def _profile_memory_context(self, profile_content: str) -> str:
        """Return profile memory context for prompt injection."""
        if not self._enable_profile_memory:
            return ""
        return "\n".join(
            [
                "<profile_memory>",
                profile_content,
                "</profile_memory>",
            ]
        )

    def _memory_context_for_request(
        self,
        *,
        observation_index_context: str,
        profile_content: str,
    ) -> str:
        """Build request memory context ordered from static to dynamic."""
        return "\n\n".join(
            part
            for part in (
                self._memory_instructions_context(),
                observation_index_context,
                self._profile_memory_context(profile_content),
            )
            if part
        )

    # ------------------------------------------------------------------
    # Two-Channel Layered Prompt Injection (Channel 1 Static + Channel 2 Ephemeral)
    # ------------------------------------------------------------------

    def _actor_scopes_and_quotas(
        self,
        *,
        actor_mode: AgentMemoryContext,
        bot_id: str | None,
        recall_limit: int,
    ) -> tuple[list[MemoryScope], dict[MemoryScope, int], tuple[MemoryScope, ...]]:
        """Return ``(allowed_scopes, layer_quotas, scope_priority)`` for one actor."""
        if actor_mode == AgentMemoryContext.BOT:
            scopes = [MemoryScope.BOT, MemoryScope.GLOBAL]
            quotas: dict[MemoryScope, int] = {
                MemoryScope.BOT: max(1, recall_limit // 2),
                MemoryScope.GLOBAL: max(1, recall_limit // 3),
            }
            if self._project_id:
                scopes.append(MemoryScope.PROJECT)
                quotas[MemoryScope.PROJECT] = max(1, recall_limit - sum(quotas.values()))
            return scopes, quotas, BOT_SCOPE_PRIORITY

        if actor_mode == AgentMemoryContext.SUBAGENT:
            scopes = [MemoryScope.PROJECT, MemoryScope.GLOBAL]
            quotas = {
                MemoryScope.PROJECT: max(1, (recall_limit * 2) // 3),
                MemoryScope.GLOBAL: max(1, recall_limit // 3),
            }
            return scopes, quotas, DEFAULT_SCOPE_PRIORITY

        if actor_mode == AgentMemoryContext.CRON:
            scopes = [MemoryScope.PROJECT, MemoryScope.GLOBAL]
            quotas = {
                MemoryScope.PROJECT: max(1, recall_limit // 2),
                MemoryScope.GLOBAL: max(1, recall_limit // 4),
            }
            if bot_id:
                scopes.append(MemoryScope.BOT)
                quotas[MemoryScope.BOT] = max(1, recall_limit // 4)
            return scopes, quotas, DEFAULT_SCOPE_PRIORITY

        # PRIMARY or PRE_COMPRESS
        scopes = [MemoryScope.PROJECT, MemoryScope.GLOBAL]
        quotas = {
            MemoryScope.PROJECT: max(1, recall_limit // 2),
            MemoryScope.GLOBAL: max(1, recall_limit // 3),
        }
        if bot_id:
            scopes.append(MemoryScope.BOT)
            quotas[MemoryScope.BOT] = max(1, recall_limit - sum(quotas.values()))
        return scopes, quotas, DEFAULT_SCOPE_PRIORITY

    def build_static_memory_prefix(
        self,
        *,
        actor_mode: AgentMemoryContext | str = AgentMemoryContext.PRIMARY,
        bot_id: str | None = None,
        budget_chars: int = 4_000,
    ) -> str:
        """Build KV-cache friendly Channel 1 static memory prefix (pure read, zero disk writes).

        Includes compact Global + Project + Bot profile anchors (skipping
        untouched blank templates) plus pinned semantic/procedural facts for
        the actor's permitted layers. Cached by file mtimes so consecutive turns
        stay byte-identical until memory actually changes.
        """
        mode = AgentMemoryContext(actor_mode)
        resolved_bot_id = sanitize_bot_id(bot_id) if bot_id else (
            self._bot_id or ("jinwu" if mode == AgentMemoryContext.BOT else None)
        )
        allowed_scopes, _quotas, scope_priority = self._actor_scopes_and_quotas(
            actor_mode=mode,
            bot_id=resolved_bot_id,
            recall_limit=6,
        )

        # Determine ordered profile files to inspect purely read-only.
        profile_candidates: list[tuple[str, str, str]] = []
        if MemoryScope.BOT in allowed_scopes and resolved_bot_id:
            profile_candidates.append(
                (
                    "Bot Memory",
                    f"/profile/bots/{resolved_bot_id}/BOT_MEMORY.md",
                    BOT_MEMORY_TEMPLATE,
                )
            )
        if MemoryScope.PROJECT in allowed_scopes and self._project_id:
            profile_candidates.append(
                (
                    "Project Profile",
                    f"/profile/projects/{self._project_id}/PROJECT_PROFILE.md",
                    PROFILE_TEMPLATES["/profile/projects/{project_id}/PROJECT_PROFILE.md"],
                )
            )
        if MemoryScope.GLOBAL in allowed_scopes:
            profile_candidates.extend(
                [
                    ("User Profile", "/profile/USER_PROFILE.md", PROFILE_TEMPLATES["/profile/USER_PROFILE.md"]),
                    ("Research Taste", "/profile/RESEARCH_TASTE.md", PROFILE_TEMPLATES["/profile/RESEARCH_TASTE.md"]),
                    ("Agent Soul", "/profile/SOUL.md", PROFILE_TEMPLATES["/profile/SOUL.md"]),
                ]
            )

        # Compute cache fingerprint from existing profile mtimes + pinned docs.
        mtime_sig: list[tuple[str, int]] = []
        for _label, rel_path, _template in profile_candidates:
            disk = self._file_path(rel_path)
            try:
                st = disk.stat()
                mtime_sig.append((rel_path, int(st.st_mtime_ns)))
            except OSError:
                mtime_sig.append((rel_path, 0))

        pinned_docs = [
            doc
            for doc in list_observation_documents(
                memory_dir=self._memory_dir,
                project_id=self._project_id,
                bot_id=resolved_bot_id,
                scopes=allowed_scopes,
                include_invalidated=False,
            )
            if doc.pinned
        ]
        scope_rank = {sc: idx for idx, sc in enumerate(scope_priority)}
        pinned_docs.sort(
            key=lambda d: (scope_rank.get(d.scope, 99), -d.confidence, d.observation_id)
        )
        pinned_sig = tuple(
            (d.observation_id, d.updated_at or d.created_at or "", d.summary)
            for d in pinned_docs[:10]
        )
        cache_key = (
            mode.value,
            resolved_bot_id or "",
            self._project_id,
            budget_chars,
            tuple(mtime_sig),
            pinned_sig,
        )
        if self._static_prefix_cache is not None and self._static_prefix_cache[0] == cache_key:
            return self._static_prefix_cache[1]

        sections: list[str] = []
        for label, rel_path, template in profile_candidates:
            disk = self._file_path(rel_path)
            if not disk.is_file():
                continue
            try:
                raw = disk.read_text(encoding="utf-8").strip()
            except (OSError, UnicodeDecodeError):
                continue
            if not raw or _is_untouched_template(raw, template):
                continue
            cleaned = sanitize_context(raw)
            if cleaned:
                sections.append(f"## {label} ({_agent_path(rel_path)})\n{cleaned}")

        if pinned_docs:
            pinned_lines = [
                f"- [{doc.scope.value}/{doc.memory_type.value}] ({doc.observation_id}) {sanitize_context(doc.summary)}"
                for doc in pinned_docs[:10]
            ]
            sections.append("## Pinned Memory Anchors\n" + "\n".join(pinned_lines))

        if not sections:
            result = ""
        else:
            inner = "\n\n".join(sections)
            header = "<memory_static_prefix>\n"
            footer = "\n</memory_static_prefix>"
            inner_budget = max(0, budget_chars - len(header) - len(footer))
            result = f"{header}{_truncate_clean(inner, inner_budget)}{footer}"

        self._static_prefix_cache = (cache_key, result)
        return result

    def build_turn_memory_context(
        self,
        *,
        query: str = "",
        actor_mode: AgentMemoryContext | str = AgentMemoryContext.PRIMARY,
        bot_id: str | None = None,
        budget_chars: int = 3_500,
        recall_limit: int = 6,
        hindsight_limit: int = 3,
        track_hindsight: bool = True,
        embedder: EmbedderFn | None = None,
        now: datetime | None = None,
    ) -> str:
        """Build ephemeral Channel 2 fenced ``<memory-context>`` for one turn.

        Combines:
        1. Query-recalled observations across permitted layers with reserved quotas.
        2. Active ``hindsight_rule``s (incrementing ``injected_count`` when tracked).
        3. Compact priority-ranked index of additional high-salience memories if budget permits.
        Sanitized against prompt injection and fenced in ``<memory-context>``.
        """
        mode = AgentMemoryContext(actor_mode)
        resolved_bot_id = sanitize_bot_id(bot_id) if bot_id else (
            self._bot_id or ("jinwu" if mode == AgentMemoryContext.BOT else None)
        )
        allowed_scopes, layer_quotas, scope_priority = self._actor_scopes_and_quotas(
            actor_mode=mode,
            bot_id=resolved_bot_id,
            recall_limit=recall_limit,
        )

        sections: list[str] = []
        included_ids: set[str] = set()

        # 1. Always-inject top active hindsight rules across allowed scopes.
        hindsight_docs = list_observation_documents(
            memory_dir=self._memory_dir,
            project_id=self._project_id,
            bot_id=resolved_bot_id,
            scopes=allowed_scopes,
            kind=MemoryKind.HINDSIGHT_RULE,
            include_invalidated=False,
        )
        scope_rank = {sc: idx for idx, sc in enumerate(scope_priority)}
        hindsight_docs.sort(
            key=lambda d: (
                0 if d.pinned else 1,
                scope_rank.get(d.scope, 99),
                -priority_score_for_index(d, now=now),
                d.observation_id,
            )
        )
        selected_hindsight = hindsight_docs[: max(0, int(hindsight_limit))]
        if selected_hindsight:
            if track_hindsight:
                record_hindsight_injection(
                    memory_dir=self._memory_dir,
                    project_id=self._project_id,
                    bot_id=resolved_bot_id,
                    observation_ids=[doc.observation_id for doc in selected_hindsight],
                )
            lines = [
                f"- [{doc.scope.value}/hindsight_rule] ({doc.observation_id}) {sanitize_context(doc.summary)}"
                for doc in selected_hindsight
            ]
            included_ids.update(doc.observation_id for doc in selected_hindsight)
            sections.append("### Active Hindsight Rules\n" + "\n".join(lines))

        # 2. Query-recalled observations across allowed layers with per-layer quotas.
        query_text = (query or "").strip()
        if query_text and recall_limit > 0:
            hits = search_observation_files(
                memory_dir=self._memory_dir,
                project_id=self._project_id,
                bot_id=resolved_bot_id,
                query=query_text,
                scopes=allowed_scopes,
                limit=recall_limit,
                layer_quotas=layer_quotas,
                embedder=embedder,
                now=now,
            )
            recalled_lines: list[str] = []
            for hit in hits:
                obs_id = hit["observation_id"]
                if obs_id in included_ids:
                    continue
                included_ids.add(obs_id)
                snippet = (
                    f" — {sanitize_context(hit['matches'][0])}"
                    if hit.get("matches")
                    else ""
                )
                recalled_lines.append(
                    f"- [{hit['scope'].value}/{hit['memory_type'].value}] ({obs_id}) "
                    f"{sanitize_context(hit['summary'])}{snippet}"
                )
            if recalled_lines:
                sections.append("### Recalled Memories\n" + "\n".join(recalled_lines))

        # 3. Compact priority-ranked index of remaining active observations.
        remaining_docs = [
            doc
            for doc in list_observation_documents(
                memory_dir=self._memory_dir,
                project_id=self._project_id,
                bot_id=resolved_bot_id,
                scopes=allowed_scopes,
                include_invalidated=False,
            )
            if doc.observation_id not in included_ids
        ]
        if remaining_docs:
            remaining_docs.sort(
                key=lambda d: (
                    0 if d.pinned else 1,
                    scope_rank.get(d.scope, 99),
                    -priority_score_for_index(d, now=now),
                    d.observation_id,
                )
            )
            index_lines = [
                f"- [{doc.scope.value}/{doc.memory_type.value}] ({doc.observation_id}) {sanitize_context(doc.summary)}"
                for doc in remaining_docs[:12]
            ]
            sections.append("### Priority Memory Index\n" + "\n".join(index_lines))

        if not sections:
            return ""

        raw_body = "\n\n".join(sections)
        fenced = build_memory_context_block(raw_body, include_precedence_note=True)
        if len(fenced) <= budget_chars:
            return fenced

        # Trim inner content so the fenced block fits strictly inside budget_chars.
        overhead = len(build_memory_context_block("X", include_precedence_note=True)) - 1
        inner_budget = max(0, budget_chars - overhead)
        if inner_budget <= 0:
            return ""
        trimmed_body = _truncate_clean(raw_body, inner_budget)
        return build_memory_context_block(trimmed_body, include_precedence_note=True)
