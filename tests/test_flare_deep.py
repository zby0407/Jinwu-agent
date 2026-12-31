import asyncio
import csv
import hashlib
import json
from copy import deepcopy
from datetime import datetime

import pytest

from jw.codex_runtime import (
    flare_findings,
    flare_notebook as notebook,
    flare_peer,
    flare_reading,
    flare_replay as replay,
    flare_swarm as swarm,
    isolated,
    mcp_bridge,
)
from jw.codex_runtime.jw_integrations import JW_MCP_TOOL_TIMEOUT_SECONDS
from jw.codex_runtime.research_control import save_scope, turn_scope
from tests.test_flare_iteration import iteration as iteration
from tests.test_flare_replay import work as work, synthetic as synthetic
from tests.test_flare_swarm import DESIGNS, GRANT as REGULAR

GRANT = "复用耀斑项目基线，授权一轮耀斑深度研究"
IDEAS = [
    dict(d, model=m, future="磁场的变化需要有时间证明的观测")
    for d, m in zip(DESIGNS, ("tree", "interaction", "spline"), strict=True)
]


def references():
    return dict(
        papers=[
            dict(
                id=f"R{i}",
                url="https://arxiv.org/abs/" + pk,
                title=title,
                excerpt=abstract,
            )
            for i, (pk, _, title, abstract, _) in enumerate(swarm.REFERENCE, 1)
        ]
    )


def test_section_notes_are_distinct_from_verified_body(tmp_path, monkeypatch):
    text = tmp_path / "body"
    key = next(iter(flare_reading.PASSAGES))
    _, a, _, _, b, _, _ = flare_reading.PASSAGES[key]
    text.write_text(f"[page 1]\narXiv:{key}\nmethods {a} data and results {b}")

    def fetch(source, **kwargs):
        if source["source_id"] == "arxiv:" + key:
            return dict(
                full_text_retrieved=True, path=str(text), text_sha256=notebook.sha(text)
            )
        return {"failure_kind": "unavailable"}

    monkeypatch.setattr(flare_reading, "fetch_article_full_text", fetch)
    r = flare_reading.read_sections(references(), tmp_path)
    p = r["papers"]
    assert p[0]["sections"]["basis"] == "retrieved_matching_passages"
    assert a in p[0]["sections"]["method"]["context"]
    assert p[1]["sections"]["basis"] == "verified_section_notes"
    assert p[1]["sections"]["retrieval"] == "unavailable" and "sections" not in p[3]


def test_survey_reads_two_new_forecast_papers_without_double_counting_versions(
    tmp_path, monkeypatch
):
    from jw.tools.knowledge_base import literature

    rows = [
        dict(
            title=title, url="https://arxiv.org/abs/" + key, authors=[], abstract="..."
        )
        for title, key in (
            ("Solar flare observations", "2310.01001v1"),
            ("Solar flare detection", "2310.01001v2"),
            ("Solar flare forecasts", "2310.01002v1"),
            ("Solar flare prediction", "2310.01003v1"),
        )
    ]
    monkeypatch.setattr(literature, "_search_arxiv", lambda *a: rows)
    requests = []

    def fetch(source, **kwargs):
        requests.append(source["source_id"])
        return {}

    monkeypatch.setattr(flare_reading, "fetch_article_full_text", fetch)
    review = flare_reading.read_sections(swarm.survey(), tmp_path)
    assert review["live_hits"] == 3
    assert [r for r in requests if r.startswith("arxiv:2310")] == [
        "arxiv:2310.01002v1",
        "arxiv:2310.01003v1",
    ]


@pytest.mark.asyncio
async def test_survey_pages_keep_whole_passages_and_experiments(work, monkeypatch):
    root, cwd = work
    (root / "runtime-state.json").write_text(
        json.dumps({"threads": {"a": {"cwd": str(cwd)}}})
    )
    monkeypatch.setattr(mcp_bridge, "_task_caller_thread", lambda ctx: "a")
    survey = references()
    for paper in survey["papers"]:
        paper["sections"] = {
            "method": {"context": '测量"强度"' * 150},
            "experiment": {"context": "验证" * 300},
        }
    survey["history"] = dict(
        experiments=[dict(receipt=i, hypothesis="预测" * 250) for i in range(9)],
        incomplete=[dict(error="未完成")],
        magnetic=dict(training_allowed=False, pairs=[dict(from_time=1, to_time=2)]),
    )
    original = deepcopy(survey)
    monkeypatch.setattr(replay, "execute", lambda *a, **kw: survey)
    pages = []
    number = 1
    while number:
        raw = await mcp_bridge.jw_flare_replay(
            None, action="survey", source="baseline", survey_page=number
        )
        assert len(json.dumps({"result": raw}, ensure_ascii=False).encode()) < 12000
        page = json.loads(raw)
        assert page["survey_page"] == len(pages) + 1
        pages.append(page)
        number = page.get("next_survey_page")
    assert len(pages) > 1 and survey == original
    assert [p for page in pages for p in page["papers"]] == original["papers"]
    for key in ("experiments", "incomplete"):
        assert [r for p in pages for r in p["history"][key]] == original["history"][key]
    assert [r for p in pages for r in p["history"]["magnetic"]["pairs"]] == original[
        "history"
    ]["magnetic"]["pairs"]
    assert all(not p["history"]["magnetic"]["training_allowed"] for p in pages)


