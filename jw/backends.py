"""Custom backends for JW agent."""

import hashlib
import json
import logging
import os
import posixpath
import re
import shlex
import sys
import uuid
from collections.abc import Iterable, Mapping
from pathlib import Path

import tree_sitter_bash
from deepagents.backends import FilesystemBackend, LocalShellBackend
from deepagents.backends.protocol import (
    PERMISSION_DENIED,
    BackendProtocol,
    EditResult,
    ExecuteResponse,
    FileDownloadResponse,
    FileUploadResponse,
    GlobResult,
    GrepResult,
    LsResult,
    ReadResult,
    WriteResult,
)
from tree_sitter import Language, Node, Parser

from . import paths

logger = logging.getLogger(__name__)

# Reproduced here to dodge a circular import from .agent (the canonical
# SKILLS_DIR constant).
_BUILTIN_SKILLS_DIR = Path(__file__).parent / "subagents"

# System path prefixes that should never appear in virtual paths.
# If the agent hallucinates an absolute system path, we block it.
_SYSTEM_PATH_PREFIXES = (
    "/Users/",
    "/home/",
    "/tmp/",
    "/var/",
    "/etc/",
    "/opt/",
    "/usr/",
    "/bin/",
    "/sbin/",
    "/dev/",
    "/proc/",
    "/sys/",
    "/root/",
)

# Safe character devices that shell programs conventionally use for
# redirection. They are not workspace files and must neither be rewritten to
# ``./dev/...`` nor rejected as an escaped host path.
_SAFE_SHELL_DEVICE_PATHS = frozenset(
    {
        "/dev/null",
        "/dev/stdin",
        "/dev/stdout",
        "/dev/stderr",
    }
)
_SAFE_SHELL_FD_PATTERN = re.compile(r"^/dev/fd/[0-9]+$")


def _is_safe_shell_device_path(path: str) -> bool:
    return path in _SAFE_SHELL_DEVICE_PATHS or bool(
        _SAFE_SHELL_FD_PATTERN.fullmatch(path)
    )


_BASH_LANGUAGE = Language(tree_sitter_bash.language())

_STRUCTURED_ARTIFACT_MEDIA_TYPES = {
    ".arrow": "application/vnd.apache.arrow.file",
    ".csv": "text/csv",
    ".db": "application/vnd.sqlite3",
    ".feather": "application/vnd.apache.arrow.file",
    ".json": "application/json",
    ".jsonl": "application/x-ndjson",
    ".ndjson": "application/x-ndjson",
    ".parquet": "application/vnd.apache.parquet",
    ".sqlite": "application/vnd.sqlite3",
    ".sqlite3": "application/vnd.sqlite3",
    ".tsv": "text/tab-separated-values",
    ".xml": "application/xml",
    ".yaml": "application/yaml",
    ".yml": "application/yaml",
}
_ARTIFACT_SCAN_SKIP_DIRS = {
    ".git",
    ".mypy_cache",
    ".pytest_cache",
    ".ruff_cache",
    ".venv",
    ".venv-sandbox",
    "__pycache__",
    "node_modules",
}
_ARTIFACT_MANIFEST_MAX_FILES = 25
_ARTIFACT_HASH_MAX_BYTES = 64 * 1024 * 1024

# Path-confinement patterns: keep the agent inside the workspace. These are
# bypassed in dangerous mode (real-filesystem access).
_PATH_PATTERNS = [
    r"~/",  # home directory
    r"\bcd\s+/",  # cd to absolute path
]
# Destructive patterns: catastrophic regardless of mode — always enforced.
_DESTRUCTIVE_PATTERNS = [
    r"\brm\s+-rf\s+/",  # rm -rf with absolute path
]

# Dangerous commands that should never be executed
BLOCKED_COMMANDS = [
    "sudo",
    "chmod",
    "chown",
    "mkfs",
    "dd",
    "shutdown",
    "reboot",
]


def _shell_token_spans(command: str) -> list[dict[str, object]]:
    """Tokenize enough shell syntax to find quoted SSH remote commands.

    This is intentionally small: it tracks words, quotes, and command
    separators, but does not try to be a full POSIX shell parser.
    """
    tokens: list[dict[str, object]] = []
    i = 0
    n = len(command)

    def read_operator(index: int) -> str | None:
        if command.startswith(("&&", "||"), index):
            return command[index : index + 2]
        if command.startswith("&>", index):
            return "&>"
        ch = command[index]
        if ch in "`();|&":
            return ch
        if ch in "<>":
            if index + 1 < n and command[index + 1] == ch:
                return command[index : index + 2]
            return ch
        if ch.isdigit():
            j = index
            while j < n and command[j].isdigit():
                j += 1
            if j < n and command[j] in "<>":
                end = j + 1
                if end < n and command[end] in ("&", command[j]):
                    end += 1
                return command[index:end]
        return None

    while i < n:
        if command[i].isspace():
            i += 1
            continue
        operator = read_operator(i)
        if operator is not None:
            tokens.append(
                {"type": "op", "value": operator, "start": i, "end": i + len(operator)}
            )
            i += len(operator)
            continue

        start = i
        value: list[str] = []
        quoted = False
        while i < n:
            ch = command[i]
            if ch.isspace():
                break
            if read_operator(i) is not None:
                break
            if ch in ("'", '"'):
                quoted = True
                quote = ch
                i += 1
                while i < n:
                    inner = command[i]
                    if inner == quote:
                        i += 1
                        break
                    if inner == "\\" and quote == '"' and i + 1 < n:
                        value.append(command[i + 1])
                        i += 2
                    else:
                        value.append(inner)
                        i += 1
                continue
            if ch == "\\" and i + 1 < n:
                value.append(command[i + 1])
                i += 2
                continue
            value.append(ch)
            i += 1

        tokens.append(
            {
                "type": "word",
                "value": "".join(value),
                "raw": command[start:i],
                "start": start,
                "end": i,
                "quoted": quoted,
            }
        )
    return tokens


_SSH_OPTIONS_WITH_VALUE = {
    "-B",
    "-b",
    "-c",
    "-D",
    "-E",
    "-e",
    "-F",
    "-I",
    "-i",
    "-J",
    "-L",
    "-l",
    "-m",
    "-O",
    "-o",
    "-p",
    "-Q",
    "-R",
    "-S",
    "-W",
    "-w",
}


def _ssh_option_consumes_next(token: str) -> bool:
    """Return whether an SSH option token consumes the following argument."""
    if token in _SSH_OPTIONS_WITH_VALUE:
        return True
    return False


def _is_ssh_executable(token: str) -> bool:
    return token == "ssh"


def _is_shell_assignment(token: dict[str, object]) -> bool:
    raw = str(token.get("raw", token.get("value", "")))
    return re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", raw) is not None


def _ssh_executable_index(words: list[dict[str, object]]) -> int | None:
    idx = 0
    while idx < len(words) and _is_shell_assignment(words[idx]):
        idx += 1
    if idx < len(words) and _is_ssh_executable(str(words[idx].get("value", ""))):
        return idx
    return None


def _is_single_quoted_word(token: dict[str, object]) -> bool:
    raw = str(token.get("raw", ""))
    return raw.startswith("'") and raw.endswith("'")


def _ssh_host_index(words: list[dict[str, object]], ssh_idx: int) -> int:
    """Return the index of the host argument (first non-option after ssh)."""
    idx = ssh_idx + 1
    while idx < len(words):
        value = str(words[idx].get("value", ""))
        if value == "--":
            idx += 1
            break
        if value.startswith("-") and value != "-":
            idx += 2 if _ssh_option_consumes_next(value) else 1
            continue
        break
    return idx


def _ssh_invocations(
    command: str,
) -> list[tuple[list[dict[str, object]], int, int, int | None, int]]:
    """Return SSH invocations as ``(words, ssh_idx, host_idx, remote_idx, extra)``.

    Examples:
        >>> [(i, h, r, e) for _, i, h, r, e in _ssh_invocations("ssh host")]
        [(0, 1, None, 0)]
        >>> [(i, h, r, e) for _, i, h, r, e in _ssh_invocations("ssh host 'pwd'")]
        [(0, 1, 2, 0)]
        >>> [(i, h, r, e) for _, i, h, r, e in _ssh_invocations('ssh host "pwd"')]
        [(0, 1, 2, 0)]
        >>> [(i, h, r, e) for _, i, h, r, e in _ssh_invocations("ssh host 'pwd' extra")]
        [(0, 1, 2, 1)]
        >>> [(i, h, r, e) for _, i, h, r, e in _ssh_invocations("cat x && ssh -p 22 host 'pwd'")]
        [(0, 3, 4, 0)]
        >>> _ssh_invocations("/tmp/ssh host 'pwd'")
        []
    """
    tokens = _shell_token_spans(command)
    invocations: list[tuple[list[dict[str, object]], int, int, int | None, int]] = []
    segment: list[dict[str, object]] = []

    def flush_segment() -> None:
        if not segment:
            return
        words = [tok for tok in segment if tok.get("type") == "word"]
        ssh_idx = _ssh_executable_index(words)
        if ssh_idx is None:
            return

        host_idx = _ssh_host_index(words, ssh_idx)
        remote_idx = host_idx + 1 if host_idx + 1 < len(words) else None
        remote_extra_argv_count = (
            max(0, len(words) - remote_idx - 1) if remote_idx is not None else 0
        )
        invocations.append(
            (words, ssh_idx, host_idx, remote_idx, remote_extra_argv_count)
        )

    for token in tokens:
        if token.get("type") == "op":
            flush_segment()
            segment = []
        else:
            segment.append(token)
    flush_segment()
    return invocations


