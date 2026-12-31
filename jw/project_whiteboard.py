"""The project owns one Excalidraw scene shared by the browser and JW MCP."""

from __future__ import annotations

import base64
import json
import secrets
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from filelock import FileLock, Timeout

from jw.project_workspace import ProjectWorkspaceError, resolve_project_root
from jw.workspaces import _atomic_write_json

MAX_BYTES = 24 * 1024 * 1024
MAX_PREVIEW = 6 * 1024 * 1024
TYPES = {
    "text",
    "rectangle",
    "diamond",
    "ellipse",
    "line",
    "arrow",
    "freedraw",
    "image",
    "frame",
    "magicframe",
    "embeddable",
    "iframe",
}
LINEAR = {"arrow", "line", "freedraw"}


def _check(ok: Any, message: str) -> None:
    if not ok:
        raise ProjectWorkspaceError(400, "invalid_whiteboard", message)


def _number(value: Any) -> bool:
    return type(value) in (int, float) and abs(value) <= 1e9


def _identifier(value: Any) -> bool:
    return (
        isinstance(value, str)
        and 0 < len(value) <= 256
        and value not in {"__proto__", "constructor", "prototype"}
    )


def _check_points(points: Any) -> None:
    _check(
        isinstance(points, list)
        and len(points) >= 2
        and all(
            isinstance(p, list) and len(p) == 2 and all(_number(v) for v in p)
            for p in points
        ),
        "线条需要至少两个有效点。",
    )


def _validate(scene: dict) -> None:
    elements, files = scene["elements"], scene["files"]
    _check(
        isinstance(elements, list) and isinstance(files, dict),
        "需要元素列表和图片字典。",
    )
    _check(isinstance(scene["appState"]["viewBackgroundColor"], str), "背景色无效。")
    seen = set()
    for el in elements:
        _check(isinstance(el, dict) and _identifier(el.get("id")), "元素需要有效 ID。")
        key, kind = el["id"], el.get("type")
        _check(
            key not in seen and isinstance(kind, str) and kind in TYPES,
            f"重复 ID 或未知类型：{key}",
        )
        seen.add(key)
        _check(
            all(_number(el.get(k)) for k in ("x", "y", "width", "height")),
            f"坐标或尺寸无效：{key}",
        )
        _check(type(el.get("version")) is int and el["version"] > 0, "元素版本无效。")
        _check(not el.get("isDeleted"), "请移除已删除的元素。")
        _check(
            isinstance(el.get("groupIds", []), list)
            and all(_identifier(i) for i in el.get("groupIds", [])),
            "分组无效。",
        )
        links = el.get("boundElements")
        _check(
            links is None
            or isinstance(links, list)
            and all(
                isinstance(link, dict) and _identifier(link.get("id")) for link in links
            ),
            "元素关联无效。",
        )
        for field in ("containerId", "frameId"):
            _check(el.get(field) is None or _identifier(el[field]), "容器 ID 无效。")
        for field in ("startBinding", "endBinding"):
            binding = el.get(field)
            _check(
                binding is None
                or isinstance(binding, dict)
                and _identifier(binding.get("elementId")),
                "箭头关联无效。",
            )
        if kind == "text":
            _check(
                isinstance(el.get("text"), str)
                and _number(el.get("fontSize"))
                and 0 < el["fontSize"] <= 4096
                and isinstance(el.get("originalText", ""), str)
                and _number(el.get("lineHeight", 1.25))
                and type(el.get("fontFamily", 5)) is int,
                "文字或字号无效。",
            )
        if kind in LINEAR:
            _check_points(el.get("points"))
        if kind == "image":
            _check(
                _identifier(el.get("fileId")) and el["fileId"] in files,
                f"缺少图像文件：{key}",
            )
    for key, file in files.items():
        _check(
            isinstance(file, dict) and _identifier(key) and file.get("id") == key,
            "图像 ID 无效。",
        )
        mime, url = file.get("mimeType"), file.get("dataURL")
        _check(
            isinstance(mime, str)
            and mime
            in (
                "image/png",
                "image/jpeg",
                "image/webp",
                "image/gif",
                "image/svg+xml",
                "image/avif",
                "image/bmp",
            )
            and isinstance(url, str)
            and url.startswith(f"data:{mime};base64,"),
            "图像必须是内嵌的图片数据。",
        )
    try:
        size = len(json.dumps(scene, ensure_ascii=False, allow_nan=False).encode())
    except (TypeError, ValueError, RecursionError) as exc:
        raise ProjectWorkspaceError(
            400, "invalid_whiteboard", "场景包含无效数据。"
        ) from exc
    if size > MAX_BYTES:
        raise ProjectWorkspaceError(
            413, "whiteboard_too_large", "白板超过 24 MB，请压缩图片。"
        )