def test_new_paper_requires_distinct_body_passages_and_exact_local_version(
    tmp_path, monkeypatch
):
    method = (
        "We chose contiguous years to separate entire active regions across folds. " * 6
    )
    experiment = "We compared the forecasts against persistence on held out years. " * 6
    title = "Testing solar flare forecasts across cycles"
    version = "2312.12345v2"
    first = f"[page 1]\n{title}\narXiv:{version}\nAbstract\nResults are preliminary.\n"
    body = f"{first}[page 2]\n2. Methods\n{method}\n[page 3]\n3. Results\n{experiment}\nReferences\n"
    path = tmp_path / "article.txt"
    path.write_bytes(body.encode("utf-8"))

    def fetch(*args, **kwargs):
        return dict(full_text_retrieved=True, path=path, text_sha256=notebook.sha(path))

    def survey():
        return {
            "papers": [
                dict(id="R1", title=title, url="https://arxiv.org/abs/" + version)
            ]
        }

    monkeypatch.setattr(flare_reading, "fetch_article_full_text", fetch)
    online = flare_reading.read_sections(survey(), tmp_path)["papers"][0]["sections"]
    assert online["basis"] == "extracted_sections" and online["origin"] == "online"
    assert (
        "contiguous years" in online["method"]["context"]
        and "p.2" in online["method"]["location"]
    )
    assert (
        "persistence" in online["experiment"]["context"]
        and "p.3" in online["experiment"]["location"]
    )
    path.write_text(body.replace(version, "2312.12345v1"))
    bad = flare_reading.read_sections(survey(), tmp_path)["papers"][0]
    assert bad["retrieval"] == "arxiv_version_mismatch" and "sections" not in bad
    path.write_text(
        f"{first}Methods\n{method}\nResults\n{experiment}\n1. Introduction\nReferences\n"
    )
    assert (
        "sections" not in flare_reading.read_sections(survey(), tmp_path)["papers"][0]
    )
    path.write_text(
        first
        + "[page 2]\nMethods\n"
        + method
        + "\n5. References:\nResults\n"
        + experiment
    )
    assert (
        "sections" not in flare_reading.read_sections(survey(), tmp_path)["papers"][0]
    )
    library = tmp_path / "library"
    monkeypatch.setattr(
        flare_reading, "_extract_article_bounded", lambda *a: {"text": body}
    )
    with pytest.raises(ValueError, match="版本"):
        flare_reading.register_article(library, "2312.12345v1", path, title)
    flare_reading.register_article(library, version, path, title)
    monkeypatch.setattr(
        flare_reading,
        "fetch_article_full_text",
        lambda *a, **kw: pytest.fail("offline"),
    )
    local = flare_reading.read_sections({"papers": []}, tmp_path, library)["papers"][0]
    assert local["sections"]["origin"] == "project_pdf"
    assert local["sections"]["text_sha256"] == online["text_sha256"]
    path.write_text("a different PDF")
    with pytest.raises(ValueError, match="冲突"):
        flare_reading.register_article(library, version, path, title)
    newer = "2312.12345v10"
    monkeypatch.setattr(
        flare_reading,
        "_extract_article_bounded",
        lambda *a: {"text": body.replace(version, newer)},
    )
    flare_reading.register_article(library, newer, path, title)
    merged = flare_reading.read_sections(survey(), tmp_path, library)["papers"]
    assert len(merged) == 1 and merged[0]["url"].endswith(newer)
    assert merged[0]["sections"]["url"].endswith(newer)
    next(library.glob("*.json")).write_text("{}")
    with pytest.raises(ValueError, match="摘录发生变化"):
        flare_reading.read_sections(survey(), tmp_path, library)


