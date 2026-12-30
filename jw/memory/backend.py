"""Scoped filesystem and proposal execution for Codex memory maintenance."""

from __future__ import annotations

import os
import re
import stat
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import wcmatch.glob as wcglob

from .. import paths
from .autoskills.proposals import autoskill_proposals_dir
from .shell import _builtin_skill_roots


class MemoryBackend:
    def __init__(
        self,
        *,
        memory_dir: str | Path,
        workspace_dir: str | Path,
        proposals: bool = False,
        timeout: int = 300,
    ) -> None:
        self.memory_dir = Path(memory_dir).expanduser().resolve()
        self.workspace_dir = Path(workspace_dir).expanduser().resolve()
        self.proposals_dir = autoskill_proposals_dir(self.memory_dir).resolve()
        self.proposals = proposals
        self.timeout = timeout
        self.skill_roots = (
            paths.user_skills_dir().expanduser().resolve(),
            Path(paths.GLOBAL_SKILLS_DIR).expanduser().resolve(),
            *_builtin_skill_roots(),
        )
        if proposals:
            self.proposals_dir.mkdir(parents=True, exist_ok=True)

    def _resolve(self, file_path: str, *, write: bool = False) -> Path:
        virtual = Path("/" + file_path.lstrip("/"))
        if ".." in virtual.parts:
            raise ValueError("Path traversal is not permitted.")
        relative = virtual.relative_to("/")
        root = self.proposals_dir if self.proposals else self.workspace_dir
        if virtual.parts[1:2] == ("memories",):
            root = self.memory_dir
            relative = virtual.relative_to("/memories")
        elif self.proposals and virtual.parts[1:2] == ("autoskill-proposals",):
            root = self.proposals_dir
            relative = virtual.relative_to("/autoskill-proposals")
        elif self.proposals and virtual.parts[1:2] == ("skills",):
            relative = virtual.relative_to("/skills")
            root = next(
                (root for root in self.skill_roots if (root / relative).exists()),
                self.skill_roots[0],
            )
        resolved = (root / relative).resolve()
        if not resolved.is_relative_to(root):
            raise ValueError("Paths must remain inside their virtual mount.")
        if write:
            writable = (
                virtual.parts[1:2] == ("autoskill-proposals",)
                if self.proposals
                else virtual.parts[1:3] == ("memories", "profile")
            )
            if not writable:
                raise ValueError(
                    "Writes are limited to proposal files."
                    if self.proposals
                    else "Edits are limited to existing /memories/profile/ files."
                )
            if not self.proposals and not resolved.is_relative_to(
                self.memory_dir / "profile"
            ):
                raise ValueError("Edits must remain inside /memories/profile/.")
        return resolved

    def read(self, file_path: str, *, offset: int = 0, limit: int = 2000) -> str:
        if offset < 0 or limit < 0:
            return "Error: offset and limit must be nonnegative."
        try:
            content = self._resolve(file_path).read_text(encoding="utf-8")
            lines = content.splitlines()
            return "\n".join(
                f"{index + 1:6}\t{line}"
                for index, line in enumerate(lines[offset : offset + limit], offset)
            )
        except (OSError, ValueError) as exc:
            return f"Error: {exc}"

    def ls_info(self, path: str = "/") -> list[dict]:
        try:
            virtual = "/" + path.strip("/")
            directory = self._resolve(path)
            roots = (
                self.skill_roots
                if self.proposals and virtual == "/skills"
                else (directory,)
            )
            entries = {}
            for root in roots:
                if not root.is_dir():
                    continue
                for entry in sorted(root.iterdir()):
                    if entry.is_symlink():
                        continue
                    name = virtual.rstrip("/") + "/" + entry.name
                    self._resolve(name)
                    entries.setdefault(
                        entry.name,
                        {"path": name, "is_dir": entry.is_dir()},
                    )
            if virtual == "/":
                mounts = ["memories"]
                if self.proposals:
                    mounts.extend(["skills", "autoskill-proposals"])
                for mount in mounts:
                    entries[mount] = {"path": "/" + mount, "is_dir": True}
            return sorted(entries.values(), key=lambda entry: entry["path"])
        except (OSError, ValueError):
            return []

    def glob_info(self, pattern: str, *, path: str = "/") -> list[dict]:
        if ".." in Path(pattern).parts:
            return []
        matches = []
        for entry in self.ls_info(path):
            relative = entry["path"][len(path.rstrip("/")) + 1 :]
            if wcglob.globmatch(
                relative, pattern, flags=wcglob.GLOBSTAR | wcglob.BRACE
            ):
                matches.append(entry)
            if entry["is_dir"]:
                matches.extend(self._glob_descendants(entry["path"], pattern, path))
        return sorted(matches, key=lambda entry: entry["path"])

    def _glob_descendants(self, directory: str, pattern: str, base: str) -> list[dict]:
        matches = []
        for entry in self.ls_info(directory):
            relative = entry["path"][len(base.rstrip("/")) + 1 :]
            if wcglob.globmatch(
                relative, pattern, flags=wcglob.GLOBSTAR | wcglob.BRACE
            ):
                matches.append(entry)
            if entry["is_dir"]:
                matches.extend(self._glob_descendants(entry["path"], pattern, base))
        return matches

    def grep_raw(
        self, pattern: str, *, path: str = "/", glob: str | None = None
    ) -> list[dict] | str:
        try:
            matcher = re.compile(pattern)
            root = self._resolve(path)
            entries = (
                [{"path": path, "is_dir": False}]
                if root.is_file()
                else self.glob_info(glob or "**/*", path=path)
            )
            matches = []
            for entry in entries:
                if entry["is_dir"]:
                    continue
                try:
                    content = self._resolve(entry["path"]).read_text(encoding="utf-8")
                except (OSError, ValueError):
                    continue
                matches.extend(
                    {"path": entry["path"], "line": index, "text": line}
                    for index, line in enumerate(content.splitlines(), 1)
                    if matcher.search(line)
                )
            return matches
        except (OSError, ValueError, re.error) as exc:
            return f"Error: {exc}"

    def write(self, file_path: str, content: str) -> str:
        try:
            path = self._resolve(file_path, write=True)
            if not self.proposals:
                raise ValueError("Raw writes to /memories are blocked.")
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open("x", encoding="utf-8") as handle:
                handle.write(content)
            return f"Created {file_path}"
        except (OSError, ValueError) as exc:
            return f"Error: {exc}"

    def edit(
        self,
        file_path: str,
        old_string: str,
        new_string: str,
        replace_all: bool = False,
    ) -> str:
        try:
            path = self._resolve(file_path, write=True)
            content = path.read_text(encoding="utf-8")
            count = content.count(old_string)
            if not old_string or not count:
                raise ValueError("The original text must occur in the file.")
            if count > 1 and not replace_all:
                raise ValueError("The original text occurs more than once.")
            updated = content.replace(old_string, new_string, -1 if replace_all else 1)
            fd, tmp_name = tempfile.mkstemp(
                prefix=f".{path.name}.", suffix=".tmp", dir=path.parent
            )
            tmp_path = Path(tmp_name)
            try:
                with os.fdopen(fd, "w", encoding="utf-8") as handle:
                    handle.write(updated)
                os.replace(tmp_path, path)
            except OSError:
                tmp_path.unlink(missing_ok=True)
                raise
            return f"Updated {file_path}"
        except (OSError, ValueError) as exc:
            return f"Error: {exc}"

    def execute(self, command: str) -> str:
        if not self.proposals:
            return "Error: shell execution is limited to AutoSkills proposals."
        from .shell import prepare_sandbox_command, validate_command

        command = re.sub(
            r"(^|[\s'\"(=<>])/autoskill-proposals(?=/|$|[\s'\";|&)])",
            r"\1.",
            command,
        )
        error = validate_command(command)
        if error:
            return error
        command, error = prepare_sandbox_command(
            command, str(self.proposals_dir), virtual_mode=True
        )
        if error:
            return error
        env = {
            "HOME": str(self.proposals_dir),
            "PATH": os.pathsep.join(
                [
                    str(Path(sys.executable).parent),
                    "/usr/local/bin",
                    "/usr/bin",
                    "/bin",
                    "/usr/sbin",
                    "/sbin",
                ]
            ),
            "PYTHONNOUSERSITE": "1",
            "TMPDIR": str(self.proposals_dir),
        }
        error = self._proposal_tree_error()
        if error:
            return error
        sandbox, error = self._proposal_shell_sandbox(command)
        if error:
            return error
        try:
            result = subprocess.run(
                sandbox,
                cwd=self.proposals_dir,
                env=env,
                capture_output=True,
                text=True,
                timeout=self.timeout,
                check=False,
            )
            output = (result.stdout + result.stderr)[:100_000]
            return f"{output}\nExit code: {result.returncode}"
        except (OSError, subprocess.TimeoutExpired) as exc:
            return f"Error: {exc}"

    def _proposal_tree_error(self) -> str | None:
        """Reject pre-existing hard links before entering the shell sandbox."""
        pending = [self.proposals_dir]
        try:
            while pending:
                directory = pending.pop()
                with os.scandir(directory) as entries:
                    for entry in entries:
                        metadata = entry.stat(follow_symlinks=False)
                        if stat.S_ISREG(metadata.st_mode) and metadata.st_nlink > 1:
                            return (
                                "Error: proposal shell refuses files with hard "
                                "links because they may alias outside the proposal root."
                            )
                        if entry.is_dir(follow_symlinks=False):
                            pending.append(Path(entry.path))
        except OSError as exc:
            return f"Error: unable to inspect the proposal root before execution: {exc}"
        return None

    def _proposal_shell_sandbox(self, command: str) -> tuple[list[str], str | None]:
        """Return an OS-enforced launcher for the proposal shell.

        The shell validator above is useful for clear model-facing errors, but
        it cannot make a filesystem race safe. The platform launcher supplies
        the write boundary inherited by the shell and every child process.
        """
        proposal_root = str(self.proposals_dir)
        if sys.platform == "darwin":
            executable = shutil.which("sandbox-exec")
            if executable is None:
                return [], (
                    "Error: proposal shell requires macOS sandbox-exec, "
                    "which is unavailable on this system."
                )
            profile = (
                "(version 1)"
                "(allow default)"
                "(deny file-write*)"
                f"(allow file-write* (subpath {self._sandbox_literal(proposal_root)}))"
                "(deny network*)"
            )
            return [
                executable,
                "-p",
                profile,
                "/bin/sh",
                "-c",
                command,
            ], None
        if sys.platform.startswith("linux"):
            executable = shutil.which("bwrap")
            if executable is None:
                return [], (
                    "Error: proposal shell requires Linux bubblewrap (bwrap), "
                    "which is unavailable on this system."
                )
            return [
                executable,
                "--die-with-parent",
                "--new-session",
                "--unshare-net",
                "--ro-bind",
                "/",
                "/",
                "--bind",
                proposal_root,
                proposal_root,
                "--chdir",
                proposal_root,
                "--",
                "/bin/sh",
                "-c",
                command,
            ], None
        return [], (
            "Error: proposal shell requires a supported filesystem sandbox "
            "(sandbox-exec on macOS or bwrap on Linux)."
        )

    @staticmethod
    def _sandbox_literal(path: str) -> str:
        return '"' + path.replace("\\", "\\\\").replace('"', '\\"') + '"'