def _agent_element(changes: dict, original: dict | None = None) -> dict:
    """Supply minimal import fields. The SDK restores bindings and measures text."""
    item = {**(original or {}), **changes}
    kind = item.get("type")
    _check(
        isinstance(kind, str)
        and kind in TYPES
        and (not original or kind == original["type"]),
        "新增元素需要 type，已有元素不能改变类型。",
    )
    item.update(
        version=(original or {}).get("version", 0) + 1,
        versionNonce=secrets.randbits(31),
        updated=int(time.time() * 1000),
    )
    item.setdefault("seed", secrets.randbits(31))
    if kind == "text":
        text = item.get("text")
        size = item.setdefault("fontSize", 20)
        _check(
            isinstance(text, str) and text and _number(size) and size > 0,
            "请提供文字和有效字号。",
        )
        item.setdefault("fontFamily", 5)
        item.setdefault("lineHeight", 1.25)
        if "text" in changes:
            item["originalText"] = changes.get("originalText", text)
        if "text" in changes or "fontSize" in changes:
            lines = text.split("\n")
            item["width"] = changes.get("width", max(1, max(map(len, lines))) * size)
            item["height"] = changes.get("height", len(lines) * size * 1.25)
    elif kind in LINEAR and "points" in changes:
        points = changes["points"]
        _check_points(points)
        xs, ys = zip(*points)
        item.update(width=max(xs) - min(xs), height=max(ys) - min(ys))
        if kind == "freedraw":
            item.setdefault("simulatePressure", True)
            item.setdefault("pressures", [])
    elif kind == "image":
        item.setdefault("status", "saved")
    return item


def _annotation(el: dict) -> dict:
    data = el.get("customData")
    meta = data.get("jw") if isinstance(data, dict) else None
    return meta if isinstance(meta, dict) else {}


def _human_comment(scene: dict, elements: dict, key: str) -> dict:
    el = elements.get(key, {}) if _identifier(key) else {}
    meta = _annotation(el)
    targets = meta.get("targetIds")
    _check(
        el.get("type") == "text"
        and scene.get("attribution", {}).get(key, {}).get("createdBy") == "human"
        and meta.get("pinned") is True
        and isinstance(targets, list)
        and targets
        and all(_identifier(i) for i in targets),
        "请选择已有的人类批注。",
    )
    return el