def test_no_implicit_deep_access_or_unchanged_replay(work, iteration, monkeypatch):
    root, w = work
    initial = turn_scope(w, "a", GRANT, {})
    for text in ("继续", REGULAR, "授权一轮耀斑深度研究", GRANT + "，只读复核"):
        s = turn_scope(w, "a", text, initial)
        assert not s.get("flare_deep")
        save_scope(root, w, s)
        with pytest.raises(ValueError, match="未授权"):
            replay.execute(root, w, "a", "critique", "baseline")
    assert initial["flare_deep"] and initial["flare_swarm"]
    with pytest.raises(ValueError):
        turn_scope(w, "a", REGULAR + "，续接未完成的并行提案", initial)
    monkeypatch.setattr(flare_reading, "fetch_article_full_text", lambda *a, **k: {})
    papers = flare_reading.read_sections(references(), root)["papers"]
    history = {"experiments": []}
    swarm.validate(IDEAS, papers, history)
    with pytest.raises(ValueError, match="仅可用于 inside_m"):
        swarm.validate([{**IDEAS[0], "model": "tri"}, *IDEAS[1:]], papers, history)
    with pytest.raises(ValueError, match="去余辉后无目标窗"):
        swarm.validate(
            [IDEAS[0], {**IDEAS[1], "signal": "tail(48,0)"}, IDEAS[2]], papers, history
        )
    with pytest.raises(ValueError, match="已核实"):
        swarm.validate([{**IDEAS[0], "paper": "R4"}, *IDEAS[1:]], papers, history)
    with pytest.raises(ValueError, match="R4"):
        swarm.validate(
            [{**IDEAS[0], "motivation": "这里也采用R4的对照组"}, *IDEAS[1:]],
            papers,
            history,
        )
    with pytest.raises(ValueError, match="已核实"):
        swarm.validate([{**IDEAS[0], "model": "remote"}, *IDEAS[1:]], papers, history)
    history["experiments"] = [
        {**IDEAS[2], "signal": "strength(48,48) - strength(48,0)"}
    ]
    with pytest.raises(ValueError, match="已经做过"):
        swarm.validate(IDEAS, papers, history)
    history["experiments"] = [{**IDEAS[0], "tested_controls": ["linear"]}]
    with pytest.raises(ValueError, match="已经做过"):
        swarm.validate([{**IDEAS[0], "model": "linear"}, *IDEAS[1:]], papers, history)


def test_short_channel_never_uses_target_or_missing_minutes(iteration):
    n = iteration.np
    s = iteration.flare_signals
    times = n.array([500])
    a = n.full(600, -8.0)
    b = n.full(600, -6.0)

    def calc():
        return s.signal("hardness(6,0)", {}, b, times, times, 15, short=a)[0]

    assert calc() == -2
    a[485:] = 20
    b[485:] = -100
    assert calc() == -2
    a[140:160] = n.nan
    b[200:220] = n.nan
    assert n.isnan(calc())
    with pytest.raises(ValueError):
        s.signal("hardness(6,0)", {}, b, times, times, 15)


def test_trajectory_uses_four_past_bins_and_requires_coverage_per_bin(iteration):
    np = iteration.np
    signals = iteration.flare_signals
    t = np.array([750])
    b = np.full(760, -6.0)
    a = np.full(760, 15.0)
    # [15,375): the remaining 6h15m before issue must be invisible.
    a[15:375] = np.repeat([-9.0, -6.0, -8.0, -5.0], 90)
    a[15:24] = np.nan

    def calc():
        return signals.signal(
            "xrs_ratio(6,6)", {}, b, t, t, 15, short=a, model="trajectory"
        )[0]

    assert calc().tolist() == [-3.0, 0.0, -2.0, 1.0]
    b[24] = np.nan
    assert np.isnan(calc()).all()
    for signal, model in [
        ("xrs_a(6,0)", "tree"),
        ("floor(6,0)", "trajectory"),
        ("xrs_a(6,0)*xrs_b(6,0)", "trajectory"),
    ]:
        with pytest.raises(ValueError, match="trajectory"):
            signals.recipe(signal, model)


def test_repeated_trajectory_is_not_between_window_variation(iteration):
    np = iteration.np
    base = np.zeros((31, 1))
    train = np.arange(31) < 30
    series = np.tile([2.0, 1.0, 4.0, 5.0], (31, 1))
    series[-1] = 10  # A different test window cannot rescue the training fold.
    with pytest.raises(ValueError, match="无变化"):
        iteration.flare_signals.augment(base, series, train)
    series[1, 3] = np.nan
    with pytest.raises(ValueError, match="29 个有效信号窗口"):
        iteration.flare_signals.augment(base, series, train)


