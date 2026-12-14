"""Read-only guardrail analysis for raw observation data in task workspaces.

The deterministic layer behind the Codex ``PreToolUse`` hook: native write
tools (``Bash`` and ``apply_patch``) are inspected before execution and any
attempt to overwrite, delete, rename, create, or path-traverse into the run's
``inputs/`` directory or the project shared/data directory is denied with explicit
guidance to write derived files under ``work/`` instead. Reads stay free, and
``work/``/``deliverables/`` writes are never restricted, so normal exploration
pays nothing.

The same analysis feeds derived-lineage recording: every path-shaped token is
classified (raw input, project data, derived work area) so the hook can link
outputs written under ``work/``/``deliverables/`` to the raw sources the same
command read, with SHA-256 fingerprints captured at record time.
"""

from __future__ import annotations

import os
import re
import shlex
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

RAW_INPUT_DIRNAME = "inputs"
PROJECT_DATA_PREFIX = "/project/data/"
PROJECT_PREFIX = "/project/"

ZONE_RAW_INPUT = "raw_input"
ZONE_PROJECT_DATA = "project_data"
ZONE_PROJECT_AREA = "project_area"
ZONE_WORK = "work"
ZONE_DELIVERABLES = "deliverables"
ZONE_OTHER = "other"
ZONE_OUTSIDE = "outside"

_PROTECTED_ZONES = frozenset({ZONE_RAW_INPUT, ZONE_PROJECT_DATA})

_SEGMENT_OPS = frozenset({";", "&&", "||", "|", "&", "(", ")", "<(", ">("})
_REDIRECT_OPS = frozenset({">", ">>", ">|", "<>", "&>", "&>>"})
_FD_REDIRECT_RE = re.compile(r"^[012]>>?$")
_HEREDOC_OPS = frozenset({"<<"})
_SHELL_WRAPPERS = frozenset(
    {"sudo", "env", "nohup", "nice", "command", "builtin", "time", "watch"}
)
_ASSIGNMENT_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=")
_UNSAFE_CWD_TOKENS = frozenset({".", "..", "*", "**", "./", "~", "$PWD", "$OLDPWD"})
_EXTRACT_TO_CWD_VERBS = frozenset({"unzip", "tar", "7z", "7za", "7zr"})
_DATA_SUFFIX_HINTS = (
    ".arrow",
    ".csv",
    ".dat",
    ".feather",
    ".fits",
    ".h5",
    ".hdf5",
    ".json",
    ".jsonl",
    ".nc",
    ".npy",
    ".npz",
    ".parquet",
    ".png",
    ".pdf",
    ".sqlite",
    ".tsv",
    ".txt",
    ".yaml",
    ".yml",
)

# Verbs whose destination is the last positional argument (or an explicit
# ``-t/--target-directory`` value). Sources of ``cp``/``rsync`` stay readable.
_DESTINATION_VERBS = frozenset({"cp", "mv", "install", "rsync", "ln"})
# Verbs whose every positional argument is a mutation target.
_POSITIONAL_VERBS = frozenset(
    {"rm", "rmdir", "unlink", "shred", "touch", "mkdir", "tee", "truncate"}
)
# Per-verb options that consume the following token as a value.
_VERB_VALUE_OPTIONS: dict[str, frozenset[str]] = {
    "cp": frozenset({"-t", "--target-directory"}),
    "mv": frozenset({"-t", "--target-directory"}),
    "install": frozenset(
        {"-t", "--target-directory", "-m", "--mode", "-o", "--owner", "-g", "--group"}
    ),
    "touch": frozenset({"-d", "--date", "-r", "--reference", "-t"}),
    "mkdir": frozenset({"-m", "--mode"}),
    "truncate": frozenset({"-s", "--size", "-r", "--reference"}),
    "shred": frozenset({"-n", "--iterations", "-s", "--size"}),
    "tar": frozenset({"-C", "--directory"}),
    "unzip": frozenset({"-d"}),
}
_DELETE_VERBS = frozenset({"rm", "unlink", "shred", "truncate"})
_UNSAFE_KINDS = frozenset(
    {"rm", "mv-source", "rmdir", "find", "git-clean", "git-reset", "git-sweep"}
)
# Deleting an ancestor of the workspace (or of the shared area) also wipes the
# read-only inputs, so those targets are denied even though they sit outside it.
_DELETE_SCOPE_KINDS = frozenset(
    {
        "rm",
        "rmdir",
        "unlink",
        "shred",
        "find",
        "git-clean",
        "git-reset",
        "git-sweep",
        "git-rm",
    }
)
_PWD_SUB_RE = re.compile(r"\$\( ?pwd ?\)|\$\{PWD\}|\$PWD")
_SHELL_INVOCERS = frozenset({"bash", "sh", "zsh", "dash", "ksh"})
_SHELL_COMMAND_FLAG_RE = re.compile(r"^-l?c$")


