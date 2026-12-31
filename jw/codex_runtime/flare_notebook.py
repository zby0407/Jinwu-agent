"""Project-local observations derived from verified flare experiments, never model prose."""

import argparse
import csv
import hashlib
import json
import math
import re
from bisect import bisect_right
from collections import Counter
from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from jw.workspaces import _atomic_write_json
from .flare_replay import registry, selected, selected_study


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def notebook(root, project, study):
    return root / "flare-notebook" / registry(root, project).name / study.name


def _rank_diagnostic(data):
    fields = ["fp", "hits", "hits_12h", "slice_fp", "slice_fn"]

    def counts(stats):
        return [stats[k] for k in fields] if stats else None

    result = dict(
        fields=fields,
        fixed_missing_candidate=counts(data["full"]["common_fallback"]["candidate"]),
        cycle_status=data["cycles"]["status"],
        cycles={},
    )
    for name in ("full", "observed", "clean"):
        group = data[name]
        result[name] = {
            k: group[k]
            for k in ("n", "budget", "fully_covered", "slice_n", "slice_positive")
        }
        parent, candidate = (
            group["slice_scores"][m]["auc"] for m in ("parent", "candidate")
        )
        result[name]["slice_auc_delta_vs_parent"] = (
            round(candidate - parent, 6) if parent is not None else None
        )
        for model, stats in group["ranked"].items():
            if name == "full" or model in ("parent", "candidate"):
                result[name][model] = counts(stats)
    for cycle, period in data["cycles"]["periods"].items():
        stats = period["models"]["parent"]
        bounds = period["paired_vs_parent"]["tss"]
        result["cycles"][cycle] = dict(
            start=period["first"][:10],
            end=period["last"][:10],
            n=stats["n"],
            positive=stats["positive"],
            fully_covered=period["fully_covered"],
            tss_delta_ci=[round(v, 5) for v in bounds] if bounds else None,
        )
    return result


def lesson(report):
    """Describe the measured contrast, never the truth of the proposed mechanism."""
    target = report["plan"]["target"]
    group = report["levels"][target[-1]]
    result = report["decision"]
    evidence = report.get("failure_evidence")
    if not evidence:
        return {"finding": "旧回执缺少按信号可用性拆分的对照，无法归因。"}

    def delta(scores, ref):
        return {k: scores["candidate"][k] - scores[ref][k] for k in ("fp", "fn")}

    observed = evidence["target_with_signal"]
    changes = evidence["changes_vs"]
    vs = {ref: delta(observed, ref) for ref in changes}
    total = delta(evidence["target_scores"], "pooled")
    missing = {k: v - vs["pooled"][k] for k, v in total.items()}
    n = evidence["signal_available"]
    pos = evidence["observed_positives"]
    checks = result["checks"]
    primary, guard = ("fn", "fp") if target == "quiet_c" else ("fp", "fn")
    improved = vs["pooled"][primary] < 0 and vs["pooled"][guard] <= 0
    if not 0 < pos < n:
        finding = "有效观测缺少正例或负例，先补齐数据，不能判断信号能否区分事件。"
    elif changes["pooled"].get("changed_probabilities_when_observed") == 0:
        finding = (
            "有效观测上概率与统一校准相同，未形成预测差异；先检查输入变化和概率截断。"
        )
    elif changes["pooled"].get("changed_alerts_when_observed") == 0:
        finding = "有效观测上报警未变，当前工作点无法检验报警收益；核对概率排序与选阈。"
    elif checks["pooled"]["目标切片改善"] and not improved:
        finding = "计入缺测回退窗才达到切片目标，需分离阈值变化和新增信号的作用。"
    elif result["retain_for_research"]:
        finding = "通过探索门槛，仍需未查看时段确认。"
    elif all(c["目标切片改善"] for c in checks.values()):
        finding = "相对两个对照均改善目标切片，但未通过全部保留条件；先检查首发、总体表现和不确定性。"
    elif vs["pooled"][primary] * vs["pooled"][guard] < 0:
        finding = "有效观测上减少一种错误却增加另一种，需在相同报警代价下比较。"
    else:
        finding = "当前方案未同时改善两个对照的目标切片；结果只约束本次设计，不能否定物理机制。"
    if 0 < pos < n:
        for control, label in (
            ("unordered", "时间顺序"),
            ("linear_signal", "非线性结构"),
        ):
            if control in vs and not any(vs[control].values()):
                finding += f"有效观测上误报和漏报总数与消融对照相同，尚未显示{label}的额外报警收益。"
    record = dict(
        finding=finding,
        target_n=evidence["target_n"],
        observed_n=n,
        observed_positives=pos,
        observed_delta_vs=vs,
        fallback_delta_vs_pooled=missing,
        observed_auc_delta_vs_pooled=changes["pooled"]["auc_delta_when_observed"],
        overall_tss_interval_vs_pooled=group["family_intervals"]["pooled"]["tss"],
    )
    if "sensitivity" in report:
        record["rank_diagnostic"] = _rank_diagnostic(report["sensitivity"])
    if report["plan"].get("model") in ("dual", "tri"):
        full = report["sensitivity"]["full"]
        locked = full["locked"]
        record["locked_fn_first_windows_vs_other"] = {
            m: [s["first_window_fn"], s["other_positive_fn"]] for m, s in locked.items()
        }
        if "at_dual_threshold" in full:
            record["at_dual_threshold"] = {
                m: {k: s[k] for k in ("fp", "fn", "hits", "hits_12h")}
                for m, s in full["at_dual_threshold"].items()
            }
            early = {
                m: {t for t, h in s["leads_hours"].items() if h >= 12}
                for m, s in locked.items()
            }
            lost = early["parent"] - early["dual"]
            record["locked_early"] = dict(
                missed_by_dual=len(lost),
                recovered=len(lost & early["candidate"]),
                lost_vs_dual=len(early["dual"] - early["candidate"]),
                new_vs_both=len(early["candidate"] - early["parent"] - early["dual"]),
            )
    return record


