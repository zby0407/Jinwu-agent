"""Project-scoped, opt-in full-disk replays using the installed research code."""

import argparse
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
from pathlib import Path

from jw.tasks.service import open_beneath

from .research_control import current_scope, tool_denial

SCRIPT = (
    Path(__file__).resolve().parents[1]
    / "subagents/solar/skills/solar-flare-forecasting/scripts/flare_protocol.py"
)
INPUT = re.compile(
    r"(?:catalog/sci_xrsf-l2-flrpt_geo_y(\d{4})_v[\d-]+\.csv|xrs/sci_xrsf-l2-avg1m_g\d+_y(\d{4})_v[\d-]+\.nc)"
)


def directive(scope, workspace):
    text = f"{scope.get('goal', '')}\n{scope.get('request', '')}"
    from .research_control import forecast_table_request

    if forecast_table_request(scope):
        tables = [path for path in scope["inputs"] if path.lower().endswith(".csv")]
        return f"""
<flare_table>
优先检查附件表头与用户说明。候选路径 {json.dumps(tables, ensure_ascii=False)}。
若为两版 SHAP、AR 强信号和再发标签的历史 M+ 表，按用户要求复算过线补报或复核时，直接调用 jw_flare_table_audit。不要另找旧基线或训练。
forecasts 用预报表，events 仅在授权了起始时间表时传。缺事件表就只报窗口，不猜 valid 的物理定义。默认执行历史规则（48 小时结算、余量大于 8、每千个已结算阴性窗一个补报名额、全日面再发间隔不超过 72 小时），与用户口径不符时明确差异。
{"需要报告时设 save_report=true，交付返回的 artifact 并沿用其中数字。" if scope["mode"] == "execute" else "只读复核，save_report=false。"}只有用户要求额外比较排序时才设 compare=true。
区分逐年误报、累计预算与未结算报警，报告任何中途超限。原表无法核实上游泄漏。缺字段或数据时说明影响。
</flare_table>"""
    if not (
        scope.get("flare_reuse")
        or scope.get("flare_contrast")
        or scope.get("flare_investigate")
        or re.search("耀斑|solar flare", text, re.I)
        and re.search("全日面|全太阳|full.disk|C1.0|M1.0|C\\+|M\\+", text, re.I)
    ):
        return ""
    from .process import default_runtime_state_dir

    root = Path(
        os.environ.get("JW_CODEX_RUNTIME_STATE_DIR") or default_runtime_state_dir()
    )
    parent = selected(root, workspace.parent.parent) if workspace else None
    if scope.get("flare_swarm"):
        from .flare_swarm import INSTRUCTION, DEEP_INSTRUCTION

        return DEEP_INSTRUCTION if scope.get("flare_deep") else INSTRUCTION
    if scope.get("flare_investigate"):
        return f"""
<flare_replay>
仅限已查看的历史全日面 C+/M+ 研究。先 jw_flare_replay(action="inspect")。未绑定研究版、授权不足、blocked 或证据不足则停止说明；不用其他工具、文件、脚本、外部服务或代理。
若 investigation_authorized，调用 jw_flare_replay(action="investigate",source="baseline")。检查与问题相关的误报、漏报、近期状态、首发或跨年差异。区分不同解释需要证据，不足时不要凑假设。重叠窗口不是独立事件。
{"若 trial_authorized，自选一个最值得区分的单因素干预或因证据不足停止。一次调用 action=trial，source=baseline，照抄本次 diagnosis_id、所选 option，提交 hypothesis（可证伪预期）和 rationale（公开简述诊断数字、替代解释及取舍）；不要传内部推理。读回结果后比较父版和简单对照，按预设门槛决定是否保留，不调参补跑。" if scope.get("flare_trial") else "只诊断，不执行 trial。"}
首发分母只用完整覆盖数；Brier 越低越好。基率不是排序能力，不能凭基率断言不可分或凭一项失败认定物理原因。
用户查数字时，只回答所问的数和必要口径，答完即止。不要延伸到背景任务，也不要替读者评价业务价值。只有在解释实验时才展开对照与取舍。历史复算不判定验收成败。
</flare_replay>"""
    source = "baseline" if scope.get("flare_baseline") else "current"
    return f"""
<flare_replay>
仅用于历史全日面 24h C+/M+，不是实时发报。当前项目已登记基线：{parent.name[:12] if parent else "无"}。项目 Python：{sys.executable}。
需要实际回放或复核时，先调用 jw_flare_replay(action="inspect")，已有源先用该工具，勿用系统 Python、联网安装或重写脚本。以下限制仅指本工具的已冻结历史协议，不改变其他明确授权的新实验。
本轮来源 source="{source}"；{"已授权一次 action=contrast，直接执行；只加近期事件指示量，复现失败或样本不足就停止。" if scope.get("flare_contrast") else "只可 action=diagnose 复核既有回放，不自行训练新对照。"}
若本任务没有可用材料且存在项目基线，提示用户新消息单列“复用耀斑项目基线”；增加一次对照还须单列“授权一轮耀斑对照”。不隐式读取其他任务。若用户要的是解释而非执行，不启动训练。
若想诊断已登记的研究版或自主选择一次实验，在复用指令后另加“诊断耀斑研究版”或“授权一轮耀斑自主实验”，不与固定对照并用。
要先检索文献并让同模型的三路提案并行对照，可在复用指令后单列“授权一轮耀斑并行研究”，与单实验互斥。
若要在此基础上读方法与实验章节、参考项目研究记录、跨方案质疑并试验新模型，改用“授权一轮耀斑深度研究”。
limited 只表示流程验证。区分概率、报警和首次预警，按问题选用有意义的对照。复算不等于独立科学审查。
</flare_replay>"""