@dataclass(frozen=True, slots=True)
class PathRef:
    """One path-shaped token found in a command, resolved and classified."""

    raw: str
    resolved: Path | None
    zone: str
    relative: str
    is_write_target: bool
    verb: str


@dataclass(slots=True)
class CommandAnalysis:
    """Guard-relevant facts extracted from one shell command."""

    parse_error: str = ""
    write_refs: list[PathRef] = field(default_factory=list)
    refs: list[PathRef] = field(default_factory=list)
    unsafe_reason: str = ""


def _looks_like_path(token: str) -> bool:
    if not token or token in _SEGMENT_OPS or token in _HEREDOC_OPS:
        return False
    if token.startswith("-") and len(token) > 1:
        return False
    if "/" in token or token.startswith(("~", "$")):
        return True
    if token in {".", ".."}:
        return True
    return token.casefold().endswith(_DATA_SUFFIX_HINTS)


def _strip_wrappers(tokens: list[str]) -> list[str]:
    index = 0
    while index < len(tokens):
        token = tokens[index]
        if _ASSIGNMENT_RE.match(token):
            index += 1
            continue
        if token in _SHELL_WRAPPERS:
            index += 1
            continue
        return tokens[index:]
    return []


def _split_substitutions(command: str) -> tuple[str, list[str]]:
    """Replace ``$(...)`` and backtick spans with placeholders, keeping bodies."""

    inner: list[str] = []
    cleaned: list[str] = []
    index = 0
    length = len(command)
    while index < length:
        char = command[index]
        if char == "\\" and index + 1 < length:
            cleaned.extend((char, command[index + 1]))
            index += 2
            continue
        if char == "$" and index + 1 < length and command[index + 1] == "(":
            depth = 0
            cursor = index + 1
            start = cursor + 1
            while cursor < length:
                if command[cursor] == "(":
                    depth += 1
                elif command[cursor] == ")":
                    depth -= 1
                    if depth == 0:
                        break
                cursor += 1
            if cursor < length:
                inner.append(command[start:cursor])
                cleaned.append(" jwcmdsub ")
                index = cursor + 1
                continue
        if char == "`":
            end = command.find("`", index + 1)
            if end > index:
                inner.append(command[index + 1 : end])
                cleaned.append(" jwcmdsub ")
                index = end + 1
                continue
        cleaned.append(char)
        index += 1
    return "".join(cleaned), inner


def _tokenize(command: str) -> tuple[list[str], str]:
    try:
        lexer = shlex.shlex(command, posix=True, punctuation_chars=True)
        lexer.whitespace_split = True
        return list(lexer), ""
    except ValueError as exc:
        return [], f"command quoting could not be parsed ({exc})"


def _resolve_token(
    token: str, current_dir: Path | None, workspace: Path, project_shared: Path | None
) -> Path | None:
    raw = token
    if raw.startswith("~"):
        raw = os.path.expanduser(raw)
    if "$" in raw:
        return None
    if raw == "/project" or raw.startswith(PROJECT_PREFIX):
        if project_shared is None:
            return None
        relative = raw.removeprefix(PROJECT_PREFIX).lstrip("/")
        return (project_shared / relative).resolve()
    path = Path(raw)
    if path.is_absolute():
        return path.resolve()
    if current_dir is None:
        return None
    return (current_dir / path).resolve()


