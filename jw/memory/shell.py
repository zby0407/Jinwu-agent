"""Shell command validation shared by scoped memory execution and legacy backends."""

from __future__ import annotations

import posixpath
import re
import shlex
import sys
from contextlib import contextmanager
from contextvars import ContextVar
import uuid
from collections.abc import Mapping
from pathlib import Path
from typing import TYPE_CHECKING

from .. import paths

if TYPE_CHECKING:
    from tree_sitter import Node

_BUILTIN_SKILLS_DIR = Path(__file__).parents[1] / "subagents"
_shell_settings = ContextVar("memory_shell_settings", default=(None, None))


@contextmanager
def shell_settings(*, windows: bool, builtin_root: Path):
    token = _shell_settings.set((windows, builtin_root))
    try:
        yield
    finally:
        _shell_settings.reset(token)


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


_BASH_LANGUAGE = None


def _get_bash_language():
    """Lazily initialize tree-sitter-bash only when shell AST parsing is needed."""
    global _BASH_LANGUAGE
    if _BASH_LANGUAGE is None:
        import tree_sitter_bash
        from tree_sitter import Language

        _BASH_LANGUAGE = Language(tree_sitter_bash.language())
    return _BASH_LANGUAGE


_PATH_PATTERNS = [
    r"~/",  # home directory
    r"\bcd\s+/",  # cd to absolute path
]


_DESTRUCTIVE_PATTERNS = [
    r"\brm\s+-rf\s+/",  # rm -rf with absolute path
]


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
    builtin_root = _shell_settings.get()[1] or _BUILTIN_SKILLS_DIR
    return (paths.user_skills_dir(), paths.GLOBAL_SKILLS_DIR, builtin_root)


def _builtin_skill_roots(root: Path | None = None) -> tuple[Path, ...]:
    """Return flat built-in skill roots for legacy and bundle layouts."""
    builtin_root = Path(root or _shell_settings.get()[1] or _BUILTIN_SKILLS_DIR)
    bundle_roots = tuple(
        sorted(
            (path for path in builtin_root.glob("*/skills") if path.is_dir()),
            key=lambda path: str(path),
        )
    )
    return bundle_roots or (builtin_root,)


def _is_windows() -> bool:
    configured = _shell_settings.get()[0]
    return sys.platform == "win32" if configured is None else configured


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
    from tree_sitter import Parser

    source = command.encode("utf-8")
    return source, Parser(_get_bash_language()).parse(source).root_node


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
        str(paths.user_skills_dir()),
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
