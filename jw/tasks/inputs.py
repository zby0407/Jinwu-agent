"""Pass only the current chat uploads to a dispatched task, without overwriting."""

from __future__ import annotations

import hashlib
import json
import os
import stat
from contextlib import ExitStack
from pathlib import Path

from jw.tasks.service import TaskError, create_run_file, open_beneath
from jw.workspaces import _atomic_write_json, _run_file_lock, read_binding

UPLOAD_HEADER = "\n\nWorkspace files uploaded for this request:\n"


def uploaded_paths(text: str) -> list[str]:
    _, marker, tail = text.rpartition(UPLOAD_HEADER)
    if not marker:
        return []
    names = []
    for line in tail.splitlines():
        if not line.startswith("- /inputs/"):
            return []
        name = line.removeprefix("- /inputs/")
        if name in ("", ".", "..") or "/" in name or "\\" in name or "\0" in name:
            return []
        names.append("inputs/" + name)
    return list(dict.fromkeys(names))


def _manifest(root: Path) -> dict:
    with os.fdopen(open_beneath(root, ("input_manifest.json",)), "rb") as f:
        if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
            raise ValueError("附件清单无效")
        return json.load(f)


def upload_entries(workspace: Path, paths: list[str]) -> list[dict]:
    manifest = _manifest(workspace)
    by_path = {r["path"].lstrip("/"): r for r in manifest["inputs"]}
    return [{"path": key, "sha256": by_path[key]["sha256"]} for key in paths]


def dispatch_inputs(base: Path, turn: dict) -> dict:
    """Resolve project and attachments from the host-verified sending turn."""
    source = read_binding(turn["thread_id"], base)
    if not source or source.legacy or turn.get("thread_id") != source.thread_id:
        raise TaskError("workspace_mismatch", "无法确认派发来源", 403)
    selection = {
        "source_project": source.project_id,
        "source_thread_id": source.thread_id,
    }
    if not turn.get("uploads"):
        return selection
    try:
        files = upload_entries(Path(source.workspace), turn["uploads"])
    except (OSError, ValueError, TypeError, KeyError, AttributeError) as exc:
        raise TaskError(
            "missing_upload", "本轮附件与上传清单不符，请检查原附件。", 422
        ) from exc
    return {**selection, "uploads": files}


def read_upload(root: Path, item: dict) -> bytes:
    name = item["path"].removeprefix("inputs/")
    if (
        item["path"] != "inputs/" + name
        or not name
        or Path(name).name != name
        or name in {".", ".."}
        or "\\" in name
    ):
        raise ValueError("附件名无效")
    with os.fdopen(open_beneath(root, ("inputs", name)), "rb") as f:
        info = os.fstat(f.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_size > 50 * 1024**2:
            raise ValueError("附件不是有效的上传文件")
        data = f.read(50 * 1024**2 + 1)
        if hashlib.sha256(data).hexdigest() != item["sha256"]:
            raise ValueError(f"附件内容变更或同名冲突：{name}")
        return data


def stage_inputs(base: Path, dispatch: dict) -> None:
    """Copy after claiming dispatch. Refuse missing, changed or cross-project inputs."""
    from jw.bot.service import bot_thread_id

    if not dispatch.get("uploads") and not dispatch.get("source_thread_id"):
        return
    source = read_binding(dispatch.get("source_thread_id") or bot_thread_id(base), base)
    target = read_binding(dispatch["thread_id"], base)
    if (
        not source
        or not target
        or target.project_id != source.project_id
        or target.project_id != dispatch.get("source_project")
        or target.workspace != dispatch["workspace"]
        or target.legacy
    ):
        raise TaskError("workspace_mismatch", "派发来源与执行会话不在同一项目", 403)
    if not dispatch.get("uploads"):
        return
    dest = Path(target.workspace)
    manifest_path = dest / "input_manifest.json"
    try:
        if (dest / "inputs").resolve() != dest / "inputs":
            raise ValueError("目标附件目录不可为链接")
        with _run_file_lock(manifest_path), ExitStack() as rollback:
            manifest = _manifest(dest)
            inputs = manifest.setdefault("inputs", [])
            total = 0
            for item in dispatch["uploads"]:
                data = read_upload(Path(source.workspace), item)
                total += len(data)
                if total > 100 * 1024**2:
                    raise ValueError("本轮附件总量超过上传限制")
                path = dest / item["path"]
                if path.parent != dest / "inputs":
                    raise ValueError("目标附件路径无效")
                try:
                    with create_run_file(dest, "inputs", path.name) as file:
                        rollback.callback(path.unlink, missing_ok=True)
                        file.write(data)
                except FileExistsError:
                    read_upload(dest, item)
                if not any(
                    row.get("path") == item["path"]
                    and row.get("sha256") == item["sha256"]
                    for row in inputs
                ):
                    inputs.append(
                        {
                            **item,
                            "name": path.name,
                            "size": len(data),
                            "source": "bot_upload"
                            if source.thread_id == bot_thread_id(base)
                            else "chat_upload",
                        }
                    )
            _atomic_write_json(manifest_path, manifest)
            rollback.pop_all()
    except (OSError, ValueError, TypeError, KeyError, AttributeError) as exc:
        raise TaskError("input_unavailable", f"附件交接失败：{exc}", 422) from exc