def _classify(
    resolved: Path, workspace: Path, project_shared: Path | None
) -> tuple[str, str]:
    """Return (zone, stable relative path) for one resolved location."""

    inputs_root = workspace / RAW_INPUT_DIRNAME
    if resolved == inputs_root or resolved.is_relative_to(inputs_root):
        return (
            ZONE_RAW_INPUT,
            f"{RAW_INPUT_DIRNAME}/{resolved.relative_to(inputs_root).as_posix()}",
        )
    if project_shared is not None:
        if resolved == project_shared or resolved.is_relative_to(project_shared):
            relative = resolved.relative_to(project_shared).as_posix()
            if relative == "data" or relative.startswith("data/"):
                return (
                    ZONE_PROJECT_DATA,
                    PROJECT_DATA_PREFIX + relative.removeprefix("data/"),
                )
            return ZONE_PROJECT_AREA, PROJECT_PREFIX + relative
    if resolved == workspace or resolved.is_relative_to(workspace):
        relative = resolved.relative_to(workspace)
        parts = relative.parts
        if parts:
            if parts[0] == ZONE_WORK:
                return ZONE_WORK, relative.as_posix()
            if parts[0] == ZONE_DELIVERABLES:
                return ZONE_DELIVERABLES, relative.as_posix()
        return ZONE_OTHER, relative.as_posix()
    return ZONE_OUTSIDE, ""


def _make_ref(
    token: str,
    current_dir: Path | None,
    workspace: Path,
    project_shared: Path | None,
    *,
    is_write_target: bool,
    verb: str,
) -> PathRef:
    resolved = _resolve_token(token, current_dir, workspace, project_shared)
    if resolved is None:
        return PathRef(
            raw=token,
            resolved=None,
            zone=ZONE_OUTSIDE,
            relative="",
            is_write_target=is_write_target,
            verb=verb,
        )
    zone, relative = _classify(resolved, workspace, project_shared)
    return PathRef(
        raw=token,
        resolved=resolved,
        zone=zone,
        relative=relative,
        is_write_target=is_write_target,
        verb=verb,
    )


def _positionals(tokens: list[str], verb: str) -> list[str]:
    """Return positional arguments, skipping per-verb options and their values."""

    value_options = _VERB_VALUE_OPTIONS.get(verb, frozenset())
    positional: list[str] = []
    index = 0
    while index < len(tokens):
        token = tokens[index]
        if token == "--":
            positional.extend(tokens[index + 1 :])
            break
        if token in value_options:
            index += 2
            continue
        if token.startswith("--") and "=" in token:
            index += 1
            continue
        if token.startswith("-") and token != "-":
            index += 1
            continue
        positional.append(token)
        index += 1
    return positional


def _destination_arguments(tokens: list[str], verb: str) -> tuple[list[str], list[str]]:
    """Return (destinations, sources) for destination-style verbs."""

    positional = _positionals(tokens, verb)
    flag_targets: list[str] = []
    for index, token in enumerate(tokens):
        if token == "--":
            break
        if token.startswith("--target-directory="):
            flag_targets.append(token.partition("=")[2])
        elif token.startswith("-t") and len(token) > 2:
            flag_targets.append(token[2:])
        elif token in {"-t", "--target-directory"} and index + 1 < len(tokens):
            flag_targets.append(tokens[index + 1])
    if flag_targets:
        return flag_targets, positional
    if positional:
        return [positional[-1]], positional[:-1]
    return [], positional


def _tar_archive_and_mode(tokens: list[str]) -> tuple[str | None, bool, bool]:
    """Return (archive path, creating, extracting) for a tar argument list."""

    cluster = next(
        (
            token
            for token in tokens
            if token.startswith("-") and not token.startswith("--")
        ),
        "",
    )
    creating = any(flag in cluster for flag in "cru") or any(
        token.startswith("--create")
        or token.startswith("--append")
        or token.startswith("--update")
        for token in tokens
    )
    extracting = "x" in cluster or any(
        token.startswith("--extract") or token.startswith("--get") for token in tokens
    )
    archive: str | None = None
    for index, token in enumerate(tokens):
        if token in {"-f", "--file"} and index + 1 < len(tokens):
            archive = tokens[index + 1]
            break
        if token.startswith("--file="):
            archive = token.split("=", 1)[1]
            break
    if archive is None and "f" in cluster:
        positional = _positionals(tokens, "tar")
        if positional:
            archive = positional[0]
    return archive, creating, extracting


