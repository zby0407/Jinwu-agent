import asyncio
import csv
import hashlib
import json
from threading import Barrier

import pytest

from jw.codex_runtime import flare_replay as replay, flare_swarm as swarm, isolated
from jw.codex_runtime.research_control import save_scope, turn_scope
from tests.test_flare_iteration import iteration as iteration
from tests.test_flare_replay import work as work, synthetic as synthetic

GRANT = "复用耀斑项目基线，授权一轮耀斑并行研究"
PAPERS = [
    {"id": "R1", "title": "Events", "excerpt": "Historical events and rates"},
    {
        "id": "R2",
        "title": "Background",
        "excerpt": "Temporal variation of GOES observations",
    },
]
DESIGNS = [
    dict(
        target=t,
        title=t,
        paper=p,
        signal=s,
        motivation="原文只讨论历史，新增信号是外推",
        hypothesis="改变目标切片误报且不损害首发",
    )
    for t, p, s in (
        ("quiet_c", "R1", "c_age(24,0)"),
        ("active_m", "R2", "m_count(12,0)"),
        ("inside_m", "R1", "strength(48,0)-strength(48,48)"),
    )
]


def test_grant_requires_explicit_scope(work):
    root, w = work
    scope = turn_scope(w, "a", GRANT, {})
    assert (
        scope["flare_swarm"]
        and not scope["flare_trial"]
        and not scope["flare_contrast"]
    )
    for text in (
        "授权一轮耀斑并行研究",
        "解释“授权一轮耀斑并行研究”",
        "继续",
        GRANT + "，只读复核",
        "复用耀斑项目基线，授权一轮耀斑自主实验",
    ):
        other = turn_scope(w, "a", text, scope)
        assert not other["flare_swarm"]
        save_scope(root, w, other)
        with pytest.raises(ValueError, match="未授权"):
            replay.execute(root, w, "a", "survey", "baseline")
    with pytest.raises(ValueError, match="不能同时"):
        turn_scope(w, "a", GRANT + "，授权一轮耀斑自主实验", {})


def test_recipe_cutoff_and_fold_scaling(iteration):
    np = iteration.np
    signals = iteration.flare_signals
    times = np.array([500])
    past = np.full(600, -7.0)
    after = past.copy()
    after[485:] = 100
    events = {
        "time": np.array([124, 125, 484, 485, 501]),
        "strength": np.array([12.0, 2.0, 10.0, 20.0, 5.0]),
    }

    def build(s, flux=past):
        return signals.signal(s, events, flux, times, times, 15)[0]

    assert build("floor(6,0)", after) == build("floor(6,0)") == -7
    assert build("m_count(6,0)") == pytest.approx(np.log1p(4))
    assert build("c_only(6,0)") == pytest.approx(np.log1p(4))
    assert build("m_age(6,0)") == pytest.approx(np.log1p(1 / 60))
    assert build("strength(6,0)") == pytest.approx(np.log1p(48))
    assert build("m_count(6,0)-c_only(6,0)") == 0
    past[255:420] = np.nan
    assert np.isnan(build("tail(6,0)"))
    for invalid in (
        "future(6,0)",
        "floor(1,0)",
        "floor(6,-6)",
        "m_count(24,0)+other",
        "floor(6,0)*floor(6,0)",
        "__import__('os')",
    ):
        with pytest.raises(ValueError):
            signals.recipe(invalid)
    values = np.arange(45, dtype=float)
    x = np.ones((45, 1))
    train = values < 40
    a = signals.augment(x, values, train)
    values[40:] = np.nan
    b = signals.augment(x, values, train)
    assert np.array_equal(a[:40], b[:40]) and not b[40:, 1].any()


def test_validation_rejects_substitutions(iteration):
    swarm.validate(DESIGNS, PAPERS)
    for d in (
        {"paper": "fake"},
        {"paper": "R1"},
        {"signal": "c_age(24,0)"},
        {"target": "inside_m"},
        {"code": "do not run"},
    ):
        with pytest.raises(ValueError):
            swarm.validate([DESIGNS[0], {**DESIGNS[1], **d}, DESIGNS[2]], PAPERS)