def _ssh_remote_command_spans(command: str) -> list[tuple[int, int]]:
    """Return remote-command argv spans in SSH invocations.

    Only the supported single-quoted token after the destination host is treated
    as remote argv. Plain ``ssh host`` has no remote argv and returns no spans.

    Examples:
        >>> _ssh_remote_command_spans("ssh host 'ls /home/u/project'")
        [(9, 29)]
        >>> _ssh_remote_command_spans('ssh host "ls /home/u/project"')
        []
        >>> _ssh_remote_command_spans("cat /tmp/x && ssh host 'pwd'")
        [(23, 28)]
    """
    spans: list[tuple[int, int]] = []
    for words, ssh_idx, host_idx, remote_idx, _ in _ssh_invocations(command):
        # Mask the SSH executable path itself (e.g., /usr/bin/ssh) so
        # virtual path conversion doesn't rewrite it.
        spans.append(
            (
                int(words[ssh_idx]["start"]),
                int(words[ssh_idx]["end"]),
            )
        )

        if (
            host_idx < len(words)
            and remote_idx is not None
            and _is_single_quoted_word(words[remote_idx])
        ):
            spans.append(
                (
                    int(words[remote_idx]["start"]),
                    int(words[remote_idx]["end"]),
                )
            )
    return spans


def _mask_spans(
    command: str, spans: list[tuple[int, int]]
) -> tuple[str, dict[str, str]]:
    """Replace spans with placeholders and return the restoration map."""
    if not spans:
        return command, {}
    pieces: list[str] = []
    replacements: dict[str, str] = {}
    cursor = 0
    nonce = uuid.uuid4().hex
    for index, (start, end) in enumerate(sorted(spans)):
        if start < cursor:
            continue
        placeholder = f"__JW_SSH_REMOTE_{nonce}_{index}__"
        pieces.append(command[cursor:start])
        pieces.append(placeholder)
        replacements[placeholder] = command[start:end]
        cursor = end
    pieces.append(command[cursor:])
    return "".join(pieces), replacements


def _restore_spans(command: str, replacements: dict[str, str]) -> str:
    for placeholder, original in replacements.items():
        command = command.replace(placeholder, original)
    return command


def _mask_ssh_remote_commands(command: str) -> tuple[str, dict[str, str]]:
    """Mask supported SSH remote argv so local path logic can skip it.

    Examples:
        >>> _restore_spans(*_mask_ssh_remote_commands("ssh host 'pwd'"))
        "ssh host 'pwd'"
    """
    return _mask_spans(command, _ssh_remote_command_spans(command))


def _validate_ssh_remote_command_format(command: str) -> str | None:
    """Require SSH remote commands to be one single-quoted token after the host."""

    def error() -> str:
        return (
            "SSH remote commands must be passed as a single quoted argument, "
            "for example: ssh host 'cd /home/user/project && python train.py'."
        )

    for words, _, _, remote_idx, remote_extra_argv_count in _ssh_invocations(command):
        if remote_idx is None:
            continue
        if not _is_single_quoted_word(words[remote_idx]):
            return error()
        if remote_extra_argv_count:
            return error()
    return None


def _split_shell_commands(command: str) -> list[str]:
    """Split a compound shell command into individual base commands.

    Handles command-boundary shell operators tracked by ``_shell_token_spans``.
    Redirection operators are not boundaries; their operands are filenames, not
    commands.
    """
    command_boundaries = {"&&", "||", ";", "|", "&", "(", ")", "`"}
    base_commands: list[str] = []
    segment: list[str] = []

    def flush_segment() -> None:
        words = [token for token in segment if token]
        if words:
            base_commands.append(words[0])

    for token in _shell_token_spans(command):
        if token.get("type") == "op" and token.get("value") in command_boundaries:
            flush_segment()
            segment = []
        else:
            segment.append(str(token.get("value", "")))
    flush_segment()
    return base_commands


def _has_traversal_component(command: str) -> bool:
    """Check if command contains '..' as a path component (not substring)."""
    from pathlib import PurePosixPath

    for token in command.split():
        if ".." in PurePosixPath(token).parts:
            return True
    return False


def _collect_executable_positions(command: str) -> set[int]:
    """Return the string offsets of executable tokens (first token per segment).

    These are command names/paths that appear in executable position (e.g.
    ``/usr/bin/python`` in ``/usr/bin/python script.py``) and should not be
    treated as dangerous operand paths.  Also covers the argument position
    right after ``pip install`` / ``pip3 install`` (package path).
    """
    offsets: set[int] = set()
    for segment in re.split(r"\s*(?:&&|\|\||;)\s*", command):
        for pipe_seg in segment.split("|"):
            pipe_seg_stripped = pipe_seg.strip()
            if not pipe_seg_stripped:
                continue
            # Offset of this pipe segment within *command*
            seg_start = command.find(pipe_seg_stripped)
            try:
                tokens = shlex.split(pipe_seg_stripped)
            except ValueError:
                tokens = pipe_seg_stripped.split()
            if not tokens:
                continue
            # First token is the executable itself — mark its offset
            offsets.add(seg_start)
            # pip install <path> — mark the install-target token
            if (
                len(tokens) >= 3
                and tokens[0] in ("pip", "pip3")
                and tokens[1] == "install"
            ):
                # Find position of the 3rd token (the package arg) onwards
                rest = pipe_seg_stripped
                for t in tokens[:2]:
                    idx = rest.find(t)
                    rest = rest[idx + len(t) :]
                pkg_offset = seg_start + (len(pipe_seg_stripped) - len(rest.lstrip()))
                offsets.add(pkg_offset)
    return offsets


def _is_under_allowed_prefix(path: str, allow_prefixes: tuple[str, ...]) -> bool:
    """True if *path* equals a prefix or is a strict descendant.

    Boundary-aware: ``str.startswith`` alone would let ``/A/skills_evil``
    match the prefix ``/A/skills`` — anchoring on ``/`` blocks neighbour
    directories that merely share a name prefix.
    """
    for prefix in allow_prefixes:
        normalized = prefix.rstrip("/")
        # Skip empty/root prefixes: they'd reduce the check to startswith("/")
        # and admit every absolute path, silently disabling the allowlist.
        if not normalized:
            continue
        if path == normalized or path.startswith(normalized + "/"):
            return True
    return False


def _allowed_prefix_starts_at(
    command: str,
    offset: int,
    allow_prefixes: tuple[str, ...],
) -> bool:
    """Return whether a trusted absolute prefix starts at ``offset``.

    The fallback path regex intentionally stops at whitespace, so a trusted
    mount such as ``/tmp/project shared`` would otherwise be misread as the
    forbidden path ``/tmp/project``. Match the original command text before
    applying that lossy regex result, while retaining a strict path/token
    boundary so neighbours such as ``project shared_evil`` are not admitted.
    """
    token_boundaries = frozenset(" \t\r\n'\";|&<>)}]")
    for prefix in allow_prefixes:
        normalized = prefix.rstrip("/")
        if not normalized or not command.startswith(normalized, offset):
            continue
        end = offset + len(normalized)
        if end == len(command):
            return True
        following = command[end]
        if following == "/" or following in token_boundaries:
            return True
    return False


def _extract_all_paths(
    command: str,
    allow_prefixes: tuple[str, ...] = (),
) -> list[str]:
    """Extract potential file paths from a command, including inside quoted strings.

    Scans both shell tokens and string literals (single/double quoted) to find
    paths that start with system prefixes like /Users/, /etc/, /tmp/, etc.
    Skips paths in executable position (command name) and pip install targets.

    Paths matched by ``allow_prefixes`` (via ``_is_under_allowed_prefix``)
    are dropped.
    """
    exe_offsets = _collect_executable_positions(command)
    paths: list[str] = []
    # Pattern: match absolute paths starting with / followed by word chars, dots,
    # dashes, slashes. Looks inside quotes and unquoted tokens alike.
    # Excludes URL-like patterns (preceded by ://)
    path_re = re.compile(
        r"(?<![:=/.\w])"  # not preceded by :, =, /, ., or word char (avoid URLs, env vars, ./paths)
        r"(/(?:Users|home|tmp|var|etc|opt|usr|bin|sbin|dev|proc|sys|root)"
        r'(?:/[^\s\'",;|&<>)}\]]*)?)'  # rest of the path
    )
    for m in path_re.finditer(command):
        # Skip paths that land at an executable-position offset
        if m.start(1) in exe_offsets:
            continue
        extracted = m.group(1)
        if _is_safe_shell_device_path(extracted):
            continue
        if _allowed_prefix_starts_at(command, m.start(1), allow_prefixes):
            continue
        if _is_under_allowed_prefix(extracted, allow_prefixes):
            continue
        paths.append(extracted)
    return paths