def registry(root: Path, project: Path) -> Path:
    key = hashlib.sha256(str(project.resolve()).encode()).hexdigest()
    return root / "flare-baselines" / key


def selected(root: Path, project: Path) -> Path | None:
    return _selected(registry(root, project))


def selected_study(parent: Path) -> Path | None:
    return _selected(parent / "studies")


def _selected(folder):
    try:
        key = (folder / "selected").read_text().strip()
    except FileNotFoundError:
        return None
    if not re.fullmatch("[a-f0-9]{64}", key):
        raise ValueError("无效的基线指纹")
    return folder / key


def _copy(root, relative, target, limit):
    with os.fdopen(open_beneath(root, relative.parts), "rb") as source:
        info = os.fstat(source.fileno())
        if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= limit:
            raise ValueError("invalid replay file")
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open("xb") as output:
            shutil.copyfileobj(source, output)


def _stage(folder, inputs, replay, *, legacy=False):
    prefix = "xrs_ablation_" if legacy else ""
    src, sub = replay
    name = f"{prefix}receipt.json"
    target = folder / "replay" / name
    _copy(src, sub / name, target, 1_000_000)
    raw = target.read_bytes()
    manifest = json.loads(raw)["input_sha256"]
    if not isinstance(manifest, dict) or not 2 <= len(manifest) <= 102:
        raise ValueError("invalid input manifest")
    name = f"{prefix}predictions.csv"
    _copy(src, sub / name, folder / "replay" / name, 32_000_000)
    src, sub = inputs
    for item in manifest:
        match = INPUT.fullmatch(item)
        if not match or not 1970 <= int(match[1] or match[2]) <= 2020:
            raise ValueError("不读取预留期或非年度快照")
        _copy(src, sub / item, folder / "inputs" / item, 64_000_000)
    return hashlib.sha256(raw).hexdigest()


def _compute(
    folder,
    output=None,
    *,
    legacy=False,
    contrast=False,
    study=None,
    plan=None,
    preflight=False,
):
    cmd = [
        str(SCRIPT),
        str(folder / "inputs"),
        str(folder / "replay"),
    ]
    if study:
        cmd = [str(SCRIPT.with_name("flare_iteration.py")), str(folder), str(study)]
        if plan:
            cmd.extend(["--plan", str(plan)])
        if preflight:
            cmd.append("--preflight")
    if legacy:
        cmd.append("--legacy")
    if contrast:
        cmd.append("--add-recent")
    if output:
        cmd.extend(["--output", str(output)])
    proc = subprocess.run(
        [sys.executable, "-E", "-s", "-B", "-X", "utf8", *cmd],
        cwd=SCRIPT.parent,
        capture_output=True,
        encoding="utf-8",
        timeout=180,
    )
    if proc.returncode:
        error = proc.stderr.strip().splitlines()
        raise ValueError(error[-1][:300] if error else "回放未完成")
    return json.loads(proc.stdout)