def test_resume_only_unchanged_timed_out_planners(work, iteration, monkeypatch):
    root, w = work
    previous = turn_scope(w, "a", GRANT, {})
    text = GRANT + "，续接未完成的并行提案"
    with pytest.raises(ValueError, match="同会话"):
        turn_scope(w, "other", text, previous)
    scope = turn_scope(w, "a", text, previous)
    scope.update(
        flare_planner=["custom-openai", "devin/swe-2-1"],
        flare_study="s",
        flare_baseline="b",
    )
    save_scope(root, w, scope)
    key = previous["scope_id"]
    folder = root / "flare-swarms" / key
    current = root / "flare-swarms" / scope["scope_id"]
    review = {"papers": PAPERS}
    trace = {"provider": "custom", "model": "devin/swe-2-1"}
    old = dict(
        brief="参考 R1 和 R2 讨论既有活动与背景的区别",
        diagnosis_id="abc",
        planners=[dict(trace, target=d["target"], design=d) for d in DESIGNS[:2]]
        + [dict(trace, target="inside_m", error="TimeoutError")],
    )
    prior = dict(
        parent_sha256="s",
        baseline_sha256="b",
        survey_sha256=swarm.digest(review),
        diagnosis_id="abc",
        diagnosis_sha256="same",
    )
    swarm._atomic_write_json(folder / "panel.json", old)
    swarm._atomic_write_json(folder / "survey.json", review)
    swarm._atomic_write_json(current / "survey.json", review)
    swarm._atomic_write_json(root / "flare-diagnoses" / (key + ".json"), prior)

    async def retry(root, workspace, scope, brief, prior, review, targets):
        assert targets == ["inside_m"] and brief == old["brief"]
        return [dict(trace, target="inside_m", design=DESIGNS[-1])]

    monkeypatch.setattr(swarm, "brainstorm", retry)
    with pytest.raises(ValueError, match="代码变化"):
        swarm.panel(
            root, w, scope, current, "", {**prior, "diagnosis_sha256": "changed"}
        )
    team = swarm.panel(root, w, scope, current, "", {**prior, "diagnosis_id": "new"})
    assert team["designs"] == DESIGNS and team["previous_panel_sha256"] == swarm.digest(
        old
    )
    with pytest.raises(ValueError, match="不匹配"):
        swarm.unfinished(root, {**scope, "flare_planner": ["custom", "other/model"]})
    (root / "flare-contrasts" / key).mkdir(parents=True)
    with pytest.raises(ValueError, match="未训练"):
        swarm.unfinished(root, scope)


def test_swarm_end_to_end(work, synthetic, iteration, monkeypatch):
    import run_full_disk_backtest as runner

    root, w = work
    inputs, _ = synthetic
    out = w / "parent"
    dates = ["2014-04-02", "2014-04-14", "2014-04-26", "2014-06-15", "2014-06-30"]
    receipt = runner.run(inputs, out, dates, 15, 0.1)
    base = replay.register(root, w.parent.parent, inputs, out)
    study = w / "child"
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
    child = replay.register_study(root, w.parent.parent, study)
    scope = turn_scope(w, "a", GRANT, {})
    scope.update(
        flare_baseline=base,
        flare_study=child,
        flare_planner=["custom-openai", "devin/swe-2-1"],
    )
    save_scope(root, w, scope)
    (root / "runtime-state.json").write_text(
        json.dumps(
            {"threads": {"a": {"model": "devin/swe-2-1", "provider": "custom-openai"}}}
        )
    )
    monkeypatch.setattr(swarm, "survey", lambda: dict(papers=PAPERS))
    plans = []

    async def idea(**kwargs):
        assert kwargs["model"] == ("custom", "devin/swe-2-1") and not kwargs["tools"]
        target = kwargs["model_receipt"]["target"]
        kwargs["model_receipt"].update(
            turn_id=target, model=kwargs["model"][1], provider="custom"
        )
        plans.append(target)
        await asyncio.sleep(0)
        assert len(plans) == 3
        return json.dumps(next(d for d in DESIGNS if d["target"] == target))

    monkeypatch.setattr(isolated, "run_isolated", idea)

    def run(action, **params):
        return replay.execute(root, w, "a", action, "baseline", **params)

    with pytest.raises(ValueError, match="survey"):
        run("investigate")
    assert run("survey")["papers"] == PAPERS
    with pytest.raises(ValueError, match="文献调查和诊断"):
        run("swarm")
    investigation = run("investigate")
    identifier = investigation["diagnosis_id"]
    assert "targets" in investigation and "options" not in investigation
    with pytest.raises(ValueError, match="两个 R"):
        run("brainstorm", diagnosis_id=identifier, rationale="预测是否改进")
    team = run(
        "brainstorm",
        diagnosis_id=identifier,
        rationale="文献 R1 和 R2 的历史机制是否能够解释互相竞争的模式？",
    )
    assert len(team["designs"]) == 3 and "revision_required" not in team
    assert (
        run("brainstorm", diagnosis_id=identifier)["panel_id"] == team["panel_id"]
        and len(plans) == 3
    )
    with pytest.raises(ValueError, match="计划与文献"):
        run("swarm", diagnosis_id=identifier, panel_id="forged")
    # The CI scheduler can serialize short child processes. Synchronize the
    # three real job launches so a sequential dispatcher cannot pass.
    launches = Barrier(3, timeout=5)
    job = swarm._job

    def concurrent_job(parent, study, path):
        launches.wait()
        return job(parent, study, path)

    monkeypatch.setattr(swarm, "_job", concurrent_job)
    result = run("swarm", diagnosis_id=identifier, panel_id=team["panel_id"])
    assert result["status"] == "ok" and not result["retained"], result["branches"]
    workers = [branch["worker"] for branch in result["branches"]]
    assert len({w["pid"] for w in workers}) == 3
    assert all(w["finish_ns"] > w["start_ns"] for w in workers)
    start = max(w["start_ns"] for w in workers)
    end = min(w["finish_ns"] for w in workers)
    assert result["overlap_seconds"] == max(0, end - start) / 1e9
    assert (w / result["artifacts"][1]).is_file()
    for b in result["branches"]:
        assert b["tss_intervals"]["parent"] is None
        assert (w / b["artifacts"][1]).is_file()
        assert (
            json.loads((w / b["artifacts"][0]).read_bytes())["plan"]["plan_sha256"]
            == result["plan_sha256"]
        )
    with pytest.raises(ValueError, match="额度已用"):
        run("swarm", diagnosis_id=identifier, panel_id=team["panel_id"])