def _apply(scene: dict, patch: dict) -> list[str]:
    by_id = {el["id"]: el for el in scene["elements"]}
    touched = set()
    for operation in ("delete", "update", "add"):
        items = patch.get(operation, [])
        _check(isinstance(items, list), "操作参数必须为数组。")
        for item in items:
            key = (
                item
                if operation == "delete"
                else item.get("id")
                if isinstance(item, dict)
                else None
            )
            _check(_identifier(key) and key not in touched, "每个操作需唯一的元素 ID。")
            _check(
                (key in by_id) != (operation == "add"), f"元素不存在或 ID 已占用：{key}"
            )
            _check(
                not _annotation(by_id.get(key, {})).get("pinned"),
                "不能改写或删除讨论，请使用 replies 在人类批注下回复。",
            )
            touched.add(key)
            if operation == "delete":
                del by_id[key]
            else:
                el = _agent_element(item, by_id.get(key))
                meta = _annotation(el)
                _check(
                    not meta.get("pinned") and meta.get("kind") != "note",
                    "只有人可以发起批注。请使用 replies 回复已有的人类批注。",
                )
                by_id[key] = el
    replies = patch.get("replies", [])
    _check(isinstance(replies, list), "replies 必须是数组。")
    for reply in replies:
        _check(isinstance(reply, dict), "回复需要 commentId 和 text。")
        parent = _human_comment(scene, by_id, reply.get("commentId"))
        text = reply.get("text")
        _check(isinstance(text, str) and text.strip(), "回复内容不能为空。")
        key = "reply-" + secrets.token_hex(12)
        by_id[key] = _agent_element(
            dict(
                id=key,
                type="text",
                x=parent["x"],
                y=parent["y"],
                text=text.strip(),
                customData={
                    "jw": dict(
                        kind="note",
                        pinned=True,
                        replyTo=parent["id"],
                        targetIds=_annotation(parent)["targetIds"],
                        createdAt=int(time.time() * 1000),
                    )
                },
            )
        )
        touched.add(key)
    removed = set(patch.get("delete", []))
    if removed:
        for key, el in by_id.items():
            changes = {}
            for field in ("containerId", "frameId"):
                if el.get(field) in removed:
                    changes[field] = None
            for field in ("startBinding", "endBinding"):
                if (el.get(field) or {}).get("elementId") in removed:
                    changes[field] = None
            if el.get("boundElements"):
                links = [
                    link for link in el["boundElements"] if link["id"] not in removed
                ]
                if links != el["boundElements"]:
                    changes["boundElements"] = links
            if changes:
                by_id[key] = _agent_element(changes, el)
    files = patch.get("files", {})
    _check(isinstance(files, dict), "需要图片字典。")
    scene["files"].update(files)
    scene["elements"] = list(by_id.values())
    if patch.get("background") is not None:
        scene["appState"]["viewBackgroundColor"] = patch["background"]
    _check(touched or files or patch.get("background") is not None, "未提供修改内容。")
    return sorted(touched)


def _record_authorship(scene: dict, previous: dict[str, dict]) -> None:
    """Only the authenticated writer channel assigns authors. Ignore SDK bookkeeping."""
    author = scene["author"]
    old = scene.get("attribution", {})
    current = {}
    for el in scene["elements"]:
        key = el["id"]
        before = previous.get(key)
        existing = old.get(key)
        if before is None:
            current[key] = dict(
                createdBy=author, lastEditedBy=author, editedRevision=scene["revision"]
            )
            continue
        entry = existing or dict(
            createdBy="unknown", lastEditedBy="unknown", editedRevision=0
        )
        if any(
            before.get(k) != el.get(k)
            for k in (before.keys() | el.keys())
            - {"updated", "version", "versionNonce", "index"}
        ):
            entry = {
                **entry,
                "lastEditedBy": author,
                "editedRevision": scene["revision"],
            }
        current[key] = entry
    scene["attribution"] = current