def validate_command(
    command: str,
    allow_prefixes: tuple[str, ...] = (),
    *,
    dangerous: bool = False,
) -> str | None:
    """
    Validate a shell command for safety.

    Args:
        command: Shell command string.
        allow_prefixes: Absolute path prefixes exempt from the system-path
            block list (matching rules in ``_is_under_allowed_prefix``).
        dangerous: When True (real-filesystem mode), skip the path-confinement
            checks (``..`` traversal, ``~/``/``cd /`` patterns, absolute system
            paths). Privileged commands (:data:`BLOCKED_COMMANDS`) and
            catastrophic patterns (:data:`_DESTRUCTIVE_PATTERNS`) are still
            enforced.

    Returns:
        None if command is safe, error message string if blocked.
    """
    # Path-confinement checks — skipped in dangerous mode.
    if not dangerous:
        # Check for '..' path traversal as a path component
        if _has_traversal_component(command):
            return (
                "Command blocked: contains '..' path traversal. "
                "All commands must operate within the workspace directory. "
                "Use relative paths (e.g., './file.py') instead."
            )

        for pattern in _PATH_PATTERNS:
            if re.search(pattern, command):
                return (
                    f"Command blocked: contains forbidden pattern '{pattern}'. "
                    f"All commands must operate within the workspace directory. "
                    f"Use relative paths (e.g., './file.py') instead."
                )

    # Catastrophic patterns (e.g. `rm -rf /`) — always enforced.
    for pattern in _DESTRUCTIVE_PATTERNS:
        if re.search(pattern, command):
            return (
                f"Command blocked: contains forbidden pattern '{pattern}'. "
                f"All commands must operate within the workspace directory. "
                f"Use relative paths (e.g., './file.py') instead."
            )

    # Check for dangerous commands (pipeline-aware) — always enforced.
    for base_cmd in _split_shell_commands(command):
        if base_cmd in BLOCKED_COMMANDS:
            return (
                f"Command blocked: '{base_cmd}' is not allowed in sandbox mode. "
                f"Only standard development commands are permitted."
            )

    # Absolute-system-path check — skipped in dangerous mode.
    # Catches attacks like: python -c "os.remove('/Users/foo/file')"
    if not dangerous:
        escaped_paths = _extract_all_paths(command, allow_prefixes=allow_prefixes)
        if escaped_paths:
            path_sample = escaped_paths[0]
            return (
                f"Command blocked: contains absolute system path '{path_sample}'. "
                f"All file operations must use relative paths within the workspace. "
                f"Use relative paths (e.g., './file.py') instead."
            )

    return None


def _subpath_under_mount(token: str, mount: str) -> str | None:
    """Return the subpath of *token* under *mount*, or ``None`` if not under it.

    Bare ``mount`` and ``mount + "/"`` both return ``""`` so the caller can
    join uniformly (``Path(tier) / ""`` is the tier itself).
    """
    if token == mount or token == mount + "/":
        return ""
    prefix = mount + "/"
    if token.startswith(prefix):
        return token[len(prefix) :]
    return None


def _skills_tier_paths() -> tuple[Path, Path | None, Path]:
    """``(USER, GLOBAL or None, BUILTIN)`` — the tier priority chain that
    ``MergedSkillsBackend._backends()`` honors. Single source of truth so
    the resolver and the backend can't silently drift out of order.
    """
    return (paths.USER_SKILLS_DIR, paths.GLOBAL_SKILLS_DIR, _BUILTIN_SKILLS_DIR)


def _builtin_skill_roots(root: Path | None = None) -> tuple[Path, ...]:
    """Return flat built-in skill roots for legacy and bundle layouts."""
    builtin_root = Path(root or _BUILTIN_SKILLS_DIR)
    bundle_roots = tuple(
        sorted(
            (path for path in builtin_root.glob("*/skills") if path.is_dir()),
            key=lambda path: str(path),
        )
    )
    return bundle_roots or (builtin_root,)


# Resolve the packaged bundle layout once at module import. Graph modules are
# imported on LangGraph's worker thread; task-scoped backend factories may run
# later on the ASGI event loop and must not call scandir there.
_BUILTIN_SKILL_ROOTS = _builtin_skill_roots()


def _is_windows() -> bool:
    return sys.platform == "win32"


def _cmd_quote(s: str) -> str:
    """Quote *s* for cmd.exe using double-quote wrapping.

    cmd.exe strips outer double quotes; content between them is taken
    literally. Backslashes are not escape chars inside double quotes, so
    Windows paths pass through unchanged. Embedded ``"`` is escaped as
    ``\"``; bare paths with no shell-special chars need no quoting at all.

    .. note::

       ``%VAR%`` expansion is **not** neutralised here.  Variable expansion
       happens before quote processing in cmd.exe, and ``%%`` collapsing
       only occurs inside ``.bat``/``.cmd`` files — not via ``cmd /c``.
       This is acceptable because virtual-mount paths (skills, memories)
       should never contain percent signs in practice.

    Mirrors the role of :func:`shlex.quote` for the Windows shell so the
    sandbox command can pass a single token through :func:`subprocess.run`
    with ``shell=True`` (which on Windows invokes cmd.exe, not /bin/sh).
    """
    if not s:
        return '""'
    if not any(c in s for c in ' \t\n"&|<>^()'):
        return s
    return '"' + s.replace('"', '\\"') + '"'


def _platform_quote(s: str) -> str:
    """Quote *s* for the host's default shell.

    On POSIX, delegates to :func:`shlex.quote` (single-quote wrapping).
    On Windows, uses double-quote wrapping compatible with cmd.exe —
    see :func:`_cmd_quote`. The platform check is read at call time, so
    tests can swap it via ``monkeypatch.setattr(backends, "_is_windows", ...)``
    without mutating :mod:`sys` module state.
    """
    if _is_windows():
        return _cmd_quote(s)
    return shlex.quote(s)


_WINDOWS_MKDIR_PARENTS_RE = re.compile(
    r"(?i)(?P<prefix>(?:^|&&|\|\||[;|&()`])\s*)"
    r"(?P<command>mkdir)\s+"
    r"(?:-p|--parents)(?P<space>\s+)"
)


def _normalize_windows_shell_command(command: str) -> str:
    """Translate supported POSIX command flags for the local Windows shell.

    ``LocalShellBackend`` executes through ``cmd.exe`` on Windows. The model
    commonly emits ``mkdir -p`` for virtual workspace directories; ``cmd.exe``
    already creates parent directories and treats ``-p`` as a path, so remove
    that flag only when ``mkdir`` starts a shell command segment.

    SSH remote command arguments are masked before this helper runs. Requiring
    a command boundary also avoids rewriting quoted prose such as
    ``echo "mkdir -p ./example"``.
    """
    if not _is_windows():
        return command
    return _WINDOWS_MKDIR_PARENTS_RE.sub(
        lambda match: (
            f"{match.group('prefix')}{match.group('command')}{match.group('space')}"
        ),
        command,
    )


def _resolve_virtual_mount_path(
    token: str,
    virtual_mounts: Mapping[str, Path] | None = None,
) -> str | None:
    """Resolve a virtual mount token to a shell-safe token, or ``None`` when
    *token* is not a registered virtual mount.

    Task-scoped read-only mounts such as ``/project/...`` are resolved first.

    For ``/skills/...``: walks ``_skills_tier_paths()`` priority (USER →
    GLOBAL → BUILTIN), returning :func:`_platform_quote` of the first tier
    where the path exists. On miss, returns a workspace-relative
    ``./skills/<rel>`` form — agent typed a virtual path, so the shell error
    should reference a location they recognise (`USER_SKILLS_DIR` defaults to
    ``WORKSPACE_ROOT / "skills"``, which is also where ``MergedSkillsBackend``
    would write a new skill).

    For ``/memories/...``: single tier (``paths.MEMORIES_DIR``), always
    absolute and :func:`_platform_quote`-wrapped. Memories live outside the
    workspace, so a relative form would point at an unrelated location.
    """
    for mount, root in (virtual_mounts or {}).items():
        normalized_mount = "/" + mount.strip("/")
        rel = _subpath_under_mount(token, normalized_mount)
        if rel is not None:
            return _platform_quote(str(root / rel))
        root_text = str(root).rstrip("/")
        if token == root_text or token.startswith(root_text + "/"):
            return _platform_quote(token)

    rel = _subpath_under_mount(token, "/skills")
    if rel is not None:
        user_tier, global_tier, builtin_tier = _skills_tier_paths()
        direct_tiers = (user_tier, global_tier)
        for tier in direct_tiers:
            if tier is None:
                continue
            candidate = Path(tier) / rel
            if candidate.exists():
                return _platform_quote(str(candidate))
        for tier in _builtin_skill_roots(builtin_tier):
            candidate = tier / rel
            if candidate.exists():
                return _platform_quote(str(candidate))
        return _platform_quote("./skills/" + rel if rel else "./skills")

    rel = _subpath_under_mount(token, "/memories")
    if rel is not None:
        return _platform_quote(str(Path(paths.MEMORIES_DIR) / rel))

    return None


def _guard_bare_absolute(result: str | None) -> str | None:
    """If *result* is a bare absolute path (no surrounding quotes),
    single-quote it so the post-process regex won't re-rewrite it."""
    if result and result.startswith("/") and result == result.strip("'\""):
        return "'" + result + "'"
    return result


_QUOTED_VIRTUAL_PATH_TOKEN = re.compile(
    r"(?P<prefix>^|\s)"
    r"(?P<path>/(?:work|inputs|outputs|deliverables|receipts|skills|memories|project)"
    r"(?:/[^\s'\";|&<>)]*)?)"
    r"(?=$|\s)",
    re.IGNORECASE,
)