def test_dual_history_routes_only_known_peaks(iteration):
    import pandas as pd

    it = iteration
    start = 10000
    times = start + it.np.array([20, 21, 1440, 2880, 4320, 4321])
    events = pd.DataFrame(dict(start_time=[start], time=[start + 5], strength=[20]))
    history, _ = it.data.event_features(events, times, 15)
    rows = [{} for _ in times]
    it.flare_signals.dual_history(rows, "m", history, events, times - 15)
    assert [r["repeat_weight"] for r in rows] == [0, 1, 1, 0.5, 0, 0]
    assert [r["count_72h"] for r in rows] == [0, 1, 1, 1, 1, 0]
    assert rows[0]["strength_48h"] == 0
    assert rows[1]["strength_48h"] == pytest.approx(it.np.log1p(10))


def test_buildup_uses_only_known_c_peaks_and_daily_rates(iteration):
    n = iteration.np
    rows = [{"repeat_weight": w} for w in (0, 0, 0.25, 0, 0)]
    events = dict(
        time=n.array([0, 720, 2880, 3600, 4000, 4320, 4321]),
        strength=n.array([1, 2, 9.9, 0.9, 10, 3, 4]),
    )
    iteration.flare_signals.buildup_history(
        rows, events, n.array([4320, 4322, 4322, 10000, 4321])
    )
    # [0, 2880) contains two C peaks. One in [2880, 4320) ties their daily rate.
    assert (rows[0]["c_only_prior_48h"], rows[0]["c_only_24h"]) == (2, 1)
    assert (rows[1]["c_only_prior_48h"], rows[1]["c_only_24h"]) == (2, 2)
    assert rows[0]["c_only_wait_hours"] == 24
    assert rows[1]["c_only_wait_hours"] == pytest.approx(1 / 60)
    assert rows[3]["c_only_wait_hours"] == 72
    assert [r["state"] for r in rows] == [
        "quiet",
        "buildup",
        "repeat",
        "quiet",
        "quiet",
    ]


@pytest.mark.parametrize(
    "model", ["linear", "interaction", "spline", "tree", "trajectory", "dual", "tri"]
)
def test_architecture_training_uses_only_past_labels(iteration, model):
    it = iteration
    rows = []
    test_year = 2014 if model == "tri" else 2012
    for year in range(2010, test_year + 1):
        for i in range(180):
            t = it.data.minute(f"{year}-01-01") + i * 360
            rows.append(
                dict(
                    issue_time=it.data.utc(t),
                    cutoff=it.data.utc(t - 15),
                    split="test" if year == test_year else "threshold",
                    y_c=str(int(i % 3 != 0)),
                    y_m=str(int(i % 3 == 1)),
                    signal="" if not i % 13 else i % 17,
                    persistence_c=int(i % 3 != 0),
                    persistence_m=i % 2,
                    parent_m=0.01 * (i % 34 + 1),
                    parent_c=0.72,
                )
            )
            if model == "trajectory" and i % 13:
                rows[-1]["signal"] = [1, 2, 3, 4] if i % 3 == 1 else [4, 3, 2, 1]
            if model in ("dual", "tri"):
                weight = (0, 0.5, 0, 1)[i % 4]
                rows[-1].update(
                    repeat_weight=weight,
                    age_hours_capped=72 - 48 * weight,
                    strength_48h=3 * int(i % 3 == 1),
                    count_72h=int(weight > 0),
                )
                if model == "tri":
                    rows[-1].update(
                        state=("quiet", "repeat", "buildup", "repeat")[i % 4],
                        c_only_24h=i % 4,
                        c_only_prior_48h=1,
                        c_only_wait_hours=48 if i % 4 == 0 else i % 9,
                    )
    cal = {"c": []}
    other = deepcopy(rows)
    for r in other:
        if r["split"] == "test":
            r.update(y_c="0", y_m="0")
    with it.threadpool_limits(limits=1):
        left, folds = it.correct(rows, "inside_m", cal, model)
        right, _ = it.correct(other, "inside_m", cal, model)
    assert folds[0]["identity"] and not folds[-1]["identity"]
    for k, p in left.items():
        assert it.np.array_equal(p, right[k]) and (p <= 0.72).all()
        assert p[-180] == left["pooled"][-180]
    assert ("tree_only" in left) == (model == "tree")
    assert ("linear_signal" in left) == (model in ("interaction", "spline", "tree"))
    if model == "dual":
        assert folds[1]["dual_fallback"] == "pooled"
        assert set(left) == {"candidate", "joint", "fixed_mix", "pooled"}
        fixed = folds[-1]["fixed_weight"]
        assert 0 < fixed < 0.5
        assert not it.np.array_equal(left["candidate"], left["fixed_mix"])
        for idx, w in [(-179, 0.5), (-178, 0), (-177, 1)]:
            a, b = rows[idx]["quiet_raw"], rows[idx]["repeat_raw"]
            assert abs(a - b) > 0.1
            assert left["candidate"][idx] == pytest.approx(
                min(0.72, (1 - w) * a + w * b)
            )
            assert left["fixed_mix"][idx] == pytest.approx(
                min(0.72, (1 - fixed) * a + fixed * b)
            )
        assert rows[-180]["quiet_raw"] == rows[-180]["repeat_raw"] == ""
    if model == "tri":
        assert folds[2]["tri_fallback"] == "dual"
        assert set(left) == {
            "candidate",
            "dual",
            "split_only",
            "features_only",
            "pooled",
        }
        dual, _ = it.correct(rows, "inside_m", cal, "dual")
        assert it.np.allclose(left["dual"], dual["candidate"])
        for key in ("candidate", "split_only", "features_only"):
            assert it.np.array_equal(left[key][-179::2], left["dual"][-179::2])
            assert not it.np.allclose(left[key][-180::2], left["dual"][-180::2])
        for key in ("features_only", "split_only"):
            assert not it.np.allclose(left[key][-180::2], left["candidate"][-180::2])
        for r in rows:
            if r["split"] == "threshold" and r["state"] == "buildup":
                r["state"] = "quiet"
        with pytest.raises(ValueError, match="停止三状态训练"):
            it.correct(rows, "inside_m", cal, "tri")
    if model == "trajectory":
        for row in other:
            if row["split"] == "test" and row["signal"]:
                row["signal"].reverse()
        reversed_test, _ = it.correct(other, "inside_m", cal, model)
        assert it.np.array_equal(left["unordered"], reversed_test["unordered"])
        assert left["candidate"][-179] > reversed_test["candidate"][-179] + 0.5