def dispatch_message(scene: dict, ids: list[str], instruction: str) -> str:
    """Only include the human contributions the user explicitly selected."""
    _check(
        isinstance(ids, list)
        and ids
        and all(_identifier(i) for i in ids)
        and len(set(ids)) == len(ids),
        "请选择要发送的批注。",
    )
    _check(isinstance(instruction, str), "补充说明格式无效。")
    elements = {el["id"]: el for el in scene["elements"]}
    lines = [
        f"请处理本课题白板上的 {len(ids)} 条批注（白板 v{scene['revision']}）。",
        "请用 jw_whiteboard_read 按元素 ID 核对选区、画面和原讨论。只处理下面选中的请求，其他白板内容仅作参考。"
        "需要在白板回应时，用 jw_whiteboard_edit 的 replies 回复对应的 commentId。保留原图和已有讨论。",
    ]
    if instruction.strip():
        lines.append("本次要求：" + instruction.strip())
    for index, key in enumerate(ids, 1):
        el = _human_comment(scene, elements, key)
        if key in scene.get("deliveries", {}):
            raise ProjectWorkspaceError(
                409, "already_sent", "有批注已发送，请刷新待发送列表。"
            )
        meta = _annotation(el)
        targets = meta["targetIds"]
        _check(all(i in elements for i in targets), "批注对象已删除，请重新选择。")
        targets_hint = "、".join(
            str(elements[i].get("text") or elements[i]["type"]).split("\n")[0][:70]
            for i in targets[:3]
        )
        lines.append(
            f"\n{index}. {el['text']}\n"
            f"选区摘要（仅供定位）：{targets_hint}\n"
            f"commentId={key}，选区 ID={json.dumps(targets, ensure_ascii=False)}"
        )
        if meta.get("kind") == "file":
            lines.append("课题附件：" + str(meta.get("path", "")))
        elif meta.get("kind") == "thread":
            lines.append("引用的课题会话 ID：" + str(meta.get("threadId", "")))
    return "\n".join(lines)