def _read_run(lock, study):
    if not re.fullmatch("[0-9a-f]{32}", lock.name):
        raise ValueError("无效实验索引")
    folder = lock / "summary"
    manifest = json.loads((folder / "diagnostics.json").read_bytes())
    plan = json.loads((folder / "plan.json").read_bytes())
    digest = hashlib.sha256(
        json.dumps(plan, ensure_ascii=False, sort_keys=True, allow_nan=False).encode()
    ).hexdigest()
    if (
        manifest["status"] not in ("ok", "limited")
        or manifest["plan_sha256"] != digest
        or manifest["parent_sha256"] != study.name
        or plan["parent_sha256"] != study.name
        or plan["baseline_sha256"] != study.parent.parent.name
    ):
        raise ValueError("研究结果与登记版本不匹配")
    entries = []
    incomplete = []
    for b in manifest["branches"]:
        target = b["target"]
        if target not in ("quiet_c", "active_m", "inside_m"):
            raise ValueError("未知实验目标")
        if b["status"] == "failed":
            incomplete.append(
                dict(
                    target=target,
                    model=b.get("model", "linear"),
                    signal=b["signal"],
                    hypothesis=b["hypothesis"],
                    error=b["error"],
                )
            )
            continue
        result = lock / target / "result"
        diag = result / "diagnostics.json"
        raw = json.loads(diag.read_bytes())
        if (
            sha(diag) != b["receipt_sha256"]
            or raw["plan"]["plan_sha256"] != digest
            or raw["predictions_sha256"] != sha(result / "predictions.csv")
            or raw["plan"]["target"] != target
            or raw["plan"]["signal"] != b["signal"]
        ):
            raise ValueError("研究原件变化，不能作为已验证历史")
        level = raw["levels"][target[-1]]
        a, c = level["test"]["parent"], level["test"]["candidate"]
        episodes = level["episodes"]["models"]
        entries.append(
            dict(
                target=target,
                hypothesis=raw["plan"]["hypothesis"],
                untested_idea=raw["plan"].get("future"),
                model=raw["plan"].get("model", "linear"),
                signal=b["signal"],
                tested_controls=[
                    name
                    for key, name in (("linear_signal", "linear"), ("dual", "dual"))
                    if key in level["test"]
                ],
                lesson=lesson(raw),
                fp_change=c["fp"] - a["fp"],
                fn_change=c["fn"] - a["fn"],
                first_change=episodes["candidate"]["hits"] - episodes["parent"]["hits"],
                first_12h_change=episodes["candidate"]["hits_12h"]
                - episodes["parent"]["hits_12h"],
                tss_change=round(c["tss"] - a["tss"], 5),
                kept=raw["decision"]["retain_for_research"],
                failed={
                    name: [k for k, v in checks.items() if not v]
                    for name, checks in raw["decision"]["checks"].items()
                },
                receipt=b["receipt_sha256"],
            )
        )
    return entries, incomplete