def _study_snapshot(source, target):
    for name, limit in (("receipt.json", 1_000_000), ("predictions.csv", 32_000_000)):
        _copy(source, Path(name), target / name, limit)
    raw = (target / "receipt.json").read_bytes()
    if (
        json.loads(raw)["predictions_sha256"]
        != hashlib.sha256((target / "predictions.csv").read_bytes()).hexdigest()
    ):
        raise ValueError("研究预测指纹不匹配")
    return hashlib.sha256(raw).hexdigest()


def register_study(root, project, study):
    parent = selected(root, project)
    if not parent:
        raise ValueError("请先登记项目基线")
    folder = parent / "studies"
    folder.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=folder) as d:
        stage = Path(d) / "snapshot"
        key = _study_snapshot(study, stage)
        existing = folder / key
        report = _compute(parent, study=existing if existing.exists() else stage)
        if (
            report["status"] != "ok"
            or report["parent_sha256"] != key
            or report["baseline_sha256"] != parent.name
        ):
            raise ValueError("研究版校验失败")
        if not existing.exists():
            stage.rename(existing)
        marker = Path(d) / "selected"
        marker.write_text(key)
        marker.replace(folder / "selected")
    return key


def register(root, project, inputs, replay):
    folder = registry(root, project)
    folder.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=folder) as d:
        stage = Path(d) / "snapshot"
        key = _stage(stage, (inputs, Path()), (replay, Path()))
        report = _compute(stage)
        if report["status"] != "ok" or report["parent_sha256"] != key:
            raise ValueError("样本或校验不合格，不能作为项目基线")
        if not (folder / key).exists():
            stage.rename(folder / key)
        elif _compute(folder / key)["parent_sha256"] != key:
            raise ValueError("登记快照与原始回执不一致")
        marker = Path(d) / "selected"
        marker.write_text(key)
        marker.replace(folder / "selected")
    return key


def _fmt(value):
    return "未定义" if value is None else f"{value:.3f}"


def annotation(report):
    diag = report["diagnostics"]
    model = report["candidate"]
    name = "通量加近期事件" if model == "flux_recent" else "通量加分钟序列"
    limited = report["status"] == "limited"
    m = diag["m"]
    c = diag["c"]
    first = m["episodes"]
    count = first["fully_covered"]
    hits = first["models"][model]["hits"]
    base_hits = first["models"]["flux"]["hits"]
    tss = m["test"][model]["tss"]
    ref = m["test"]["flux"]["tss"]
    interval = m["paired_vs_flux"]["tss"]
    cap = report["pofd_cap"]
    pofd = m["test"][model]["pofd"]
    better = bool(
        not limited
        and interval
        and interval[0] > 0
        and hits > base_hits
        and pofd is not None
        and pofd <= cap
    )
    if limited:
        decision = "先补齐历史和独立事件簇，不扩展模型。"
    elif model == "flux_recent":
        decision = (
            "保留为探索性候选，等待独立时段验证。"
            if better
            else "尚未同时通过首发、误报与技能增益检查，停止扩展。"
        )
    else:
        decision = "建议固定通量统计，仅增加过去 24 小时同级事件指示量。"
    return {
        "type": "research",
        "scope": "exploratory",
        "diagnosis": {
            "summary": f"{name}：C+ TSS {_fmt(c['test'][model]['tss'])}，M+ TSS {_fmt(tss)}，M+ 首发命中 {hits}/{count}。",
            "detail": f"M+ Brier {_fmt(m['test'][model]['brier'])}，无事件误报率 {_fmt(pofd)}，开发上限 {_fmt(cap)}。"
            + "；".join(report["limitations"]),
            "evidence": f"diagnostics.c/m.test.{model}，m.episodes（静默超过 72 h，四窗完整）",
        },
        "hypotheses": [
            {
                "summary": f"{name}是否比单用通量统计提高 M+ TSS？",
                "detail": f"对照 {_fmt(ref)} → 候选 {_fmt(tss)}；按月配对的 TSS 差值 95% 区间 "
                + (
                    f"[{_fmt(interval[0])}, {_fmt(interval[1])}]"
                    if interval
                    else "证据不足，未估计"
                ),
                "status": "inconclusive"
                if limited or not interval or interval[0] <= 0 <= interval[1]
                else ("supported" if interval[0] > 0 else "unsupported"),
                "evidence": "diagnostics.m.paired_vs_flux.tss",
            },
            {
                "summary": "新增信息是否命中了更多 M+ 首发？",
                "detail": f"通量统计 {base_hits}/{count} → 候选 {hits}/{count}。仅为本样本计数，不代表泛化。",
                "status": "inconclusive"
                if limited
                else ("supported" if hits > base_hits else "unsupported"),
                "evidence": "diagnostics.m.episodes.models",
            },
        ],
        "lineage": {
            "summary": f"父回执 {report['parent_sha256'][:12]}，签发前滞后 {report['lag_minutes']} 分钟。",
            "detail": "训练、校准、选阈、测试及结束边界："
            + " / ".join(report["boundaries_utc"])
            + "。只用于历史探索，不是盲测。",
            "evidence": "parent_sha256, input_sha256, boundaries_utc",
        },
        "decision": {
            "summary": decision,
            "detail": "仅当 M+ 首发命中增加、TSS 差的区间下界大于零且误报不超上限时保留候选。建议不构成下一轮授权。",
            "evidence": "diagnostics.m.episodes, paired_vs_flux, pofd_cap",
        },
    }