def _rewrite_quoted_path(
    path: str,
    workspace_name: str | None,
    virtual_mounts: Mapping[str, Path] | None = None,
) -> str | None:
    """Return the shell-quoted replacement for *path* (the decoded
    content of a quoted ``"..."`` or ``'...'`` argument),
    or ``None`` if no rewrite applies.
    """
    if not path or "://" in path[max(0, len(path) - 10) :]:
        return None
    if not path.startswith("/"):
        rewritten = _QUOTED_VIRTUAL_PATH_TOKEN.sub(
            lambda match: (
                f"{match.group('prefix')}"
                f"{_inline_virtual_path(match.group('path'), virtual_mounts)}"
            ),
            path,
        )
        return _platform_quote(rewritten) if rewritten != path else None
    if _is_safe_shell_device_path(path):
        return None

    resolved = _resolve_virtual_mount_path(path, virtual_mounts)
    if resolved is not None:
        return _guard_bare_absolute(resolved)  # already shlex.quoted

    # Fix hallucinated system absolute paths that reference the workspace.
    if workspace_name:
        for prefix in _SYSTEM_PATH_PREFIXES:
            if path.startswith(prefix):
                marker = f"/{workspace_name}/"
                idx = path.rfind(marker)
                if idx != -1:
                    relative = path[idx + len(marker) :]
                    return _guard_bare_absolute(
                        shlex.quote("./" + relative if relative else ".")
                    )
                if path.endswith(f"/{workspace_name}"):
                    return _guard_bare_absolute(shlex.quote("."))
                break

    return None


_INLINE_CODE_VIRTUAL_LITERAL = re.compile(
    r"(?P<quote>['\"])(?P<path>/(?:work|inputs|outputs|deliverables|receipts|skills|memories|project)"
    r"(?:/[^'\"\r\n]*)?)(?P=quote)",
    re.IGNORECASE,
)


def _parse_shell(command: str) -> tuple[bytes, Node]:
    """Parse *command* with the maintained tree-sitter Bash grammar."""
    source = command.encode("utf-8")
    return source, Parser(_BASH_LANGUAGE).parse(source).root_node


def _node_text(source: bytes, node: Node) -> str:
    return source[node.start_byte : node.end_byte].decode("utf-8")


def _decoded_shell_word(source: bytes, node: Node) -> str | None:
    """Decode one complete shell word without evaluating expansions."""
    raw = _node_text(source, node)
    try:
        values = shlex.split(raw)
    except ValueError:
        return None
    return values[0] if len(values) == 1 else None


def _apply_byte_replacements(
    source: bytes,
    replacements: list[tuple[int, int, str]],
) -> str:
    """Splice non-overlapping tree-sitter byte ranges into UTF-8 source."""
    for start, end, replacement in sorted(replacements, reverse=True):
        source = source[:start] + replacement.encode("utf-8") + source[end:]
    return source.decode("utf-8")


def _walk_nodes(root: Node):
    """Yield a tree-sitter node and all descendants depth-first."""
    yield root
    for child in root.children:
        yield from _walk_nodes(child)


def _inline_code_executable_flag(executable: str) -> str | None:
    """Return the inline-source flag for a supported interpreter."""
    name = posixpath.basename(executable).casefold()
    if re.fullmatch(r"python(?:\d+(?:\.\d+)*)?", name):
        return "-c"
    if name in {"node", "ruby", "perl"}:
        return "-e"
    return None


def _windows_source_command_error(command: str) -> str | None:
    """Reject source forms cmd.exe can silently truncate instead of executing."""
    if not _is_windows():
        return None
    source, root = _parse_shell(command)
    for node in _walk_nodes(root):
        if node.type.startswith("heredoc"):
            return (
                "[WINDOWS SHELL FORMAT] Bash heredocs are not executable by cmd.exe. "
                "Use write_file to save the complete script under /work, then execute "
                "python work/script.py (or the appropriate interpreter). "
                "No command was executed."
            )
        if node.type != "command":
            continue
        name_node = node.child_by_field_name("name")
        if name_node is None:
            continue
        name = _decoded_shell_word(source, name_node) or _node_text(source, name_node)
        flag = _inline_code_executable_flag(
            name.replace("\\", "/").removesuffix(".exe")
        )
        if flag is None:
            continue
        arguments = list(node.children_by_field_name("argument"))
        for index, argument in enumerate(arguments[:-1]):
            if _decoded_shell_word(source, argument) == flag:
                text = _node_text(source, arguments[index + 1])
                if "\n" in text or "\r" in text:
                    return (
                        "[WINDOWS SHELL FORMAT] Multiline inline interpreter source "
                        "can return exit code 0 without running the intended body in "
                        "cmd.exe. Use write_file to save the full script under /work, "
                        "then execute the script file. No command was executed."
                    )
                break
    return None


def _inline_virtual_path(
    path: str,
    virtual_mounts: Mapping[str, Path] | None = None,
) -> str:
    """Resolve a virtual path for use inside source executed from workspace cwd."""
    resolved = _resolve_virtual_mount_path(path, virtual_mounts)
    if resolved is None:
        return "." + path
    if _is_windows():
        return resolved.strip('"')
    try:
        tokens = shlex.split(resolved)
    except ValueError:
        return resolved.strip("'\"")
    return tokens[0] if len(tokens) == 1 else resolved.strip("'\"")


def _rewrite_inline_code_virtual_paths(
    command: str,
    virtual_mounts: Mapping[str, Path] | None = None,
) -> str:
    """Rewrite virtual path literals inside ``python -c``-style source.

    Shell-level conversion intentionally treats a quoted argument as opaque.
    For inline interpreters, however, that argument is source code and virtual
    path literals inside it must resolve relative to the task workspace (or to
    the registered skills/memories mounts) just like ordinary shell arguments.
    """
    source, root = _parse_shell(command)
    replacements: list[tuple[int, int, str]] = []

    for node in _walk_nodes(root):
        if node.type != "command":
            continue
        name_node = node.child_by_field_name("name")
        if name_node is None:
            continue
        flag = _inline_code_executable_flag(_node_text(source, name_node))
        if flag is None:
            continue
        arguments = list(node.children_by_field_name("argument"))
        for index, argument in enumerate(arguments[:-1]):
            if _decoded_shell_word(source, argument) != flag:
                continue
            source_node = arguments[index + 1]
            inline_source = _decoded_shell_word(source, source_node)
            if inline_source is None:
                break
            rewritten = _INLINE_CODE_VIRTUAL_LITERAL.sub(
                lambda match: (
                    f"{match.group('quote')}"
                    f"{_inline_virtual_path(match.group('path'), virtual_mounts)}"
                    f"{match.group('quote')}"
                ),
                inline_source,
            )
            if rewritten != inline_source:
                replacements.append(
                    (
                        source_node.start_byte,
                        source_node.end_byte,
                        _platform_quote(rewritten),
                    )
                )
            break

    return _apply_byte_replacements(source, replacements)


def _rewrite_unquoted_path(
    path: str,
    workspace_name: str | None,
    virtual_mounts: Mapping[str, Path] | None = None,
) -> str | None:
    """Return a shell-level path replacement, never source-code text."""
    if not path.startswith("/") or "://" in path:
        return None
    if _is_safe_shell_device_path(path):
        return None

    resolved = _resolve_virtual_mount_path(path, virtual_mounts)
    if resolved is not None:
        return resolved

    if workspace_name:
        for prefix in _SYSTEM_PATH_PREFIXES:
            if path.startswith(prefix):
                marker = f"/{workspace_name}/"
                idx = path.rfind(marker)
                if idx != -1:
                    relative = path[idx + len(marker) :]
                    return "./" + relative if relative else "."
                if path.endswith(f"/{workspace_name}"):
                    return "."
                break

    return "." if path == "/" else "." + path


def _rewrite_shell_path_arguments(
    command: str,
    workspace_name: str | None,
    virtual_mounts: Mapping[str, Path] | None = None,
) -> str:
    """Rewrite only Bash AST nodes that are command or redirect arguments.

    In particular, ``heredoc_body`` and quoted interpreter source are not
    arguments to be searched with a path regex. This is the boundary that
    prevents division operators and source literals from being corrupted.
    """
    source, root = _parse_shell(command)
    candidates: dict[tuple[int, int], Node] = {}

    for node in _walk_nodes(root):
        if node.type == "command":
            name = node.child_by_field_name("name")
            if name is not None:
                candidates[(name.start_byte, name.end_byte)] = name
            for argument in node.children_by_field_name("argument"):
                candidates[(argument.start_byte, argument.end_byte)] = argument
        elif node.type == "file_redirect":
            destination = node.child_by_field_name("destination")
            if destination is not None:
                candidates[(destination.start_byte, destination.end_byte)] = destination

    replacements: list[tuple[int, int, str]] = []
    for candidate in candidates.values():
        raw = _node_text(source, candidate)
        if candidate.type in {"string", "raw_string", "ansi_c_string"}:
            decoded = _decoded_shell_word(source, candidate)
            replacement = (
                _rewrite_quoted_path(
                    decoded,
                    workspace_name,
                    virtual_mounts,
                )
                if decoded is not None
                else None
            )
        else:
            replacement = _rewrite_unquoted_path(
                raw,
                workspace_name,
                virtual_mounts,
            )
        if replacement is not None and replacement != raw:
            replacements.append((candidate.start_byte, candidate.end_byte, replacement))

    return _apply_byte_replacements(source, replacements)