def test_retrospective_budget_ties_cutoff_and_complete_onsets(iteration):
    it = iteration
    start = it.data.minute("2019-11-30")
    rows = []
    for i, p in enumerate([0.6, 0.1, 0.6, 0.75, 0.8, 0.6, 0.2, 0.1, 0.1]):
        t = start + i * 360
        rows.append(
            dict(
                issue_time=it.data.utc(t),
                cutoff=it.data.utc(t - 15),
                split="test",
                y_c="1",
                y_m=str(int(1 <= i <= 4)),
                signal="" if i == 5 else 0,
                candidate_m=p,
                candidate_alarm_m=int(p >= 0.7),
                pooled_m=p,
                pooled_alarm_m=int(p >= 0.5),
                parent_m=0.9 if i in (0, 2) else 0.3,
                parent_alarm_m=int(i in (0, 2)),
            )
        )
    rows.append({**rows[-1], "issue_time": it.data.utc(start + 9 * 360), "y_m": ""})
    rows.insert(0, {**rows[0], "split": "threshold", "issue_time": "2018-01-01"})
    snapshot = deepcopy(rows)
    fmt = it.check.timestamp
    m = [
        (fmt("2019-11-25"), fmt("2019-11-25T00:05")),
        (fmt("2019-12-01"), fmt("2019-12-01T00:05")),
    ]
    # Exactly at the cutoff for the 12h lead, and 6h old at the next cutoff.
    c = [m[0], (fmt("2019-11-30T11:00"), fmt("2019-11-30T11:45")), m[1]]

    def diagnose(signal="m_count(6,0)"):
        return it.flare_sensitivity.diagnose(
            rows,
            dict(m=m, c=c),
            dict(target="inside_m", model="linear", signal=signal),
            dict(operating_points=dict(parent=0.7, pooled=0.5, candidate=0.7)),
        )

    result = diagnose()
    assert rows == snapshot
    full = result["full"]
    assert full["budget"] == full["fully_covered"] == 1
    assert full["ranked"]["parent"]["hits_12h"] == 1
    # Both tied negatives and the tied early warning are unaffordable.
    candidate = full["ranked"]["candidate"]
    assert (candidate["fp"], candidate["hits"], candidate["hits_12h"]) == (0, 1, 0)
    assert full["common_fallback"]["candidate"]["fp"] == 1
    assert result["observed"]["fully_covered"] == 1
    assert result["clean"]["n"] == 7 and result["clean"]["fully_covered"] == 0
    assert diagnose("hardness(6,6)")["clean"]["n"] == 4
    cycles = result["cycles"]
    assert cycles["status"] == "insufficient"
    assert [v["models"]["parent"]["n"] for v in cycles["periods"].values()] == [4, 5]
    assert not any(v["fully_covered"] for v in cycles["periods"].values())
    rows[1]["parent_alarm_m"] = 0
    rows[1]["parent_m"] = 0.3
    assert diagnose()["full"]["common_fallback"]["candidate"] is None