def _authorize(workspace, thread_id, scope):
    if (
        not scope.get("research")
        or scope.get("thread_id") != thread_id
        or scope.get("mode") not in {"execute", "review"}
        or current_scope(workspace, thread_id) != scope
    ):
        raise ValueError("科研轮次无效")
    reason = tool_denial(scope, workspace, "jw_flare_replay")
    if reason:
        raise ValueError(reason)


def _reserve(root, scope):
    lock = root / "flare-contrasts" / scope["scope_id"]
    lock.parent.mkdir(parents=True, exist_ok=True)
    try:
        lock.mkdir()
    except FileExistsError:
        raise ValueError("本轮对照额度已用，未重复执行") from None
    return lock


def _study_run(root, workspace, scope, parent, study, action, proposal, *, legacy_card):
    from .flare_findings import study_payload
    from jw.skill_settings import disabled_skill_names

    trial = action == "trial"
    if (
        not scope.get("flare_investigate")
        or not study
        or study.name != scope.get("flare_study")
    ):
        raise ValueError("本轮没有绑定已核验的研究版")
    if trial and (not scope.get("flare_trial") or scope["mode"] != "execute"):
        raise ValueError("本轮未授权自主实验")
    audit = root / "flare-diagnoses" / (scope["scope_id"] + ".json")
    swarm = scope.get("flare_swarm")
    if swarm:
        from . import flare_swarm

        folder = root / "flare-swarms" / scope["scope_id"]
        review = flare_swarm.literature(folder)
    plan = None
    if trial:
        if not audit.is_file():
            raise ValueError("请先在本轮完成 investigate 诊断")
        prior = json.loads(audit.read_bytes())
        if (
            prior["diagnosis_id"] != proposal["diagnosis_id"]
            or prior["parent_sha256"] != study.name
            or prior["baseline_sha256"] != parent.name
        ):
            raise ValueError("计划未引用本次诊断")
        if proposal["option"] not in prior["options"] or not all(
            5 <= len(proposal[field].strip()) <= 500
            for field in ("hypothesis", "rationale")
        ):
            raise ValueError("需要可用的 option、可证伪假设及选择依据（各 5–500 字）")
        plan = {**proposal, **prior}
    with tempfile.TemporaryDirectory(dir=root) as d:
        folder = Path(d)
        snapshot = folder / "snapshot"
        child = folder / "study"
        if (
            _study_snapshot(study, child) != study.name
            or _stage(snapshot, (parent, Path("inputs")), (parent, Path("replay")))
            != parent.name
        ):
            raise ValueError("研究版或基线回执已变化")
        _authorize(workspace, scope["thread_id"], scope)
        path = None
        if trial:
            path = _reserve(root, scope) / "plan.json"
            path.write_text(
                json.dumps(plan, ensure_ascii=False, indent=2), encoding="utf-8"
            )
        output = folder / "result" if scope["mode"] == "execute" else None
        report = _compute(snapshot, output, study=child, plan=path)
        if (
            report["status"] != "ok"
            or report["baseline_sha256"] != parent.name
            or report["parent_sha256"] != study.name
            or report["plan"] != plan
            or selected(root, workspace.parent.parent) != parent
            or selected_study(parent) != study
        ):
            raise ValueError("研究版本或计划已变化")
        _authorize(workspace, scope["thread_id"], scope)
        disabled = disabled_skill_names()
        if "solar-flare-forecasting" in disabled:
            raise ValueError("耀斑预测技能已停用")
        payload = study_payload(
            report, genui=legacy_card and not swarm and "genui" not in disabled
        )
        if not trial and not scope.get("flare_trial") and not swarm:
            payload.pop("options")
            payload.pop("policy")
        _publish(workspace, output, report, payload)
        if not trial and (scope.get("flare_trial") or swarm):
            digest = payload["receipt_sha256"]
            payload["diagnosis_id"] = hashlib.sha256(
                (scope["scope_id"] + digest).encode()
            ).hexdigest()[:20]
            record = {
                k: report[k]
                for k in (
                    "parent_sha256",
                    "baseline_sha256",
                    "options",
                    "code_sha256",
                    "policy",
                )
            }
            record.update(diagnosis_id=payload["diagnosis_id"], diagnosis_sha256=digest)
            if swarm:
                flare_swarm.prepare(payload, record, review)
            audit.parent.mkdir(parents=True, exist_ok=True)
            pending = folder / "diagnosis.json"
            pending.write_text(json.dumps(record, ensure_ascii=False), encoding="utf-8")
            pending.replace(audit)
        return payload