def _rewrite_ssh_remote_virtual_paths(
    command: str,
    workspace_name: str | None,
) -> str:
    """Preserve the direct helper's legacy handling of quoted SSH commands.

    Production execution masks SSH remote commands before local path
    conversion. The public conversion helper historically rewrote them, so
    retain that behavior without scanning arbitrary quoted strings.
    """
    replacements: list[tuple[int, int, str]] = []
    for words, _, _, remote_idx, _ in _ssh_invocations(command):
        if remote_idx is None:
            continue
        remote = words[remote_idx]
        rewritten = _rewrite_shell_path_arguments(
            str(remote.get("value", "")),
            workspace_name,
        )
        if rewritten != remote.get("value"):
            replacements.append(
                (
                    int(remote["start"]),
                    int(remote["end"]),
                    shlex.quote(rewritten),
                )
            )
    for start, end, replacement in sorted(replacements, reverse=True):
        command = command[:start] + replacement + command[end:]
    return command


def convert_virtual_paths_in_command(
    command: str,
    workspace_name: str | None = None,
    virtual_mounts: Mapping[str, Path] | None = None,
) -> str:
    """Convert virtual paths (starting with ``/``) in commands to relative paths.

    Also auto-corrects hallucinated system absolute paths that reference the
    workspace directory (e.g. ``/Users/.../myproject/file.py`` → ``./file.py``).

    Bash syntax is parsed before rewriting, so only command arguments and
    redirect destinations are considered. Heredoc bodies, inline source, and
    other language text remain opaque. Quoted registered mounts and
    workspace-prefixed system paths are still resolved as a single shell token.
    """
    command = _rewrite_inline_code_virtual_paths(command, virtual_mounts)
    command = _rewrite_ssh_remote_virtual_paths(command, workspace_name)
    return _rewrite_shell_path_arguments(
        command,
        workspace_name,
        virtual_mounts,
    )


def _structured_artifact_snapshot(
    root: Path,
) -> dict[str, tuple[int, int, str | None]]:
    """Return content-aware change signatures for structured files below *root*.

    Size and mtime alone miss same-size rewrites on filesystems with coarse
    timestamp resolution. Bounded files are therefore hashed in the snapshot;
    large files retain the cheap metadata signature and are hashed only when
    they are later emitted in a manifest.
    """

    snapshot: dict[str, tuple[int, int, str | None]] = {}
    if not root.is_dir():
        return snapshot

    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(
            name
            for name in dirnames
            if name not in _ARTIFACT_SCAN_SKIP_DIRS
            and not (Path(dirpath) / name).is_symlink()
        )
        for filename in sorted(filenames):
            path = Path(dirpath) / filename
            if path.suffix.casefold() not in _STRUCTURED_ARTIFACT_MEDIA_TYPES:
                continue
            try:
                if path.is_symlink() or not path.is_file():
                    continue
                stat = path.stat()
                relative = path.relative_to(root).as_posix()
            except OSError:
                continue
            snapshot[relative] = (
                stat.st_mtime_ns,
                stat.st_size,
                _sha256_file(path, stat.st_size),
            )
    return snapshot


def _sha256_file(path: Path, size: int) -> str | None:
    """Hash bounded artifacts so later computations can name exact inputs."""
    if size > _ARTIFACT_HASH_MAX_BYTES:
        return None
    digest = hashlib.sha256()
    try:
        with path.open("rb") as file:
            for chunk in iter(lambda: file.read(1024 * 1024), b""):
                digest.update(chunk)
    except OSError:
        return None
    return digest.hexdigest()


def _structured_artifact_manifest(
    root: Path,
    before: dict[str, tuple[int, int, str | None]],
    after: dict[str, tuple[int, int, str | None]],
) -> str | None:
    """Render a bounded, machine-readable manifest for changed data artifacts."""

    def content_changed(relative: str, signature: tuple[int, int, str | None]) -> bool:
        previous = before.get(relative)
        if previous is None:
            return True
        # Context preparation can rewrite identical JSON while a shell tool is
        # running. A timestamp change is not a new data artifact when both
        # bounded snapshots have the same content hash and byte count.
        if previous[2] is not None and signature[2] is not None:
            return previous[1:] != signature[1:]
        return previous != signature

    changed = [
        relative
        for relative, signature in after.items()
        if content_changed(relative, signature)
    ]
    if not changed:
        return None

    files: list[dict[str, object]] = []
    for relative in sorted(changed)[:_ARTIFACT_MANIFEST_MAX_FILES]:
        _, size, content_sha256 = after[relative]
        path = root / relative
        item: dict[str, object] = {
            "path": "/" + relative,
            "change": "created" if relative not in before else "modified",
            "media_type": _STRUCTURED_ARTIFACT_MEDIA_TYPES[path.suffix.casefold()],
            "bytes": size,
        }
        sha256 = content_sha256 or _sha256_file(path, size)
        if sha256 is not None:
            item["sha256"] = sha256
        files.append(item)

    payload: dict[str, object] = {"version": 1, "files": files}
    if len(changed) > len(files):
        payload["omitted_file_count"] = len(changed) - len(files)
    encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    return (
        "<artifact_manifest>\n"
        f"{encoded}\n"
        "</artifact_manifest>\n"
        "Downstream code must read these artifact paths directly; do not "
        "transcribe their rows or numeric values into source code."
    )


class ReadOnlyFilesystemBackend(FilesystemBackend):
    """
    Read-only filesystem backend.

    Allows read, ls, grep, glob operations but blocks write, edit, and upload.
    Used for skills directory — agent can read skill definitions but cannot
    modify them.
    """

    def write(self, file_path: str, content: str) -> WriteResult:
        return WriteResult(
            error="This directory is read-only. Write operations are not permitted here."
        )

    def edit(
        self,
        file_path: str,
        old_string: str,
        new_string: str,
        replace_all: bool = False,
    ) -> EditResult:
        return EditResult(
            error="This directory is read-only. Edit operations are not permitted here."
        )

    def upload_files(self, files: list[tuple[str, bytes]]) -> list[FileUploadResponse]:
        return [
            FileUploadResponse(
                path=file_path,
                error="This directory is read-only. Upload operations are not permitted here.",
            )
            for file_path, _ in files
        ]


class MemoryFilesystemBackend(FilesystemBackend):
    """Filesystem backend for memory files with structured-write enforcement.

    Agents may read memory files and edit existing profile notes, but raw file
    creation is blocked so observations are recorded through memory tools.
    """

    _RAW_WRITE_ERROR = (
        "Raw writes to /memories are blocked. Edit existing "
        "/memories/profile/... files or use memory tools."
    )
    _RAW_EDIT_ERROR = (
        "Raw edits under /memories are limited to existing "
        "/memories/profile/... files. Use memory tools for observations."
    )

    @staticmethod
    def _is_profile_path(file_path: str) -> bool:
        normalized = posixpath.normpath("/" + file_path.strip().lstrip("/"))
        return normalized == "/profile" or normalized.startswith("/profile/")

    def write(self, file_path: str, content: str) -> WriteResult:
        return WriteResult(error=self._RAW_WRITE_ERROR)

    def edit(
        self,
        file_path: str,
        old_string: str,
        new_string: str,
        replace_all: bool = False,
    ) -> EditResult:
        if not self._is_profile_path(file_path):
            return EditResult(error=self._RAW_EDIT_ERROR)
        return super().edit(file_path, old_string, new_string, replace_all)

    def upload_files(self, files: list[tuple[str, bytes]]) -> list[FileUploadResponse]:
        return [
            FileUploadResponse(path=file_path, error=self._RAW_WRITE_ERROR)
            for file_path, _ in files
        ]


def build_memory_agent_backend(
    *,
    workspace_dir: str | Path,
    memory_dir: str | Path,
):
    """Build the standard memory-agent backend with guarded `/memories/` routing."""
    from deepagents.backends import CompositeBackend

    return CompositeBackend(
        default=FilesystemBackend(root_dir=str(workspace_dir), virtual_mode=True),
        routes={
            "/memories/": MemoryFilesystemBackend(
                root_dir=str(memory_dir),
                virtual_mode=True,
            )
        },
    )


def build_memory_worker_backend(
    *,
    workspace_dir: str | Path,
    memory_dir: str | Path,
):
    """Build the memory-worker backend.

    Workers may update profile memory through /memories/profile/... and write
    observations through structured tools. The workspace itself is read-only.
    """
    from deepagents.backends import CompositeBackend

    return CompositeBackend(
        default=ReadOnlyFilesystemBackend(
            root_dir=str(workspace_dir),
            virtual_mode=True,
        ),
        routes={
            "/memories/": MemoryFilesystemBackend(
                root_dir=str(memory_dir),
                virtual_mode=True,
            )
        },
    )


