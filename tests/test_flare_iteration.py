import csv
import hashlib
import json
from copy import deepcopy

import pytest

from jw.codex_runtime import flare_replay as replay
from jw.codex_runtime import research_control as control
from tests.test_flare_replay import synthetic as synthetic, work as work

GRANT = "复用耀斑项目基线，授权一轮耀斑自主实验"


@pytest.fixture
def iteration(monkeypatch):
    for pkg in ("numpy", "sklearn", "pandas", "netCDF4"):
        pytest.importorskip(pkg)
    monkeypatch.syspath_prepend(str(replay.SCRIPT.parent))
    import flare_iteration

    return flare_iteration


def test_one_turn_scope_isolated(work, monkeypatch):
    root, cwd = work
    scope = control.turn_scope(cwd, "a", GRANT, {})
    assert scope["flare_trial"] and not scope["flare_contrast"]
    assert not control.tool_denial(scope, cwd, "jw_flare_replay")
    for tool in (
        "Bash",
        "exec_command",
        "spawn_agent",
        "jw_evidence_review",
        "jw_flare_forecast_24h",
    ):
        assert control.tool_denial(scope, cwd, tool)
    for text in (
        "继续",
        "是否授权一轮耀斑自主实验？",
        "模型建议“授权一轮耀斑自主实验”",
        "授权一轮耀斑自主实验",
        GRANT + "，只读复核",
        "复用耀斑项目基线，授权一轮耀斑对照",
    ):
        assert not control.turn_scope(cwd, "a", text, scope)["flare_trial"]
    with pytest.raises(ValueError, match="同时授权"):
        control.turn_scope(cwd, "a", GRANT + "，授权一轮耀斑对照", {})
    monkeypatch.setattr(
        control,
        "dispatch_for",
        lambda *args: {"id": "expired", "active": False, "dedicated": True},
    )
    assert not control.turn_scope(cwd, "a", GRANT, {})["flare_trial"]
    control.save_scope(root, cwd, {**scope, "dispatch_id": "expired"})
    with pytest.raises(ValueError, match="stale_dispatch"):
        replay.execute(root, cwd, "a", "investigate", "baseline")


def test_partition_and_denominators(iteration):
    scores = {"m": {"parent": {"threshold_metrics": {"threshold": 0.5}}}}

    def row(c, m, alarm, recent):
        return dict(
            y_c=c,
            y_m=m,
            split="test",
            parent_alarm_m=alarm,
            parent_m=0.5 * alarm,
            parent_alarm_c=0,
            persistence_c=recent,
            persistence_m=recent,
        )

    rows = [
        row("1", "0", 1, 1),
        row("0", "0", 1, 0),
        row("1", "0", 0, 0),
        row("1", "1", 1, 0),
        row("", "", 1, 1),
    ]
    result = iteration.error_profile(rows, "parent", scores)
    assert result["n"] == 4 and result["c_only_windows"] == 2
    assert (
        result["m_false"] == 2
        and result["m_false_c_only"] == result["m_false_no_c"] == 1
    )
    assert result["m_within_c"]["pofd"] == 0.5 and result["m_false_recent_m"] == 1
    assert result["c_misses"] == 3 and result["c_misses_no_recent_c"] == 2


def test_payload_distinguishes_covered_onsets_from_catalog_and_rate_from_auc():
    from jw.codex_runtime.flare_findings import study_payload

    values = {
        "parent": dict(
            n=10,
            positive=5,
            tp=3,
            fp=2,
            fn=2,
            pofd=0.4,
            mean_p=0.57,
            rate=0.5,
            auc=0.75,
        )
    }
    group = dict(
        test=values,
        threshold=values,
        operating_points={},
        years={},
        recent=values,
        quiet=values,
        episodes={
            "total": 80,
            "fully_covered": 60,
            "models": {"parent": {"hits": 17, "hits_12h": 10}},
        },
    )
    report = dict(
        plan=None,
        status="ok",
        parent_sha256="p",
        baseline_sha256="b",
        options={},
        scientific_acceptance=False,
        policy="p",
        boundaries_utc=[],
        errors={},
        levels={"c": group},
    )
    data = study_payload(report, genui=False)["levels"]["c"]
    assert data["first_warnings"]["parent"] == "17/60（提前 ≥12h：10/60）"
    assert (
        "total" not in data["episodes"]
        and data["episodes"]["excluded_incomplete"] == 20
    )
    assert (
        data["recent"]["parent"]["rate"] == 0.5
        and data["recent"]["parent"]["auc"] == 0.75
    )


@pytest.mark.parametrize("option", ["conditional_m", "recent_m", "recent_c"])
def test_rolling_folds_do_not_learn_evaluation_outcomes(iteration, option):
    it = iteration
    rows = []
    for year in (2009, 2010, 2011):
        for i in range(192):
            t = it.data.minute(f"{year}-01-01") + i * 360
            rows.append(
                dict(
                    issue_time=it.data.utc(t),
                    cutoff=it.data.utc(t - 35),
                    split="test" if year == 2011 else "threshold",
                    parent_c=0.4 + 0.01 * (i % 50),
                    parent_m=0.02 + 0.01 * (i % 36),
                    persistence_c=i % 2,
                    persistence_m=int(i % 4 == 1),
                    y_c=str(int(i % 3 != 0)),
                    y_m=str(int(i % 3 == 1)),
                )
            )
    timestamp = it.check.timestamp
    cal = {"c": [(timestamp(rows[4]["issue_time"]), timestamp("2009-12-31T23:30:00Z"))]}
    predictions, folds = it.correct(rows, option, cal)
    assert folds[0]["identity"] and not folds[1]["identity"]
    assert folds[1]["all_train"] == 188 and folds[2]["all_train"] == 384
    assert folds[2]["last_train"] < folds[2]["start"]
    other = deepcopy(rows)
    for row in other:
        if row["split"] == "test":
            row.update(y_c="0", y_m="0")
    changed, _ = it.correct(other, option, cal)
    for name, p in predictions.items():
        assert (p == changed[name]).all()
        assert all(
            (v <= r["parent_c"] if option.endswith("m") else v >= r["parent_m"])
            for r, v in zip(rows, p, strict=True)
        )
        assert p[0] == rows[0]["parent_" + option[-1]]
    with pytest.raises(ValueError, match="正负样本不足"):
        it.correct(rows[:5] + rows[-10:], option, cal)