def execute(
    root,
    workspace,
    thread_id,
    action,
    source,
    *,
    diagnosis_id="",
    option="",
    hypothesis="",
    rationale="",
    panel_id="",
    designs=None,
    legacy_card=True,
):
    from jw.skill_settings import disabled_skill_names

    scope = current_scope(workspace, thread_id)
    _authorize(workspace, thread_id, scope)
    if workspace.parent.name != "runs" or workspace.parents[2].name != "projects":
        raise ValueError("仅支持项目工作区")
    if action not in {
        "inspect",
        "diagnose",
        "contrast",
        "investigate",
        "trial",
        "survey",
        "brainstorm",
        "critique",
        "swarm",
    } or source not in {
        "current",
        "baseline",
    }:
        raise ValueError("unknown replay request")
    disabled = disabled_skill_names()
    if "solar-flare-forecasting" in disabled:
        raise ValueError("耀斑预测技能已停用")
    parent = selected(root, workspace.parent.parent)
    study = selected_study(parent) if parent and scope.get("flare_study") else None
    bound = bool(
        study
        and scope.get("flare_reuse")
        and scope.get("flare_investigate")
        and scope.get("flare_baseline") == parent.name
        and scope.get("flare_study") == study.name
    )
    legacy = (
        not (workspace / "work/replay/receipt.json").is_file()
        and (workspace / "deliverables/xrs_ablation_receipt.json").is_file()
    )
    if action == "inspect":
        from importlib.util import find_spec

        return {
            "status": "inspected",
            "baseline": parent.name if parent else None,
            "current": "legacy"
            if legacy
            else (
                "replay" if (workspace / "work/replay/receipt.json").is_file() else None
            ),
            "missing": [
                pkg
                for pkg in ("numpy", "sklearn", "pandas", "netCDF4")
                if find_spec(pkg) is None
            ],
            "python": sys.version.split()[0],
            "reuse_authorized": bool(scope.get("flare_reuse")),
            "contrast_authorized": bool(scope.get("flare_contrast")),
            "study": study.name if bound else None,
            "investigation_authorized": bound,
            "deep_authorized": bound
            and bool(scope.get("flare_deep"))
            and not (root / "flare-contrasts" / scope["scope_id"]).exists(),
            "swarm_authorized": bound
            and bool(scope.get("flare_swarm"))
            and not (root / "flare-contrasts" / scope["scope_id"]).exists(),
            "trial_authorized": bound
            and bool(scope.get("flare_trial"))
            and not (root / "flare-contrasts" / scope["scope_id"]).exists(),
        }
    if action in {"survey", "brainstorm", "critique", "swarm"}:
        if not (
            bound
            and source == "baseline"
            and scope.get("flare_swarm")
            and scope["mode"] == "execute"
        ):
            raise ValueError("本轮未授权并行研究，须显式绑定项目研究版")
        if action == "critique" and not scope.get("flare_deep"):
            raise ValueError("交叉质疑需要当轮深度研究授权")
        from .flare_swarm import execute_swarm

        return execute_swarm(
            root,
            workspace,
            scope,
            parent,
            study,
            action,
            diagnosis_id,
            rationale,
            panel_id,
            designs,
        )
    if scope.get("flare_investigate") and action not in {"investigate", "trial"}:
        raise ValueError("研究版只允许 investigate 和获授权的 trial")
    contrast = action == "contrast"
    if contrast and (scope["mode"] != "execute" or not scope.get("flare_contrast")):
        raise ValueError("本轮未授权追加对照")
    if source == "baseline":
        if (
            not scope.get("flare_reuse")
            or parent is None
            or scope.get("flare_baseline") != parent.name
        ):
            raise ValueError("请明确复用已登记的项目基线；不能隐式跨任务导入")
        legacy = False
    if action in {"investigate", "trial"}:
        if source != "baseline" or not bound:
            raise ValueError("本轮未授权复用研究版，须明确绑定 source=baseline")
        return _study_run(
            root,
            workspace,
            scope,
            parent,
            study,
            action,
            dict(
                diagnosis_id=diagnosis_id,
                option=option,
                hypothesis=hypothesis,
                rationale=rationale,
            ),
            legacy_card=legacy_card,
        )
    if contrast:
        _reserve(root, scope)
    with tempfile.TemporaryDirectory(dir=root) as d:
        folder = Path(d)
        if source == "baseline":
            snapshot = parent
            key = parent.name
        else:
            snapshot = folder
            inputs = Path("work/replay_inputs" if legacy else "inputs")
            replay = Path("deliverables" if legacy else "work/replay")
            key = _stage(
                snapshot, (workspace, inputs), (workspace, replay), legacy=legacy
            )
        output = folder / "result" if scope["mode"] == "execute" else None
        report = _compute(snapshot, output, legacy=legacy, contrast=contrast)
        if report["parent_sha256"] != key:
            raise ValueError("父回执指纹发生变化")
        _authorize(workspace, thread_id, scope)
        payload = {
            k: report[k]
            for k in (
                "status",
                "limitations",
                "candidate",
                "parent_sha256",
                "development",
                "scientific_acceptance",
            )
        }
        if legacy_card and "genui" not in disabled:
            payload["research_genui"] = annotation(report)
        payload["diagnostics"] = {
            k: {s: g[s] for s in ("test", "episodes", "thresholds", "paired_vs_flux")}
            for k, g in report["diagnostics"].items()
        }
        candidate = report["candidate"]
        for level, group in report["diagnostics"].items():
            payload["diagnostics"][level]["candidate_slices"] = {
                k: {
                    key: values[candidate][key]
                    for key in ("n", "positive", "auc", "brier", "tss", "pofd")
                }
                for k, values in {
                    **group["years"],
                    "recent": group["recent"],
                    "quiet": group["quiet"],
                }.items()
            }
        return _publish(workspace, output, report, payload)