class Whiteboard:
    def __init__(self, base: Path, project_id: str):
        root = resolve_project_root(base, project_id)
        self.path = root / "whiteboard.excalidraw"
        self.preview = root / ".whiteboard-preview.json"
        self.lock = root / ".whiteboard.lock"
        self.dispatch_lock = root / ".whiteboard-dispatch.lock"
        for path in (self.path, self.preview, self.lock, self.dispatch_lock):
            _check(not path.is_symlink(), "白板路径无效。")

    def stamp(self) -> str:
        try:
            info = self.path.stat()
            return f"{info.st_ino}-{info.st_mtime_ns}"
        except FileNotFoundError:
            return "empty"

    def read(self) -> dict:
        try:
            return json.loads(self.path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {
                "type": "excalidraw",
                "version": 2,
                "source": "Jinwu",
                "revision": 0,
                "author": "",
                "attribution": {},
                "elements": [],
                "files": {},
                "appState": {"viewBackgroundColor": "#ffffff"},
            }
        except ValueError as exc:
            raise ProjectWorkspaceError(
                500, "whiteboard_corrupt", "无法读取白板，请检查场景文件。"
            ) from exc

    @contextmanager
    def _writer(self):
        try:
            with FileLock(str(self.lock), timeout=5):
                yield
        except Timeout as exc:
            raise ProjectWorkspaceError(
                503, "whiteboard_busy", "白板写入繁忙，请重试。"
            ) from exc

    def write(self, data: dict, *, agent: bool = False) -> dict:
        _check(
            isinstance(data, dict) and type(data.get("revision")) is int,
            "请先读取白板版本。",
        )
        with self._writer():
            scene = self.read()
            if scene["revision"] != data["revision"]:
                raise ProjectWorkspaceError(
                    409, "whiteboard_conflict", "白板已更新，请重新读取并合并修改。"
                )
            previous = {el["id"]: el for el in scene["elements"]}
            if agent:
                changed = _apply(scene, data)
            else:
                changed = []
                scene.update(
                    elements=data.get("elements"),
                    files=data.get("files"),
                    appState={"viewBackgroundColor": data.get("background", "#ffffff")},
                )
            scene.update(
                revision=scene["revision"] + 1, author="agent" if agent else "human"
            )
            _validate(scene)
            _record_authorship(scene, previous)
            if "deliveries" in scene:
                scene["deliveries"] = {
                    key: receipt
                    for key, receipt in scene["deliveries"].items()
                    if key in scene["attribution"]
                }
            used = {el["fileId"] for el in scene["elements"] if el["type"] == "image"}
            scene["files"] = {k: v for k, v in scene["files"].items() if k in used}
            _atomic_write_json(self.path, scene)
            return {
                "revision": scene["revision"],
                "stamp": self.stamp(),
                "changed": changed,
                **(
                    {}
                    if agent
                    else {
                        "attribution": scene["attribution"],
                        "deliveries": scene.get("deliveries", {}),
                    }
                ),
            }

    def delivered(self, ids: list[str], receipt: dict) -> None:
        # A receipt changes the file stamp but not the drawing or PNG revision.
        with self._writer():
            scene = self.read()
            for key in ids:
                if key in scene.get("attribution", {}):
                    scene.setdefault("deliveries", {})[key] = receipt
            _atomic_write_json(self.path, scene)

    def save_preview(self, revision: int, png: bytes) -> None:
        _check(
            len(png) <= MAX_PREVIEW and png.startswith(b"\x89PNG\r\n\x1a\n"),
            "无效的 PNG 预览。",
        )
        with self._writer():
            if revision != self.read()["revision"]:
                raise ProjectWorkspaceError(
                    409, "whiteboard_conflict", "预览版本已过期。"
                )
            _atomic_write_json(
                self.preview,
                {"revision": revision, "data": base64.b64encode(png).decode()},
            )

    def snapshot(self, revision: int) -> str | None:
        try:
            preview = json.loads(self.preview.read_text(encoding="utf-8"))
        except (FileNotFoundError, ValueError):
            return None
        return preview["data"] if preview["revision"] == revision else None


def read_page(
    scene: dict,
    view: str,
    element_ids: list[str] | None,
    file_id: str,
    offset: int,
    created_by: str = "",
    last_edited_by: str = "",
) -> dict:
    """Page every element field, even a single stroke larger than the MCP text limit."""
    _check(offset >= 0, "offset 必须是非负整数。")
    authors = scene.get("attribution", {})

    def origin(el):
        return authors.get(
            el["id"],
            {"createdBy": "unknown", "lastEditedBy": "unknown", "editedRevision": 0},
        )

    def annotation(el):
        data = el.get("customData")
        return data.get("jw") if isinstance(data, dict) else None

    elements = scene["elements"]
    if created_by:
        elements = [e for e in elements if origin(e)["createdBy"] == created_by]
    if last_edited_by:
        elements = [e for e in elements if origin(e)["lastEditedBy"] == last_edited_by]
    if view == "notes":
        elements = [e for e in elements if annotation(e)]
    if element_ids:
        wanted = set(element_ids)

        def matches(el):
            if el["id"] in wanted:
                return True
            info = annotation(el)
            if view != "notes" or not isinstance(info, dict):
                return False
            targets = info.get("targetIds")
            return isinstance(targets, list) and any(
                isinstance(key, str) and key in wanted for key in targets
            )

        elements = [e for e in elements if matches(e)]
    result = {
        "revision": scene["revision"],
        "author": scene["author"],
        "count": len(elements),
        "background": scene["appState"]["viewBackgroundColor"],
    }
    if view == "file":
        _check(file_id in scene["files"], "请提供已有的 file_id。")
        value = scene["files"][file_id]
    elif view == "scene":
        value = elements
    else:
        fields = (
            "id",
            "type",
            "x",
            "y",
            "width",
            "height",
            "text",
            "link",
            "groupIds",
            "fileId",
            "frameId",
            "startBinding",
            "endBinding",
            "containerId",
        )
        value = [
            {
                **{k: e[k] for k in fields if e.get(k) not in (None, [])},
                **origin(e),
                **({"annotation": annotation(e)} if annotation(e) else {}),
            }
            for e in elements
        ]
    serialized = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    if len(serialized.encode()) <= 6000 and not offset:
        result[view] = value
    else:
        # Leave space for escaping and the transport envelope.
        page = serialized[offset : offset + 1800]
        result.update(
            json_fragment=page,
            offset=offset,
            next_offset=offset + len(page)
            if offset + len(page) < len(serialized)
            else None,
        )
    return result