def test_both_comparisons_and_intervals_required(iteration):
    names = ("parent", "pooled", "candidate")
    group = {
        "test": {
            name: dict(tss=0.65, accuracy=0.88, brier=0.08, pofd=0.09) for name in names
        },
        "episodes": {"models": {name: dict(hits=10, hits_12h=6) for name in names}},
        "recent": {
            name: dict(fp=5 if name == "candidate" else 7, tp=13) for name in names
        },
        "differences": {name: {"tss": [-0.009, 0.01]} for name in names[:2]},
    }

    def retain():
        return iteration.decision({"levels": {"m": group}}, "recent_m")[
            "retain_for_research"
        ]

    assert retain()
    group["recent"]["pooled"]["fp"] = 5
    assert not retain()
    group["recent"]["pooled"]["fp"] = 7
    group["episodes"]["models"]["candidate"]["hits_12h"] = 5
    assert not retain()
    group["episodes"]["models"]["candidate"]["hits_12h"] = 6
    for interval in (None, [-0.011, 0.1]):
        group["differences"]["pooled"]["tss"] = interval
        assert not retain()


def test_study_from_verified_snapshot(work, synthetic, iteration, monkeypatch):
    import run_full_disk_backtest as runner

    root, cwd = work
    project = cwd.parent.parent
    inputs, _ = synthetic
    out = cwd / "parent"
    dates = ["2014-04-02", "2014-04-14", "2014-04-26", "2014-06-15", "2014-06-30"]
    receipt = runner.run(inputs, out, dates, 15, 0.1)
    base = replay.register(root, project, inputs, out)
    study = cwd / "study"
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
    assert not replay.selected(root, project.parent / "other")

    def bind(text):
        scope = control.turn_scope(cwd, "a", text, {})
        scope.update(flare_baseline=base, flare_study=key)
        control.save_scope(root, cwd, scope)
        return scope

    def call(action, **args):
        return replay.execute(root, cwd, "a", action, "baseline", **args)

    bind(GRANT + "，只读复核")
    assert "artifacts" not in call("investigate")
    with pytest.raises(ValueError, match="未授权"):
        call("trial")
    scope = bind(GRANT)
    with pytest.raises(ValueError, match="无效"):
        replay.execute(root, cwd, "other", "trial", "baseline")
    with pytest.raises(ValueError, match="先在本轮"):
        call("trial")
    monkeypatch.setattr(
        "jw.skill_settings.disabled_skill_names", lambda: {"solar-flare-forecasting"}
    )
    with pytest.raises(ValueError, match="已停用"):
        call("investigate")
    monkeypatch.setattr("jw.skill_settings.disabled_skill_names", lambda: {"genui"})
    finding = call("investigate")
    assert "research_genui" not in finding
    monkeypatch.setattr("jw.skill_settings.disabled_skill_names", lambda: set())
    with pytest.raises(ValueError, match="本次诊断"):
        call("trial", diagnosis_id="forged")
    with pytest.raises(ValueError, match="option"):
        call("trial", diagnosis_id=finding["diagnosis_id"], option="custom")
    plan = dict(
        diagnosis_id=finding["diagnosis_id"],
        option="recent_m",
        hypothesis="近期活动修正可减少误报",
        rationale="用近期状态对比统一校准",
    )
    result = call("trial", **plan)
    assert not result["decision"]["retain_for_research"]
    assert result["research_genui"]["hypotheses"][0]["status"] == "unsupported"
    diag = json.loads((cwd / result["artifacts"][0]).read_text(encoding="utf-8"))
    assert diag["plan"] == json.loads(
        (root / "flare-contrasts" / scope["scope_id"] / "plan.json").read_text(
            encoding="utf-8"
        )
    )
    assert diag["plan"]["diagnosis_sha256"] == finding["receipt_sha256"]
    assert diag["levels"]["m"]["differences"]["parent"]["tss"] is None
    with pytest.raises(ValueError, match="额度已用"):
        call("trial", **plan)
    bind(GRANT)
    with pytest.raises(ValueError, match="先在本轮"):
        call("trial", **plan)
    parent = replay.selected(root, project)
    snap = replay.selected_study(parent)
    (snap / "receipt.json").write_text(json.dumps({**manifest, "cap": 0.3}))
    with pytest.raises(ValueError, match="回执已变化"):
        call("investigate")
    (snap / "receipt.json").write_text(json.dumps(manifest))
    (parent / "inputs" / next(iter(manifest["input_sha256"]))).write_bytes(b"changed")
    with pytest.raises(ValueError, match="changed or invalid input"):
        call("investigate")