def _git_write_targets(tokens: list[str]) -> list[tuple[str, str]]:
    """Pathspecs that git subcommands would rewrite or remove."""

    index = 0
    working_dir: str | None = None
    while index < len(tokens):
        token = tokens[index]
        if token == "-C" and index + 1 < len(tokens):
            working_dir = tokens[index + 1]
            index += 2
            continue
        if token.startswith("-"):
            index += 1
            continue
        break
    if index >= len(tokens):
        return []
    subcommand = tokens[index]
    pathspecs = tokens[index + 1 :]
    if working_dir is not None:
        mutating = {
            "clean",
            "checkout",
            "restore",
            "reset",
            "rm",
            "stash",
            "switch",
        }
        if subcommand in mutating:
            return [(working_dir, f"git-{subcommand}")]
        return []
    if subcommand == "clean":
        # ``git clean`` removes untracked files across the whole checkout.
        return [(".", "git-clean")]
    if subcommand in {"checkout", "restore"}:
        if "--" in pathspecs:
            pathspecs = pathspecs[pathspecs.index("--") + 1 :]
        if not pathspecs:
            return [(".", "git-sweep")]
        return [
            (token, "git-sweep" if token in _UNSAFE_CWD_TOKENS else f"git-{subcommand}")
            for token in pathspecs
        ]
    if subcommand == "reset":
        if any(token == "--hard" for token in pathspecs):
            return [(".", "git-reset")]
        return []
    if subcommand == "rm":
        return [(token, "git-rm") for token in pathspecs]
    return []


def _write_targets(verb: str, tokens: list[str]) -> list[tuple[str, str]]:
    """Return ``(token, kind)`` pairs this command attempts to mutate."""

    if verb in _DESTINATION_VERBS:
        destinations, sources = _destination_arguments(tokens, verb)
        targets = [(token, verb) for token in destinations]
        if verb == "mv":
            # ``mv`` also removes its sources from their original location.
            targets.extend((token, "mv-source") for token in sources)
        return targets
    if verb in _POSITIONAL_VERBS:
        return [(token, verb) for token in _positionals(tokens, verb)]
    if verb == "dd":
        return [
            (token.removeprefix("of="), "dd")
            for token in tokens
            if token.startswith("of=")
        ]
    if verb == "sed":
        in_place = any(
            token == "-i" or token.startswith("-i") or token.startswith("--in-place")
            for token in tokens
        )
        if not in_place:
            return []
        body = [token for token in tokens if token != ""]
        has_expression = any(
            token in {"-e", "--expression", "-f", "--file"} for token in body
        )
        positional = _positionals(body, "sed")
        if has_expression:
            return [(token, "sed") for token in positional]
        return [(token, "sed") for token in positional[1:]]
    if verb == "find":
        expression_delete = any(token == "-delete" for token in tokens)
        executed_delete = False
        for position, token in enumerate(tokens):
            if token in {"-exec", "-execdir"} and position + 1 < len(tokens):
                if tokens[position + 1] in _DELETE_VERBS:
                    executed_delete = True
        if not (expression_delete or executed_delete):
            return []
        roots: list[str] = []
        for token in tokens:
            if token.startswith("-") or token in {"(", "!", ")"}:
                break
            roots.append(token)
        return [(token, "find") for token in roots]
    if verb == "git":
        return _git_write_targets(tokens)
    if verb == "tar":
        archive, creating, extracting = _tar_archive_and_mode(tokens)
        targets: list[tuple[str, str]] = []
        if creating and archive:
            targets.append((archive, "tar"))
        if extracting:
            value_options = _VERB_VALUE_OPTIONS["tar"]
            for index, token in enumerate(tokens):
                if token in value_options and index + 1 < len(tokens):
                    targets.append((tokens[index + 1], "tar"))
        return targets
    if verb == "unzip":
        targets = []
        for index, token in enumerate(tokens[:-1]):
            if token == "-d":
                targets.append((tokens[index + 1], "unzip"))
        return targets
    if verb in {"7z", "7za", "7zr"}:
        targets = []
        for token in tokens:
            if token.startswith("-o") and len(token) > 2:
                targets.append((token[2:], verb))
        positional = _positionals(tokens, verb)
        if positional and positional[0] in {"a", "u"} and len(positional) > 1:
            targets.append((positional[1], verb))
        return targets
    return []


