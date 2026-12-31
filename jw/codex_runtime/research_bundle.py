"""Portable metric replay. The host never executes an experiment from a package."""

from __future__ import annotations

import inspect
import io
import platform
from pathlib import Path
import zipfile

from pydantic import BaseModel, ConfigDict, Field

from .comparison import digest, publish, read
from .research_checks import chart


class Package(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    files: list[str] = Field(
        default_factory=list,
        max_length=40,
        description="明确允许分发的报告、代码、依赖锁文件、数据或获取索引",
    )
    limitations: str = Field(min_length=1, max_length=2000)
    reproduce: str = Field(
        min_length=1, max_length=2000, description="保存给研究者的复跑步骤，不自动执行"
    )


def bundle(root, workspace, scope, origin, package: Package):
    from .research_jobs import results, _register, _encode
    from .research_delivery import delivery_check
    from .research_history import summaries

    items = [i for i in results(root, workspace, scope) if i["kind"] != "package"]
    if not items or any(
        i["status"] not in ("completed", "compared", "review_returned", "superseded")
        for i in items
    ):
        raise ValueError("请先核对本轮作业，未完成或已失效的结果不能打包")
    artifacts = {}
    comparisons = []
    for item in items:
        comparison = item.get("comparison", {})
        if comparison:
            comparisons.append([a["path"] for a in comparison["artifacts"]])
        for f in [
            *comparison.get("artifacts", []),
            *item.get("attachments", []),
            *item.get("manifest", []),
            *item.get("outputs", []),
            *([item["report"]] if item.get("report") else []),
        ]:
            artifacts[f["path"]] = f["sha256"]
    if not comparisons:
        raise ValueError("至少需一份可复算的对照")
    payload = {}
    for path in dict.fromkeys([*package.files, *artifacts]):
        if Path(path).suffix.lower() not in {
            ".csv",
            ".npz",
            ".npy",
            ".tsv",
            ".md",
            ".json",
            ".txt",
            ".lock",
            ".toml",
            ".yml",
            ".yaml",
            ".py",
            ".r",
            ".jl",
            ".svg",
            ".png",
            ".jpg",
            ".pdf",
            ".tex",
            ".ipynb",
            ".html",
        } or any(part.startswith(".") for part in Path(path).parts):
            raise ValueError("请仅打包可分发的研究文件，其他文件请提供获取索引。")
        data = read(workspace, path)
        if digest(data) != artifacts.get(path, digest(data)):
            raise ValueError("打包时原件已变更 " + path)
        payload[path] = data
        if sum(map(len, payload.values())) > 32_000_000:
            raise ValueError("超过 32 MB，请为大文件提供获取索引")
    note = delivery_check(items, scope.get("goal", ""))
    payload["research.json"] = _encode(
        dict(
            goal=scope.get("goal"),
            review=note,
            steps=package.model_dump(),
            jobs=items,
            studies=[
                i
                for i in summaries(root, workspace, scope["thread_id"])
                if i["kind"] == "study"
                and i.get("attachments", [{}])[0].get("path") in artifacts
            ],
            host_python=platform.python_version(),
            comparisons=comparisons,
        )
    ).encode()
    payload["README.md"] = (
        "# 金乌科研复算包\n\n解压后在本目录运行 `python3 -I reproduce.py`。仅使用标准库复算配对指标、核验对照图，不执行附带的研究代码。\n\n"
        "## 原实验复跑说明\n\n"
        + package.reproduce
        + "\n\n## 限制\n\n"
        + package.limitations
        + "\n\n"
        + "\n".join(note["issues"])
        + "\n\n文件对应关系、运行记录与复核状态见 research.json，逐项指纹见 hashes.json。"
    ).encode()
    payload["reproduce.py"] = (
        inspect.getsource(replay)
        + "\n\nimport math\nfrom html import escape\n"
        + inspect.getsource(chart)
        + "\nreplay()\n"
    ).encode()
    payload["hashes.json"] = _encode(
        {k: digest(v) for k, v in payload.items()}
    ).encode()
    archive = io.BytesIO()
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as z:
        for path, content in sorted(payload.items()):
            z.writestr(
                zipfile.ZipInfo(path), content, compress_type=zipfile.ZIP_DEFLATED
            )
    raw = archive.getvalue()
    if len(raw) > 8_000_000:
        raise ValueError("压缩后超过 8 MB，请缩小打包范围")
    file = publish(workspace, "research-" + digest(raw)[:20] + ".zip", raw)
    return _register(
        root,
        workspace,
        scope,
        origin,
        "package",
        dict(name="可复现实验包", digest=file["sha256"]),
        0,
        dict(
            status="completed",
            attachments=[file],
            delivery=note,
            manifest=[
                dict(path=p, sha256=digest(payload[p]))
                for p in dict.fromkeys([*package.files, *artifacts])
            ],
        ),
    )


def replay():
    import csv
    import hashlib
    import json
    import math
    from pathlib import Path
    from statistics import fmean

    for name, expected in json.loads(Path("hashes.json").read_bytes()).items():
        if hashlib.sha256(Path(name).read_bytes()).hexdigest() != expected:
            raise ValueError("Checksum mismatch: " + name)
    for files in json.loads(Path("research.json").read_bytes())["comparisons"]:
        report = json.loads(Path(files[1]).read_bytes())
        request = report["request"]

        def load(name):
            with open(name, encoding="utf-8-sig", newline="") as f:
                if name.endswith(".json"):
                    return {"aggregate": json.load(f)}
                rows = csv.DictReader(
                    f, delimiter="\t" if name.endswith(".tsv") else ","
                )
                return {
                    r[request["id_column"]].strip(): r
                    for r in rows
                    if r[request["id_column"]].strip()
                    not in report["checks"]["excluded"]
                }

        base, after = map(load, files[2:4])
        if base.keys() != after.keys():
            raise ValueError("Unpaired samples")
        for metric in report["metrics"]:
            key = metric["name"]
            a, b = [
                fmean(float(table[i][key]) for i in base) for table in (base, after)
            ]
            if not all(
                math.isclose(value, metric[k], abs_tol=1e-12)
                for k, value in zip(("baseline", "candidate", "delta"), (a, b, b - a))
            ):
                raise ValueError("Metric mismatch " + key)
            print(key, a, b, b - a)
        for frame in report["frames"]:
            for k in request["directions"]:
                if frame["baseline"][k] != float(base[frame["id"]][k]) or frame[
                    "candidate"
                ][k] != float(after[frame["id"]][k]):
                    raise ValueError("Frame mismatch")
        data = chart(
            report["metrics"], report["frames"], len(base), report["checks"]["excluded"]
        )
        if data != Path(files[4]).read_bytes():
            raise ValueError("Figure mismatch")
        Path("replayed-" + Path(files[4]).name).write_bytes(data)
    print("Verified")