def build_autoskill_agent_backend(
    *,
    memory_dir: str | Path,
    proposals_dir: str | Path,
    sandbox_timeout: int = 300,
):
    """Build the AutoSkills backend.

    AutoSkills has a different security model from ordinary memory
    maintenance: it can read memories and installed skills, write proposal
    folders, and run shell validation from the proposal root.
    """
    from deepagents.backends import CompositeBackend

    return CompositeBackend(
        default=AutoskillProposalSandboxBackend(
            root_dir=str(proposals_dir),
            timeout=sandbox_timeout,
        ),
        routes={
            "/memories/": ReadOnlyFilesystemBackend(
                root_dir=str(memory_dir),
                virtual_mode=True,
            ),
            "/skills/": MergedSkillsBackend(
                primary_dir=str(paths.USER_SKILLS_DIR),
                global_dir=str(paths.GLOBAL_SKILLS_DIR),
                secondary_dir=str(_BUILTIN_SKILLS_DIR),
                secondary_roots=tuple(str(path) for path in _BUILTIN_SKILL_ROOTS),
                writable_primary=False,
            ),
            "/autoskill-proposals/": FilesystemBackend(
                root_dir=str(proposals_dir),
                virtual_mode=True,
            ),
        },
    )


class MergedSkillsBackend(BackendProtocol):
    """Skills backend that merges up to three skill directories.

    Priority (high → low):
    1. primary   — workspace/skills/  (project-local, writable)
    2. global    — ~/.jw/skills/  (user global, read-only)
    3. secondary — built-in bundle ``*/skills/`` roots (PyPI, read-only)

    Higher-priority skills override lower-priority skills with the same name.
    All directories share the same virtual path namespace (/skills/).
    Only the workspace tier (primary) allows write and edit operations.
    """

    def __init__(
        self,
        primary_dir: str,
        secondary_dir: str,
        global_dir: str | None = None,
        writable_primary: bool = True,
        secondary_roots: tuple[str, ...] | None = None,
    ):
        primary_backend = (
            FilesystemBackend if writable_primary else ReadOnlyFilesystemBackend
        )
        self._primary = primary_backend(root_dir=primary_dir, virtual_mode=True)
        self._global = (
            ReadOnlyFilesystemBackend(root_dir=global_dir, virtual_mode=True)
            if global_dir
            else None
        )
        roots = (
            tuple(Path(path) for path in secondary_roots)
            if secondary_roots is not None
            else _builtin_skill_roots(Path(secondary_dir))
        )
        self._secondaries = tuple(
            ReadOnlyFilesystemBackend(root_dir=str(root), virtual_mode=True)
            for root in roots
        )

    def _backends(self):
        """Yield backends in priority order: primary → global → secondary."""
        yield self._primary
        if self._global:
            yield self._global
        yield from self._secondaries

    # -- read: try each tier in priority order --

    def read(self, file_path: str, offset: int = 0, limit: int = 2000) -> str:
        for backend in list(self._backends())[:-1]:
            try:
                result = backend.read(file_path, offset, limit)
                if hasattr(result, "error"):
                    if result.error is None:
                        return result
                elif not str(result).startswith("Error:"):
                    return result
            except (ValueError, FileNotFoundError, OSError):
                pass
        backends = list(self._backends())
        if not backends:
            return "Error: skill backend is unavailable"
        return backends[-1].read(file_path, offset, limit)

    # -- ls: merge all tiers, higher priority wins on name conflicts --

    def ls(self, path: str = "/") -> LsResult:
        merged: dict = {}
        for backend in reversed(list(self._backends())):
            result = backend.ls(path)
            for item in result.entries or []:
                merged[item["path"]] = item
        return LsResult(entries=sorted(merged.values(), key=lambda x: x["path"]))

    # -- grep: search all tiers --

    def grep(
        self, pattern: str, path: str | None = None, glob: str | None = None
    ) -> GrepResult:
        matches = []
        for backend in self._backends():
            try:
                result = backend.grep(pattern, path, glob)
                matches.extend(result.matches or [])
            except OSError:
                logger.warning(
                    "grep backend is unavailable: %s",
                    type(backend).__name__,
                    exc_info=True,
                )
        return GrepResult(matches=matches)

    # -- glob: merge all tiers, higher priority wins on name conflicts --

    def glob(self, pattern: str, path: str = "/") -> GlobResult:
        merged: dict = {}
        for backend in reversed(list(self._backends())):
            try:
                result = backend.glob(pattern, path)
                for item in result.matches or []:
                    merged[item["path"]] = item
            except OSError:
                logger.warning(
                    "glob backend is unavailable: %s",
                    type(backend).__name__,
                    exc_info=True,
                )
        return GlobResult(matches=sorted(merged.values(), key=lambda x: x["path"]))

    # -- write / edit: only workspace/skills/ (primary) is writable --

    def write(self, file_path: str, content: str) -> WriteResult:
        return self._primary.write(file_path, content)

    def edit(
        self,
        file_path: str,
        old_string: str,
        new_string: str,
        replace_all: bool = False,
    ) -> EditResult:
        return self._primary.edit(file_path, old_string, new_string, replace_all)

    # -- download / upload --

    def download_files(self, paths: list[str]) -> list[FileDownloadResponse]:
        """Download files, trying each tier in priority order."""
        backends = list(self._backends())
        responses: list[FileDownloadResponse] = []
        for path in paths:
            resp = backends[-1].download_files([path])[0]
            for backend in backends[:-1]:
                candidate = backend.download_files([path])[0]
                if candidate.error is None:
                    resp = candidate
                    break
            responses.append(resp)
        return responses

    def upload_files(self, files: list[tuple[str, bytes]]) -> list[FileUploadResponse]:
        return self._primary.upload_files(files)


# ---------------------------------------------------------------------------
# Per-agent skill allowlist view
# ---------------------------------------------------------------------------

#: Virtual root that every skill directory is mounted under.
SKILLS_VIRTUAL_ROOT = "/skills"


def normalize_skills_virtual_path(path: str) -> str:
    """Return ``path`` as a ``/``-anchored, slash-collapsed virtual path."""
    if not path:
        return "/"
    return "/" + str(path).strip("/")


def is_skills_root_path(path: str) -> bool:
    """Whether ``path`` is the aggregate skills root (``/skills`` or ``/skills/``)."""
    return normalize_skills_virtual_path(path) == SKILLS_VIRTUAL_ROOT


def skill_name_from_virtual_path(path: str) -> str | None:
    """Return the skill directory name of a ``/skills/<name>[/...]`` path.

    ``None`` means the path does not point *inside* a skill directory — it is
    either the skills root itself or an unrelated workspace path — so callers
    must not scope it.
    """
    prefix = SKILLS_VIRTUAL_ROOT + "/"
    normalized = normalize_skills_virtual_path(path)
    if not normalized.startswith(prefix):
        return None
    return normalized[len(prefix) :].split("/", 1)[0] or None


def _normalize_skill_names(names: Iterable[str] | None) -> frozenset[str]:
    """Normalize skill names or ``/skills/<name>`` sources to bare names."""
    normalized: set[str] = set()
    for name in names or ():
        candidate = str(name).strip().strip("/")
        candidate = candidate.removeprefix("skills/").split("/", 1)[0]
        if candidate:
            normalized.add(candidate)
    return frozenset(normalized)