def _unsafe_delete_reason(verb: str, targets: list[tuple[str, str]]) -> str:
    """Reject deletions whose scope covers the whole workspace."""

    kinds = {verb, *(kind for _, kind in targets)}
    if not kinds & _UNSAFE_KINDS:
        return ""
    for token, _ in targets:
        if token in _UNSAFE_CWD_TOKENS:
            return (
                f"'{verb} {token}' would delete or rewrite files across the whole "
                "task workspace, including the read-only inputs/ directory"
            )
    return ""


def _absorb_segment(
    segment: list[str],
    current_dir: Path | None,
    workspace: Path,
    project_shared: Path | None,
    analysis: CommandAnalysis,
) -> Path | None:
    """Fold one command segment's references into ``analysis``.

    Returns the new working directory when the segment was a ``cd``/``pushd``,
    otherwise ``None``.
    """

    tokens = _strip_wrappers(segment)
    if not tokens:
        return None
    verb = tokens[0]
    arguments = tokens[1:]
    if verb in _SHELL_INVOCERS:
        # ``bash -c "inner command"`` arrives with the inner command as one
        # quoted token; analyze it with the same workspace parameters.
        for position, token in enumerate(arguments[:-1]):
            if _SHELL_COMMAND_FLAG_RE.match(token):
                nested = analyze_command(
                    arguments[position + 1],
                    workspace,
                    project_shared,
                    _depth=2,
                )
                analysis.parse_error = analysis.parse_error or nested.parse_error
                analysis.write_refs.extend(nested.write_refs)
                analysis.refs.extend(nested.refs)
                if nested.unsafe_reason and not analysis.unsafe_reason:
                    analysis.unsafe_reason = nested.unsafe_reason
                return None
    if verb in {"cd", "pushd"}:
        destination = next(
            (token for token in arguments if not token.startswith("-")), ""
        )
        if not destination or destination == "-":
            return None
        resolved = _resolve_token(destination, current_dir, workspace, project_shared)
        if resolved is not None:
            analysis.refs.append(
                _make_ref(
                    destination,
                    current_dir,
                    workspace,
                    project_shared,
                    is_write_target=False,
                    verb=verb,
                )
            )
            return resolved
        return None
    targets = _write_targets(verb, arguments)
    target_tokens = {token for token, _ in targets}
    for token, kind in targets:
        if token in _UNSAFE_CWD_TOKENS:
            if not analysis.unsafe_reason:
                analysis.unsafe_reason = _unsafe_delete_reason(verb, targets)
            continue
        ref = _make_ref(
            token,
            current_dir,
            workspace,
            project_shared,
            is_write_target=True,
            verb=kind,
        )
        if (
            kind in _DELETE_SCOPE_KINDS
            and ref.resolved is not None
            and not analysis.unsafe_reason
        ):
            # Globs like ``../*`` resolve to a literal star; drop glob
            # characters before testing whether the scope covers the workspace.
            scope_path = Path(re.sub(r"[*?]", "", str(ref.resolved)))
            destroys_workspace = workspace.is_relative_to(scope_path)
            destroys_shared = (
                project_shared is not None and project_shared.is_relative_to(scope_path)
            )
            if destroys_workspace or destroys_shared:
                analysis.unsafe_reason = (
                    f"'{token}' resolves to '{ref.resolved}', a parent directory of "
                    "the task workspace; deleting it would also wipe the read-only "
                    "inputs/ and project shared data"
                )
                continue
        analysis.write_refs.append(ref)
    if not analysis.unsafe_reason:
        analysis.unsafe_reason = _unsafe_delete_reason(verb, targets)
    if (
        verb in _EXTRACT_TO_CWD_VERBS
        and current_dir is not None
        and not any(kind == verb for _, kind in targets)
    ):
        cwd_ref = _make_ref(
            str(current_dir),
            current_dir,
            workspace,
            project_shared,
            is_write_target=False,
            verb=verb,
        )
        if cwd_ref.zone in _PROTECTED_ZONES:
            analysis.unsafe_reason = (
                f"'{verb}' would extract files directly into {current_dir}, the "
                "read-only raw data area; use a -C/-d/-o target under work/ instead"
            )
    for token in arguments:
        if not _looks_like_path(token) or token in target_tokens:
            continue
        analysis.refs.append(
            _make_ref(
                token,
                current_dir,
                workspace,
                project_shared,
                is_write_target=False,
                verb=verb,
            )
        )
    return None