def test_lesson_separates_observed_target_from_fallback_and_insufficient_data(
    iteration,
):
    rows = []
    for y, seen, p, q in [
        (1, True, 0.8, 0.85),
        (0, True, 0.2, 0.25),
        (0, False, 0.5, 0.5),
    ]:
        rows.append(
            dict(
                split="test",
                y_c="1",
                y_m=str(y),
                signal=1 if seen else "",
                candidate_m=p,
                pooled_m=q,
                candidate_alarm_m=int(p >= 0.6),
                pooled_alarm_m=int(q >= 0.4),
            )
        )
    group = dict(
        test={k: dict(brier=0.2, pofd=0) for k in ("candidate", "pooled")},
        threshold={"candidate": dict(pofd=0.1)},
        years={},
        operating_points=dict(candidate=0.6, pooled=0.4),
        family_intervals={"pooled": dict(tss=None)},
    )
    report = dict(
        plan=dict(target="inside_m"),
        levels={"m": group},
        decision=dict(
            checks={"pooled": {"目标切片改善": True}}, retain_for_research=False
        ),
    )

    def diagnose():
        report["failure_evidence"] = iteration.failure_evidence(
            rows, report, "inside_m"
        )
        return notebook.lesson(report)

    lesson = diagnose()
    assert lesson["observed_delta_vs"]["pooled"] == dict(fp=0, fn=0)
    assert lesson["fallback_delta_vs_pooled"] == dict(fp=-1, fn=0)
    assert "报警未变" in lesson["finding"]
    for row in rows:
        row["candidate_m"] = row["pooled_m"]
    assert "未形成预测差异" in diagnose()["finding"]
    rows[0]["signal"] = ""
    assert "缺少正例或负例" in diagnose()["finding"]


def test_interrupted_branches_are_remembered_without_claiming_evidence(
    work, monkeypatch
):
    root, w = work
    project = w.parent.parent
    study = root / "base" / "studies" / "study"
    lock = root / "flare-contrasts" / ("a" * 32)
    plan = dict(parent_sha256="study", baseline_sha256="base", designs=IDEAS)
    errors = ["信号缺测", "研究子进程超时", "无变化"]
    results = [dict(status="failed", error=msg) for msg in errors]
    summary = swarm.publish(w, lock, plan, results)
    assert summary["status"] == "limited" and not summary["retained"]
    assert [
        b["error"] for b in flare_findings.swarm_payload(summary)["branches"]
    ] == errors
    assert notebook.remember(root, project, study, lock) == []
    history = notebook.recall(root, project, study)
    assert history["experiments"] == []
    assert [b["error"] for b in history["incomplete"]] == errors
    monkeypatch.setattr(flare_reading, "fetch_article_full_text", lambda *a, **k: {})
    papers = flare_reading.read_sections(references(), root)["papers"]
    swarm.validate(IDEAS, papers, history)
    (lock / "summary/diagnostics.json").write_text("{}")
    excluded = notebook.recall(root, project, study)
    assert excluded["excluded_runs"] == 1 and not excluded["incomplete"]