def remember(root, project, study, lock):
    entries, incomplete = _read_run(lock, study)
    if entries or incomplete:
        key = sha(lock / "summary/diagnostics.json")
        _atomic_write_json(
            notebook(root, project, study) / "runs" / (key + ".json"),
            dict(scope=lock.name, sha256=key),
            create_only=True,
        )
    return entries


def recall(root, project, study):
    folder = notebook(root, project, study)
    entries = []
    incomplete = []
    invalid = 0
    for index in sorted((folder / "runs").glob("*.json")):
        try:
            data = json.loads(index.read_bytes())
            if not re.fullmatch("[0-9a-f]{32}", data["scope"]):
                raise ValueError("无效实验索引")
            lock = root / "flare-contrasts" / data["scope"]
            if (
                index.stem != data["sha256"]
                or sha(lock / "summary/diagnostics.json") != index.stem
            ):
                raise ValueError("摘要有变化")
            scored, interrupted = _read_run(lock, study)
            entries.extend(scored)
            incomplete.extend(interrupted)
        except (ValueError, OSError, KeyError, TypeError):
            invalid += 1
    magnet = folder / "sharp.json"
    result = dict(
        experiments=entries,
        incomplete=incomplete,
        excluded_runs=invalid,
        magnetic={"training_allowed": False, "status": "no_snapshot"},
    )
    if magnet.is_file():
        packet = json.loads(magnet.read_bytes())
        receipt = study / "receipt.json"
        table = study / "predictions.csv"
        if (
            sha(receipt) != study.name
            or sha(table) != json.loads(receipt.read_bytes())["predictions_sha256"]
        ):
            raise ValueError("磁图覆盖检查的签发时序与研究版不匹配")
        with table.open(encoding="utf-8", newline="") as stream:
            cutoffs = {
                datetime.fromisoformat(r["cutoff"]): r["split"]
                for r in csv.DictReader(stream)
            }
        result["magnetic"] = sharp_preview(packet["sources"], cutoffs=cutoffs)
    return result