class ScopedSkillsBackend:
    """Allowlist-restricted view over a skills-capable backend.

    ``deepagents``' ``SkillsMiddleware`` treats every entry of ``sources`` as a
    directory *containing* skill directories and only ever calls two backend
    APIs to discover them: ``ls()`` on the source and ``download_files()`` for
    the ``SKILL.md`` files found there.  Passing one source per skill
    (``/skills/<name>``) therefore discovers nothing at all — the only working
    source shape is the aggregate root ``/skills/``.

    Since the aggregate root sees every installed skill, the per-agent
    allowlist (registry assignment + user installs - toggled-off skills) has
    to be enforced *inside* the backend instead of by trimming the source list.
    This view filters:

    * ``ls``/``als`` on the skills root — hides skill directories not allowed;
    * ``download_files``/``adownload_files`` — denies disallowed ``SKILL.md``;
    * ``read``/``aread``, ``glob``/``aglob``, ``grep``/``agrep`` — never expose
      content of a skill directory outside the allowlist.

    Everything else is delegated to ``inner`` through ``__getattr__``.  The
    class is intentionally **not** a ``BackendProtocol`` subclass and is only
    ever handed to ``SkillsMiddleware`` as its backend: ``protocol._resolve_backend``
    returns a non-protocol, non-callable object unchanged, while inheriting the
    protocol would shadow the delegated methods with ``NotImplementedError``.
    """

    def __init__(self, inner: BackendProtocol, allowed: Iterable[str] | None):
        self._inner = inner
        self._allowed = _normalize_skill_names(allowed)

    # -- introspection ---------------------------------------------------

    @property
    def inner(self) -> BackendProtocol:
        """The wrapped backend."""
        return self._inner

    @property
    def allowed(self) -> frozenset[str]:
        """Skill directory names this view may expose."""
        return self._allowed

    def __getattr__(self, name: str):
        # Only reached for attributes this view does not define itself.
        if name.startswith("__"):
            raise AttributeError(name)
        inner = self.__dict__.get("_inner")
        if inner is None:  # pragma: no cover - partially built object
            raise AttributeError(name)
        return getattr(inner, name)

    def __repr__(self) -> str:  # pragma: no cover - debugging aid
        return f"ScopedSkillsBackend(allowed={sorted(self._allowed)!r})"

    # -- scoping helpers -------------------------------------------------

    def _path_allowed(self, path: str) -> bool:
        name = skill_name_from_virtual_path(path)
        return name is None or name in self._allowed

    def _entry_allowed(self, entry: Mapping) -> bool:
        return self._path_allowed(str(entry.get("path") or ""))

    def _scope_error(self, path: str) -> str:
        return (
            f"{PERMISSION_DENIED}: '{path}' is not available to this agent "
            "(skill not assigned or disabled)"
        )

    def _filter_ls_result(self, path: str, result: LsResult) -> LsResult:
        if not is_skills_root_path(path) or result.error:
            return result
        return LsResult(
            entries=[e for e in (result.entries or []) if self._entry_allowed(e)]
        )

    # -- read-style operations -------------------------------------------

    def ls(self, path: str = "/") -> LsResult:
        return self._filter_ls_result(path, self._inner.ls(path))

    async def als(self, path: str = "/") -> LsResult:
        return self._filter_ls_result(path, await self._inner.als(path))

    def download_files(self, paths: list[str]) -> list[FileDownloadResponse]:
        indexes = [i for i, p in enumerate(paths) if self._path_allowed(p)]
        delegated = self._inner.download_files([paths[i] for i in indexes])
        responses: list[FileDownloadResponse] = [
            FileDownloadResponse(path=p, error=PERMISSION_DENIED) for p in paths
        ]
        for index, response in zip(indexes, delegated, strict=False):
            responses[index] = response
        return responses

    async def adownload_files(self, paths: list[str]) -> list[FileDownloadResponse]:
        indexes = [i for i, p in enumerate(paths) if self._path_allowed(p)]
        delegated = await self._inner.adownload_files([paths[i] for i in indexes])
        responses: list[FileDownloadResponse] = [
            FileDownloadResponse(path=p, error=PERMISSION_DENIED) for p in paths
        ]
        for index, response in zip(indexes, delegated, strict=False):
            responses[index] = response
        return responses

    def read(self, file_path: str, offset: int = 0, limit: int = 2000) -> ReadResult:
        if not self._path_allowed(file_path):
            return ReadResult(error=self._scope_error(file_path))
        return self._inner.read(file_path, offset, limit)

    async def aread(
        self, file_path: str, offset: int = 0, limit: int = 2000
    ) -> ReadResult:
        if not self._path_allowed(file_path):
            return ReadResult(error=self._scope_error(file_path))
        return await self._inner.aread(file_path, offset, limit)

    def glob(self, pattern: str, path: str | None = None) -> GlobResult:
        result = self._inner.glob(pattern, path)
        return GlobResult(
            error=result.error,
            matches=[m for m in (result.matches or []) if self._entry_allowed(m)],
        )

    async def aglob(self, pattern: str, path: str | None = None) -> GlobResult:
        result = await self._inner.aglob(pattern, path)
        return GlobResult(
            error=result.error,
            matches=[m for m in (result.matches or []) if self._entry_allowed(m)],
        )

    def grep(
        self, pattern: str, path: str | None = None, glob: str | None = None
    ) -> GrepResult:
        result = self._inner.grep(pattern, path, glob)
        return GrepResult(
            error=result.error,
            matches=[m for m in (result.matches or []) if self._entry_allowed(m)],
        )

    async def agrep(
        self, pattern: str, path: str | None = None, glob: str | None = None
    ) -> GrepResult:
        result = await self._inner.agrep(pattern, path, glob)
        return GrepResult(
            error=result.error,
            matches=[m for m in (result.matches or []) if self._entry_allowed(m)],
        )


_READ_ONLY_MOUNT_COMMANDS = frozenset(
    {
        "cat",
        "cmp",
        "cp",
        "cut",
        "diff",
        "du",
        "file",
        "find",
        "grep",
        "head",
        "ls",
        "md5",
        "rg",
        "shasum",
        "stat",
        "tail",
        "wc",
    }
)
_FIND_WRITE_ACTIONS = frozenset(
    {
        "-delete",
        "-exec",
        "-execdir",
        "-fls",
        "-fprintf",
        "-fprint",
        "-ok",
        "-okdir",
    }
)


def _path_under_read_only_mount(
    path: str,
    mounts: Mapping[str, Path],
) -> bool:
    for mount, root in mounts.items():
        virtual = "/" + mount.strip("/")
        real = str(root).rstrip("/")
        if path == virtual or path.startswith(virtual + "/"):
            return True
        if path == real or path.startswith(real + "/"):
            return True
    return False


def _validate_read_only_mount_command(
    command: str,
    mounts: Mapping[str, Path],
) -> str | None:
    """Allow shell access to mounted inputs without permitting mutation."""

    if not mounts:
        return None
    mount_markers = tuple(
        marker
        for mount, root in mounts.items()
        for marker in ("/" + mount.strip("/"), str(root).rstrip("/"))
    )
    if not any(marker and marker in command for marker in mount_markers):
        return None

    error = (
        "Command blocked: /project is a read-only input mount. Use read-only "
        "commands (ls, find, cat, head, tail, wc, grep, rg, stat, file, du, "
        "cut, diff, cmp, checksums), or copy selected files into /inputs with "
        "`cp /project/... /inputs/...` before running code."
    )
    source, root = _parse_shell(command)
    for node in _walk_nodes(root):
        if node.type == "file_redirect":
            destination = node.child_by_field_name("destination")
            decoded = (
                _decoded_shell_word(source, destination)
                if destination is not None
                else None
            )
            if decoded and _path_under_read_only_mount(decoded, mounts):
                raw = _node_text(source, node).lstrip()
                raw = re.sub(r"^[0-9]+", "", raw)
                if not raw.startswith("<") or raw.startswith("<>"):
                    return error
            continue
        if node.type != "command":
            continue
        command_text = _node_text(source, node)
        if not any(marker and marker in command_text for marker in mount_markers):
            # A compound shell line may mix a mounted read/copy with ordinary
            # workspace setup or presentation commands, for example:
            # ``mkdir -p /inputs && cp /project/data.csv /inputs/`` or
            # ``head /project/data.csv && echo --- && wc -l /project/data.csv``.
            # Enforce the mount policy on the simple command that actually
            # references it, not on unrelated siblings.
            continue
        name_node = node.child_by_field_name("name")
        if name_node is None:
            continue
        name = _decoded_shell_word(source, name_node) or _node_text(source, name_node)
        executable = posixpath.basename(name).casefold()
        if executable not in _READ_ONLY_MOUNT_COMMANDS:
            return error
        arguments = [
            decoded
            for argument in node.children_by_field_name("argument")
            if (decoded := _decoded_shell_word(source, argument)) is not None
        ]
        if executable == "find" and any(
            argument.casefold() in _FIND_WRITE_ACTIONS for argument in arguments
        ):
            return error
        if executable == "cp":
            if any(
                argument == "-t" or argument.startswith("--target-directory")
                for argument in arguments
            ):
                return error
            operands = [
                argument for argument in arguments if not argument.startswith("-")
            ]
            if len(operands) < 2 or _path_under_read_only_mount(operands[-1], mounts):
                return error
    return None


def prepare_sandbox_command(
    command: str,
    cwd: str | Path,
    *,
    virtual_mode: bool = True,
    dangerous: bool = False,
    read_only_mounts: Mapping[str, Path] | None = None,
) -> tuple[str, str | None]:
    """Normalize workspace paths in ``command`` and validate it for the sandbox.

    Shared by :meth:`CustomSandboxBackend.execute` and the background-process tools so
    both enforce *identical* workspace-path rewriting (so virtual ``/`` paths resolve to
    the workspace, not the host root) and the same command validation.

    Returns ``(prepared_command, error)``: ``error`` is a message string when the command
    is rejected (the caller must NOT run it), otherwise ``None``.
    """
    ssh_error = _validate_ssh_remote_command_format(command)
    if ssh_error:
        return command, ssh_error

    command, ssh_replacements = _mask_ssh_remote_commands(command)
    source_error = _windows_source_command_error(command)
    if source_error:
        return _restore_spans(command, ssh_replacements), source_error
    mounts = dict(read_only_mounts or {})
    mount_error = _validate_read_only_mount_command(command, mounts)
    if mount_error:
        return _restore_spans(command, ssh_replacements), mount_error

    cwd_str = str(cwd).rstrip("/")
    # Replace literal workspace-root absolute paths with ./ after SSH masking so
    # remote paths that happen to contain the local cwd are preserved, and before
    # validation so local workspace paths are sanitized before the system-path
    # check fires. Skipped in dangerous mode: there is no virtual workspace, the
    # agent uses real absolute paths, and rewriting would corrupt any argument
    # (echo text, grep/git pattern) that merely contains the cwd string.
    if not dangerous:
        ws = cwd_str + "/"
        if ws in command:
            command = command.replace(ws, "./")
    if virtual_mode:
        command = convert_virtual_paths_in_command(
            command=command,
            workspace_name=Path(cwd_str).name,
            virtual_mounts=mounts,
        )
    command = _normalize_windows_shell_command(command)
    # Skills/memory dirs must be allowlisted: the workspace-literal replace above runs
    # before the resolver, so any absolute path it later injects reaches validate unstripped.
    allow_prefixes = (
        str(paths.USER_SKILLS_DIR),
        str(paths.GLOBAL_SKILLS_DIR),
        str(paths.MEMORIES_DIR),
        str(_BUILTIN_SKILLS_DIR),
        *(str(root) for root in mounts.values()),
    )
    error = validate_command(
        command, allow_prefixes=allow_prefixes, dangerous=dangerous
    )
    if error:
        return command, error
    return _restore_spans(command, ssh_replacements), None