def test_magnetic_preview_is_not_training_authority():
    pytest.importorskip("astropy")
    packet = []
    for hour in (6, 12):
        t = f"2014.01.06_{hour:02}:00:00_TAI"
        values = dict(
            HARPNUM="12",
            T_REC=t,
            DATE=f"2014-01-06T{hour + 1:02}:00:00Z",
            QUALITY="0x400",
            LON_FWT="9",
            USFLUX=str(hour),
            TOTUSJH="1",
            MEANSHR="3",
            NOAA_ARS="654",
        )
        body = {
            "keywords": [dict(name=k, values=[v]) for k, v in values.items()],
            "count": 1,
            "status": 0,
        }
        packet.append(
            dict(
                url=f"https://jsoc.stanford.edu/cgi-bin/ajax/jsoc_info?op=rs_list&ds=hmi.sharp_cea_720s_nrt[][{t}]",
                raw=json.dumps(body),
            )
        )
    cutoff = datetime.fromisoformat("2014-01-06T17:45:00Z")
    preview = notebook.sharp_preview(packet, cutoffs={cutoff: "test"})
    assert not preview["training_allowed"] and preview["production_lag_minutes"][0] > 60
    assert preview["pairs"][0]["changes"][0]["delta_flux"] == 6
    assert preview["coverage_upper_bound"]["test"] == dict(
        windows=1, any_quality=1, both_quality_1024=1
    )
    packet[0]["raw"] = packet[0]["raw"].replace("0x400", "0x10400")
    mixed = notebook.sharp_preview(packet, cutoffs={cutoff: "test"})
    assert mixed["coverage_upper_bound"]["test"] == dict(
        windows=1, any_quality=1, both_quality_1024=0
    )
    for date in ("2014-01-06T13:00:00Z", "2014-01-06T18:00:00Z"):
        late = notebook.sharp_preview(
            packet, cutoffs={datetime.fromisoformat(date): "test"}
        )
        assert late["coverage_upper_bound"]["test"]["any_quality"] == 0
    for frame in packet:
        frame["raw"] = frame["raw"].replace('"654"', '"654,655"')
    assert not notebook.sharp_preview(packet)["pairs"][0]["changes"]
    with pytest.raises(ValueError):
        notebook.sharp_preview(packet * 2)
    packet[0]["url"] = packet[0]["url"].replace("_nrt", "")
    with pytest.raises(ValueError):
        notebook.sharp_preview(packet)