def sharp_preview(packet, *, cutoffs=None):
    from astropy.time import Time

    if not isinstance(packet, list) or not 1 <= len(packet) <= 128:
        raise ValueError("需要 JSOC 近实时快照")
    lags = []
    quality = Counter()
    series = "hmi.sharp_cea_720s_nrt"
    snapshots = {}
    observations = {}
    for source in packet:
        url = urlsplit(source["url"])
        params = parse_qs(url.query)
        body = json.loads(source["raw"])
        if (
            url.netloc != "jsoc.stanford.edu"
            or url.path != "/cgi-bin/ajax/jsoc_info"
            or url.scheme not in ("http", "https")
            or params.get("op") != ["rs_list"]
            or body["status"] != 0
        ):
            raise ValueError("不是 JSOC 观测回执")
        values = {k["name"]: k["values"] for k in body["keywords"]}
        if (
            not body["count"]
            or any(len(v) != body["count"] for v in values.values())
            or len(set(values["T_REC"])) != 1
            or len(set(map(int, values["HARPNUM"]))) != body["count"]
        ):
            raise ValueError("观测时刻或记录数无效")
        raw = values["T_REC"][0]
        if (
            params.get("ds") != [f"{series}[][{raw}]"]
            or raw in snapshots
            or not "2012.09.14" <= raw < "2021"
        ):
            raise ValueError("时刻超出研究范围或重复")
        stamp = datetime.strptime(raw, "%Y.%m.%d_%H:%M:%S_TAI")
        obs = Time(stamp, scale="tai").utc.to_datetime(timezone=UTC)
        observations[raw] = obs
        regions = {}
        for i, harp in enumerate(values["HARPNUM"]):
            produced = datetime.fromisoformat(values["DATE"][i])
            if produced.tzinfo is None or produced < obs or int(harp) <= 0:
                raise ValueError("生产时间或区域无效")
            lags.append((produced - obs).total_seconds() / 60)
            quality[values["QUALITY"][i]] += 1
            features = [
                values[k][i] for k in ("LON_FWT", "USFLUX", "TOTUSJH", "MEANSHR")
            ]
            if "MISSING" in features:
                continue
            lon, flux, current, shear = map(float, features)
            if (
                abs(lon) <= 60
                and flux > 0
                and current >= 0
                and all(math.isfinite(float(v)) for v in features)
            ):
                regions[harp] = dict(
                    flux=flux,
                    current=current,
                    shear=shear,
                    noaa=str(values["NOAA_ARS"][i]),
                    produced=produced,
                    quality=int(str(values["QUALITY"][i]), 0),
                )
        snapshots[raw] = regions
    pairs = []
    ordered = sorted(snapshots)
    schedule = sorted(cutoffs or {})
    matched, restricted = set(), set()
    for older, later in zip(ordered, ordered[1:]):
        left, right = snapshots[older], snapshots[later]
        gap = observations[later] - observations[older]
        changes = []
        for harp in sorted(left.keys() & right.keys()):
            a, b = left[harp], right[harp]
            if a["noaa"] != b["noaa"] or not re.fullmatch(r"[1-9]\d*", b["noaa"]):
                continue
            warning_cohort = a["quality"] == b["quality"] == 1024
            changes.append(
                dict(
                    harp=harp,
                    noaa=b["noaa"],
                    quality_words=[a["quality"], b["quality"]],
                    delta_flux=b["flux"] - a["flux"],
                    delta_helicity_proxy=b["current"] - a["current"],
                    delta_shear=b["shear"] - a["shear"],
                )
            )
            # DATE bounds the earliest possible availability, never the actual arrival.
            i = bisect_right(schedule, max(a["produced"], b["produced"]))
            if (
                gap == timedelta(hours=6)
                and i < len(schedule)
                and schedule[i] - observations[later] <= timedelta(hours=6)
            ):
                matched.add(schedule[i])
                if warning_cohort:
                    restricted.add(schedule[i])
        pairs.append(
            {
                "from": older,
                "to": later,
                "elapsed_hours": gap.total_seconds() / 3600,
                "stable_associations": len(changes),
                "changes": changes,
            }
        )
    return dict(
        series=series,
        frames=len(ordered),
        records=len(lags),
        quality=dict(quality),
        pairs=pairs,
        coverage_upper_bound={
            split: dict(
                windows=count,
                any_quality=sum(cutoffs[t] == split for t in matched),
                both_quality_1024=sum(cutoffs[t] == split for t in restricted),
            )
            for split, count in Counter((cutoffs or {}).values()).items()
        },
        production_lag_minutes=[round(min(lags), 1), round(max(lags), 1)],
        training_allowed=False,
        reason="上限仅计同一 HARP 与单一 NOAA 区的相邻 6h 帧，两帧均在截止前生成，末帧不超过 6h。完整 QUALITY=1024 仍为受限警告。DATE 仅是生成时间，未核实公开到达时间和完整覆盖，不可训练。",
    )


def import_summary(root, project, study, source):
    path = source.resolve(strict=True)
    if not path.is_relative_to((project / "runs").resolve()):
        raise ValueError("仅允许导入当前项目明确选定的结果")
    matches = [
        p.parent.parent
        for p in (root / "flare-contrasts").glob("*/summary/diagnostics.json")
        if sha(p) == sha(path)
    ]
    if len(matches) != 1:
        raise ValueError("本地计算记录不匹配")
    return remember(root, project, study, matches[0])


if __name__ == "__main__":
    from .process import default_runtime_state_dir

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    parser.add_argument("--summary", type=Path)
    parser.add_argument("--sharp-preview", type=Path)
    parser.add_argument(
        "--article", nargs=3, metavar=("ARXIV_VERSION", "PDF", "TITLE"), action="append"
    )
    args = parser.parse_args()
    root = default_runtime_state_dir()
    parent = selected(root, args.project)
    study = selected_study(parent) if parent else None
    if not study:
        parser.error("先登记研究版")
    if args.article:
        from .flare_reading import register_article

        library = notebook(root, args.project, study) / "articles"
        for version, path, title in args.article:
            register_article(library, version, Path(path), title)
    if args.summary:
        import_summary(root, args.project, study, args.summary)
    if args.sharp_preview:
        packet = json.loads(args.sharp_preview.read_bytes())
        sharp_preview(packet)
        _atomic_write_json(
            notebook(root, args.project, study) / "sharp.json", {"sources": packet}
        )
    print(json.dumps(recall(root, args.project, study), ensure_ascii=False))