def analyze_command(
    command: str | list[str] | tuple[str, ...],
    workspace: Path,
    project_shared: Path | None,
    *,
    _depth: int = 0,
) -> CommandAnalysis:
    """Extract guard-relevant path references from one shell command."""

    analysis = CommandAnalysis()
    if _depth > 3:
        return analysis
    workspace = Path(workspace).resolve()
    if project_shared is not None:
        project_shared = Path(project_shared).resolve()
    if isinstance(command, (list, tuple)):
        parts = [str(item) for item in command]
        if len(parts) >= 3 and parts[0] in _SHELL_INVOCERS:
            flag_position = next(
                (
                    position
                    for position, part in enumerate(parts[1:3], start=1)
                    if _SHELL_COMMAND_FLAG_RE.match(part)
                ),
                None,
            )
            if flag_position is not None and flag_position + 1 < len(parts):
                return analyze_command(
                    parts[flag_position + 1],
                    workspace,
                    project_shared,
                    _depth=_depth + 1,
                )
        command = " ".join(parts)
    command = str(command).strip()
    if not command:
        return analysis

    # Expand ``$(pwd)``/``$PWD`` so composed targets like ``$(pwd)/inputs/x``
    # resolve; other command substitutions are analyzed recursively below.
    command = _PWD_SUB_RE.sub(lambda _match: workspace.as_posix(), command)

    cleaned, substitutions = _split_substitutions(command)
    tokens, error = _tokenize(cleaned)
    if error:
        analysis.parse_error = error
        return analysis

    current_dir: Path | None = workspace
    segment: list[str] = []

    def flush() -> None:
        nonlocal current_dir, segment
        if not segment:
            return
        new_dir = _absorb_segment(
            segment, current_dir, workspace, project_shared, analysis
        )
        if new_dir is not None:
            current_dir = new_dir
        segment = []

    index = 0
    while index < len(tokens):
        token = tokens[index]
        if token in _HEREDOC_OPS and index + 1 < len(tokens):
            delimiter = tokens[index + 1].lstrip("-")
            index += 2
            while index < len(tokens) and tokens[index].lstrip("-") != delimiter:
                index += 1
            index += 1
            continue
        if (
            token == "<"
            and index + 1 < len(tokens)
            and tokens[index + 1] not in _SEGMENT_OPS
        ):
            target = tokens[index + 1]
            if _looks_like_path(target):
                analysis.refs.append(
                    _make_ref(
                        target,
                        current_dir,
                        workspace,
                        project_shared,
                        is_write_target=False,
                        verb="read",
                    )
                )
            index += 2
            continue
        if token in _SEGMENT_OPS:
            flush()
            index += 1
            continue
        if token in _REDIRECT_OPS or _FD_REDIRECT_RE.match(token):
            if index + 1 < len(tokens):
                target = tokens[index + 1]
                if _looks_like_path(target):
                    analysis.write_refs.append(
                        _make_ref(
                            target,
                            current_dir,
                            workspace,
                            project_shared,
                            is_write_target=True,
                            verb="redirect",
                        )
                    )
                index += 2
            else:
                index += 1
            continue
        segment.append(token)
        index += 1
    flush()

    for inner in substitutions:
        nested = analyze_command(inner, workspace, project_shared, _depth=_depth + 1)
        analysis.parse_error = analysis.parse_error or nested.parse_error
        analysis.write_refs.extend(nested.write_refs)
        analysis.refs.extend(nested.refs)
        if nested.unsafe_reason and not analysis.unsafe_reason:
            analysis.unsafe_reason = nested.unsafe_reason
    return analysis