def test_cross_review_revision_and_scoped_memory(
    work, synthetic, iteration, monkeypatch
):
    import run_full_disk_backtest as runner

    root, w = work
    project = w.parent.parent
    inputs, _ = synthetic
    from netCDF4 import Dataset

    with Dataset(next(inputs.glob("xrs/*.nc")), "a") as ds:
        ds["xrsb_flux"][:] = 1e-7 * (
            1 + iteration.np.arange(len(ds["time"])) % 997 / 1000
        )
    out = w / "base"
    dates = ["2014-04-02", "2014-04-14", "2014-04-26", "2014-06-15", "2014-06-30"]
    receipt = runner.run(inputs, out, dates, 15, 0.1)
    base = replay.register(root, project, inputs, out)
    study = w / "research"
    study.mkdir()
    with (out / "predictions.csv").open() as stream:
        rows = list(csv.DictReader(stream))
    for row in rows:
        for level in "cm":
            row["selected_" + level] = 0.2
            row["selected_alarm_" + level] = 0
    table = study / "predictions.csv"
    with table.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    manifest = dict(
        parent_sha256=base,
        input_sha256=receipt["input_sha256"],
        boundaries_utc=dates,
        lag=15,
        cap=0.1,
        exploratory=True,
        thresholds={k: {"selected": 1.0} for k in "cm"},
        predictions_sha256=hashlib.sha256(table.read_bytes()).hexdigest(),
    )
    (study / "receipt.json").write_text(json.dumps(manifest))
    key = replay.register_study(root, project, study)
    scope = turn_scope(w, "a", GRANT, {})
    scope.update(
        flare_baseline=base,
        flare_study=key,
        flare_planner=["custom-openai", "devin/swe-2-1"],
    )
    save_scope(root, w, scope)
    thread = dict(cwd=str(w), model="devin/swe-2-1", provider="custom-openai")
    (root / "runtime-state.json").write_text(json.dumps({"threads": {"a": thread}}))
    monkeypatch.setattr(mcp_bridge, "_task_caller_thread", lambda ctx: "a")
    monkeypatch.setattr(swarm, "survey", references)
    monkeypatch.setattr(flare_reading, "fetch_article_full_text", lambda *a, **k: {})

    async def respond(**kwargs):
        t = kwargs["model_receipt"]
        assert kwargs["model"] == ("custom", "devin/swe-2-1") and not kwargs["tools"]
        assert 300 <= kwargs["timeout"] <= JW_MCP_TOOL_TIMEOUT_SECONDS - 60
        t.update(turn_id=t["target"], model=kwargs["model"][1], provider="custom")
        await asyncio.sleep(0)
        if "reviewer" in t:
            assert t["target"] != t["reviewer"]
            assert "experiment" in kwargs["prompt"]
            return "复核信号缺失时的处理，不能补零。"
        assert "brief" not in json.loads(kwargs["prompt"])
        assert "verified_section_notes" in kwargs["prompt"]
        return json.dumps(next(d for d in IDEAS if d["target"] == t["target"]))

    monkeypatch.setattr(isolated, "run_isolated", respond)
    monkeypatch.setattr(flare_peer, "run_isolated", respond)

    def call(action, **params):
        return replay.execute(
            root, w, "a", action, "baseline", legacy_card=False, **params
        )

    survey = call("survey")
    assert survey["history"]["experiments"] == []
    info = call("investigate")
    params = {"diagnosis_id": info["diagnosis_id"]}
    with pytest.raises(ValueError, match="R4"):
        call(
            "brainstorm",
            **params,
            rationale="参考 R1 和 R2 的历史，R4 提供了对标方法和实验依据。",
        )
    team = call(
        "brainstorm",
        **params,
        rationale="参考 R1 和 R2 对照不同时间段的信号能否改善识别的问题。",
    )
    params["panel_id"] = team["panel_id"]
    with pytest.raises(ValueError, match="critique"):
        call("swarm", **params)
    sparse = deepcopy(IDEAS)
    for model in ("dual", "tri"):
        sparse[2].update(model=model, signal="floor(6,0)")
        with pytest.raises(ValueError, match="开发期.*各需 30"):
            call("critique", **params, designs=sparse)
    assert not (root / "flare-contrasts" / scope["scope_id"]).exists()
    critiques = call("critique", **params)
    assert len(critiques["comments"]) == 3
    assert all(c.get("comment") for c in critiques["comments"])
    params["panel_id"] = critiques["panel_id"]
    with pytest.raises(ValueError, match="回应"):
        call("swarm", **params)
    params.update(
        rationale="quiet_c active_m inside_m 均已考虑数据缺失，必须沿用统一校准回退，并修订第一项。"
    )
    revised = deepcopy(IDEAS)
    revised[0].update(model="trajectory", signal="xrs_b(24,0)")
    raw = asyncio.run(
        mcp_bridge.jw_flare_replay(
            None, action="swarm", source="baseline", designs=revised, **params
        )
    )
    assert len(json.dumps({"result": raw}, ensure_ascii=False).encode()) < 12000
    chat = json.loads(raw)
    assert chat["status"] == "ok" and chat["recorded"] == 3
    assert "research_genui" not in chat
    result = json.loads((w / chat["artifacts"][0]).read_text(encoding="utf-8"))
    for sent, full in zip(chat["branches"], result["branches"], strict=True):
        if "score_fields" in chat:
            sent["scores"] = {
                m: dict(zip(chat["score_fields"], values, strict=True))
                for m, values in sent["scores"].items()
            }
        for key in ("target", "scores", "decision", "lesson", "tss_intervals"):
            assert sent[key] == full[key]
        rank = sent["lesson"]["rank_diagnostic"]
        assert rank["cycle_status"] == "insufficient"
        assert rank["full"]["budget"] == full["scores"]["parent"]["fp"]
        receipt = json.loads((w / full["artifacts"][0]).read_bytes())
        assert receipt["sensitivity"]["exploratory_only"]
        assert receipt["decision"] == iteration.decision(receipt, full["target"])
        for model, counts in receipt["sensitivity"]["full"]["locked"].items():
            assert counts["fp"] == full["scores"][model]["fp"]
            assert (
                f"{counts['hits_12h']}/{rank['full']['fully_covered']}"
                == full["scores"][model]["early"]
            )
        changes = full["failure_evidence"]["changes_vs"]
        assert sent["failure_evidence"]["observed_auc_delta_vs"] == {
            ref: s["auc_delta_when_observed"] for ref, s in changes.items()
        }
    assert json.loads((w / chat["artifacts"][1]).read_text(encoding="utf-8"))[
        "critique"
    ]["revised"] == ["quiet_c"]
    bound = replay.selected_study(replay.selected(root, project))
    history = notebook.recall(root, project, bound)
    assert len(history["experiments"]) == 3
    assert "unordered" in result["branches"][0]["scores"]
    for entry, branch in zip(history["experiments"], result["branches"], strict=True):
        assert entry["hypothesis"] == branch["hypothesis"]
        assert entry["untested_idea"] == branch["future"]
        assert entry["lesson"] == branch["lesson"]
        assert (
            entry["lesson"]["observed_n"]
            == branch["failure_evidence"]["signal_available"]
        )
    with pytest.raises(ValueError, match="已经做过"):
        swarm.validate(revised, survey["papers"], history)
    assert not notebook.recall(root, w.parents[2] / "other", bound)["experiments"]
    (
        root / "flare-contrasts" / scope["scope_id"] / "quiet_c/result/predictions.csv"
    ).write_text("changed")
    excluded = notebook.recall(root, project, bound)
    assert not excluded["experiments"] and excluded["excluded_runs"] == 1