class CustomSandboxBackend(LocalShellBackend):
    """
    Custom sandbox backend - inherits LocalShellBackend with added safety.

    Features:
    - Inherits all file operations (ls, read, write, edit, grep, glob)
    - Inherits shell command execution with output truncation and timeout
    - Adds command validation to prevent directory traversal and dangerous operations
    - Adds path sanitization to auto-correct common LLM path mistakes
    - Compatible with LangGraph checkpointer (no thread locks)
    """

    def __init__(
        self,
        root_dir: str = ".",
        *,
        virtual_mode: bool = True,
        timeout: int = 300,
        max_output_bytes: int = 100_000,
        env: dict[str, str] | None = None,
        inherit_env: bool = True,
        dangerous: bool = False,
        ensure_root: bool = True,
        read_only_mounts: Mapping[str, str | Path] | None = None,
    ):
        """
        Initialize custom sandbox backend.

        Args:
            root_dir: File system root directory
            virtual_mode: Whether to enable virtual path mode
            timeout: Command execution timeout in seconds
            max_output_bytes: Max output size before truncation (default 100KB)
            env: Extra environment variables for subprocess
            inherit_env: Whether to inherit parent process env (default True)
            dangerous: Real-filesystem mode — the agent operates on real absolute
                paths anywhere on disk (no workspace confinement). Forces
                ``virtual_mode=False`` and relaxes path validation while keeping
                the privileged-command blocklist. Defaults to False.
            ensure_root: Create ``root_dir`` during construction. Task-scoped
                deployments pass False because the binding layer already creates
                it away from the async event loop.
            read_only_mounts: Virtual shell mounts mapped to concrete roots.
                Commands may inspect these roots or copy files into the task,
                but may not execute code against or mutate the mounted content.
        """
        self._dangerous = dangerous
        self._read_only_mounts = {
            "/" + mount.strip("/"): Path(root).expanduser().resolve()
            for mount, root in (read_only_mounts or {}).items()
        }
        if dangerous:
            # Real paths require the legacy (non-virtual) resolution path so the
            # parent backend returns absolute paths as-is.
            virtual_mode = False
        super().__init__(
            root_dir=root_dir,
            virtual_mode=virtual_mode,
            timeout=timeout,
            max_output_bytes=max_output_bytes,
            env=env,
            inherit_env=inherit_env,
        )
        if inherit_env:
            # The application can be launched via an explicit virtualenv
            # interpreter without activating that environment first.  Keep
            # agent shell commands on the same runtime so a plain `python`
            # does not fall through to a missing or inaccessible host entry.
            path_key = next(
                (key for key in self._env if key.upper() == "PATH"),
                "PATH",
            )
            runtime_bin = str(Path(sys.executable).parent)
            path_entries = self._env.get(path_key, "").split(os.pathsep)
            if runtime_bin not in path_entries:
                self._env[path_key] = os.pathsep.join(
                    [runtime_bin, *filter(None, path_entries)]
                )
        # Override parent's "local-" prefix with our own
        self._sandbox_id = f"jw-{uuid.uuid4().hex[:8]}"
        # Ensure working directory exists. Dynamic task backends are constructed
        # by a synchronous factory inside an async middleware node, so their
        # already-created roots must not call os.mkdir on that event loop.
        if ensure_root:
            os.makedirs(str(self.cwd), exist_ok=True)

    def _resolve_path(self, key: str) -> Path:
        """Resolve path with sanitization to prevent nested directories.

        Intercepts all file operations (read, write, edit, ls, grep, glob).
        Auto-corrects common LLM path mistakes instead of crashing:
          1. /Users/.../<cwd>/file.py      → /file.py (full cwd match — safest)
          2. /<ws_name>/file.py            → /file.py
          3. /Users/name/.../<ws_name>/f   → /f  (strip at LAST <ws_name>/)
          4. /Users/name/file.py           → /file.py (keep basename)

        In dangerous (real-filesystem) mode, skip all rewriting and let the
        parent resolve real absolute paths as-is.
        """
        if self._dangerous:
            return super()._resolve_path(key)

        cwd_str = str(self.cwd).rstrip("/")
        ws_name = Path(cwd_str).name  # e.g. "workspace", "my-project"

        # Prefer the full cwd match so a parent path that happens to contain
        # "/<ws_name>/" (e.g. cwd = /Users/u/workspace/.../workspace) doesn't
        # confuse the basename-based fallback below.
        if key == cwd_str:
            return super()._resolve_path("/")
        if key.startswith(cwd_str + "/"):
            return super()._resolve_path("/" + key[len(cwd_str) + 1 :])

        # Auto-strip /<ws_name>/ prefix to prevent nesting
        ws_prefix = f"/{ws_name}/"
        if key.startswith(ws_prefix):
            key = key[len(ws_prefix) - 1 :]  # "/<ws>/main.py" → "/main.py"
        elif key == f"/{ws_name}":
            key = "/"

        # Auto-correct system absolute paths
        for prefix in _SYSTEM_PATH_PREFIXES:
            if key.startswith(prefix):
                # rfind, not find: the cwd's parent path may itself contain
                # "/<ws_name>/" as a substring, and we want the boundary
                # nearest the file — the workspace mount.
                idx = key.rfind(ws_prefix)
                if idx != -1:
                    key = "/" + key[idx + len(ws_prefix) :]
                elif key.endswith(f"/{ws_name}"):
                    key = "/"
                else:
                    # Fall back to basename
                    key = "/" + Path(key).name
                break

        return super()._resolve_path(key)

    def execute(self, command: str, *, timeout: int | None = None) -> ExecuteResponse:
        """
        Execute shell command in sandbox environment.

        Commands are validated before execution to prevent:
        - Directory traversal (../)
        - Access to paths outside workspace
        - Dangerous system commands

        Then delegates to LocalShellBackend.execute() for actual execution.
        """
        command, error = prepare_sandbox_command(
            command,
            self.cwd,
            virtual_mode=self.virtual_mode,
            dangerous=self._dangerous,
            read_only_mounts=self._read_only_mounts,
        )
        if error:
            return ExecuteResponse(output=error, exit_code=1, truncated=False)

        track_artifacts = self.virtual_mode and not self._dangerous
        artifacts_before = (
            _structured_artifact_snapshot(Path(self.cwd)) if track_artifacts else {}
        )

        # Delegate to parent for subprocess execution
        response = super().execute(command, timeout=timeout)

        # Enhance timeout errors with actionable recovery guidance
        if response.exit_code == 124:
            cmd_words = command.split()
            grep_hint = cmd_words[0] if cmd_words else "process"
            # In dangerous mode `/` is the host root; use a workspace-relative
            # log path so the suggested command doesn't fail or write to `/`.
            output_log = "./output.log" if self._dangerous else "/output.log"
            bg_cmd = f'{command} > {output_log} 2>&1 & echo "PID: $!"'
            response = ExecuteResponse(
                output=(
                    f"{response.output}\n\n"
                    f"Recovery — pick one:\n"
                    f"  1. Needs more time? Re-run with a larger timeout (up to 3600s): "
                    f"execute(command=..., timeout=600)\n"
                    f"  2. Runs indefinitely? Run it in the background and keep the PID:\n"
                    f"       {bg_cmd}\n"
                    f"     Check: ps -p <PID>  (or: ps aux | grep {grep_hint})  ·  "
                    f"Read: cat {output_log}  ·  Stop: kill <PID>"
                ),
                exit_code=response.exit_code,
                truncated=response.truncated,
            )

        if track_artifacts:
            artifacts_after = _structured_artifact_snapshot(Path(self.cwd))
            manifest = _structured_artifact_manifest(
                Path(self.cwd),
                artifacts_before,
                artifacts_after,
            )
            if manifest is not None:
                response = ExecuteResponse(
                    output=f"{response.output.rstrip()}\n\n{manifest}",
                    exit_code=response.exit_code,
                    truncated=response.truncated,
                )

        return response


class AutoskillProposalSandboxBackend(CustomSandboxBackend):
    """Shell backend rooted at the autoskill proposal directory.

    File-tool writes through this backend are blocked; proposal writes go
    through the `/autoskill-proposals/` route. Shell commands run with cwd set
    to the proposal root so validation commands can inspect generated skill
    folders without executing in the user's project workspace.
    """

    _RAW_WRITE_ERROR = (
        "Raw workspace writes are blocked for AutoSkills. Write proposal files "
        "under /autoskill-proposals/<skill-name>/."
    )

    @staticmethod
    def _rewrite_autoskill_mount(command: str) -> str:
        return re.sub(
            r"(^|[\s'\"(=<>])/autoskill-proposals(?=/|$|[\s'\";|&)])",
            r"\1.",
            command,
        )

    def write(self, file_path: str, content: str) -> WriteResult:
        return WriteResult(error=self._RAW_WRITE_ERROR)

    def edit(
        self,
        file_path: str,
        old_string: str,
        new_string: str,
        replace_all: bool = False,
    ) -> EditResult:
        return EditResult(error=self._RAW_WRITE_ERROR)

    def upload_files(self, files: list[tuple[str, bytes]]) -> list[FileUploadResponse]:
        return [
            FileUploadResponse(path=file_path, error=self._RAW_WRITE_ERROR)
            for file_path, _ in files
        ]

    def execute(self, command: str, *, timeout: int | None = None) -> ExecuteResponse:
        return super().execute(
            self._rewrite_autoskill_mount(command),
            timeout=timeout,
        )