def _guard_reason_for_ref(ref: PathRef) -> str:
    if ref.zone == ZONE_RAW_INPUT:
        area = "the task's raw observation inputs (inputs/, read-only)"
    else:
        area = "the project shared/data/ directory (read-only)"
    return (
        f"JW raw-input guard denied this write: '{ref.raw}' resolves inside {area}. "
        "Raw observation data is immutable; overwrites, deletes, renames, moves, and "
        "new files there are rejected. Read the source file as-is and write every "
        "derived, corrected, or intermediate file under work/ (final user-facing "
        "files under deliverables/) with a new filename. Copy (do not move) when a "
        "working version is needed; use the project data registration flow for new "
        "authoritative inputs. The blocked attempt was recorded in the experiment ledger."
    )


def bash_guard_reason(
    command: str | list[str] | tuple[str, ...],
    workspace: Path,
    project_shared: Path | None,
) -> str:
    """Return a denial reason for commands that would mutate raw inputs."""

    analysis = analyze_command(command, workspace, project_shared)
    if analysis.parse_error:
        return (
            "JW raw-input guard denied this command: its quoting could not be parsed "
            "safely, so writes cannot be checked against the read-only raw data areas. "
            "Rewrite the command with balanced quoting; reads and work/ writes stay free."
        )
    for ref in analysis.write_refs:
        if ref.zone in _PROTECTED_ZONES:
            return _guard_reason_for_ref(ref)
    if analysis.unsafe_reason:
        return (
            f"JW raw-input guard denied this command: {analysis.unsafe_reason}. "
            "Delete only specific derived files under work/ and never whole-workspace "
            "sweeps; raw inputs under inputs/ and shared/data/ are immutable."
        )
    return ""


def apply_patch_guard_reason(
    patch: str, workspace: Path, project_shared: Path | None
) -> str:
    """Return a denial reason for patches that would mutate raw inputs."""

    workspace = Path(workspace).resolve()
    if project_shared is not None:
        project_shared = Path(project_shared).resolve()
    for line in str(patch or "").splitlines():
        stripped = line.strip()
        for header in (
            "*** Add File: ",
            "*** Update File: ",
            "*** Delete File: ",
            "*** Rename File: ",
            "*** Move to: ",
        ):
            if not stripped.startswith(header):
                continue
            target = stripped[len(header) :].strip()
            if not target:
                continue
            ref = _make_ref(
                target,
                workspace,
                workspace,
                project_shared,
                is_write_target=True,
                verb="apply_patch",
            )
            if ref.zone in _PROTECTED_ZONES:
                return _guard_reason_for_ref(ref)
    return ""


def guard_reason(
    tool_name: str,
    tool_input: Mapping[str, Any],
    workspace: Path,
    project_shared: Path | None,
) -> str:
    """Dispatch one PreToolUse write tool to the matching guard analysis."""

    name = str(tool_name or "")
    if not isinstance(tool_input, Mapping):
        return ""
    if name == "Bash":
        command = tool_input.get("command")
        if command is None:
            return ""
        if isinstance(command, (list, tuple)):
            command = [str(item) for item in command]
        elif not isinstance(command, str):
            return ""
        return bash_guard_reason(command, workspace, project_shared)
    if name == "apply_patch":
        patch = tool_input.get("input")
        if not isinstance(patch, str):
            patch = tool_input.get("patch")
        if not isinstance(patch, str):
            arguments = tool_input.get("arguments")
            if isinstance(arguments, Mapping):
                nested = arguments.get("command")
                if (
                    isinstance(nested, (list, tuple))
                    and nested
                    and str(nested[0]) == "apply_patch"
                ):
                    patch = next(
                        (str(item) for item in nested[1:] if isinstance(item, str)), ""
                    )
        return apply_patch_guard_reason(str(patch or ""), workspace, project_shared)
    return ""


def bash_io_references(
    command: str | list[str] | tuple[str, ...],
    workspace: Path,
    project_shared: Path | None,
) -> tuple[PathRef, ...]:
    """Return every classified path reference a command reads or writes."""

    analysis = analyze_command(command, workspace, project_shared)
    if analysis.parse_error:
        return ()
    return tuple(analysis.refs) + tuple(analysis.write_refs)