def _publish(
    workspace, output, report, payload, files=("diagnostics.json", "predictions.csv")
):
    if output:
        digest = hashlib.sha256((output / "diagnostics.json").read_bytes()).hexdigest()
        dest = workspace / "deliverables"
        dest.mkdir(exist_ok=True)
        if dest.is_symlink() or dest.resolve().parent != workspace:
            raise ValueError("invalid output directory")
        run = dest / f"flare-{digest[:16]}"
        if not run.exists():
            with tempfile.TemporaryDirectory(dir=dest) as staging:
                shutil.copytree(output, Path(staging) / "result")
                (Path(staging) / "result").rename(run)
        for file in files:
            with os.fdopen(
                open_beneath(workspace, ("deliverables", run.name, file)), "rb"
            ) as src:
                if (
                    hashlib.file_digest(src, "sha256").digest()
                    != hashlib.sha256((output / file).read_bytes()).digest()
                ):
                    raise ValueError("output hash mismatch")
        payload["artifacts"] = [f"deliverables/{run.name}/{name}" for name in files]
    else:
        digest = hashlib.sha256(
            json.dumps(
                report, sort_keys=True, ensure_ascii=False, allow_nan=False
            ).encode()
        ).hexdigest()
    payload["receipt_sha256"] = digest
    return payload


if __name__ == "__main__":
    from .process import default_runtime_state_dir

    parser = argparse.ArgumentParser(
        description="Register an explicitly selected, verified local full-disk baseline."
    )
    parser.add_argument("project", type=Path)
    parser.add_argument("inputs", type=Path, nargs="?")
    parser.add_argument("replay", type=Path, nargs="?")
    parser.add_argument("--study", type=Path)
    args = parser.parse_args()
    if args.study and not args.inputs and not args.replay:
        print(register_study(default_runtime_state_dir(), args.project, args.study))
    elif args.inputs and args.replay and not args.study:
        print(
            register(
                default_runtime_state_dir(), args.project, args.inputs, args.replay
            )
        )
    else:
        parser.error("provide either inputs and replay, or --study DIRECTORY")
