"""Synthetic abstracts and model readings through the real turn-bound MCP bridge."""

import asyncio
import gzip
import io
import json
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit

import pytest

from jw.codex_runtime import hook, mcp_bridge as bridge
from jw.codex_runtime.research_control import save_scope
from jw.tools import knowledge_base as tools
from knowledge_base import compiler, literature
from knowledge_base.growth import run_growth_cycle
from knowledge_base.revisit import review_constraints
from knowledge_base.scope import project_scope
from knowledge_base.store import KnowledgeStore
from research_planner.harness import build_natural_planner_request, build_planning_brief

QUESTION = "Does the coronal loop damping ratio vary with amplitude?"
FOCUS = "coronal loop damping"
PRIOR = "Treat the ratio as constant across amplitudes."
GAP = dict(question=QUESTION, prior=PRIOR, focus=FOCUS)
TERMS = ["coronal", "loop", "damping"]
SOURCE = {
    "source_id": "fixture:survey",
    "title": "Synthetic coronal loop damping",
    "abstract": "The ratio was constant in the low amplitude sample.",
    "source_version": "v1",
    "is_refereed": True,
}
OTHER = {
    "source_id": "fixture:simulation",
    "title": "Synthetic coronal loop damping experiment",
    "abstract": "The ratio fell at large amplitudes in the simulation.",
    "source_version": "preprint",
}
NEXT = "Stratify by initial displacement, then compare residuals at matched cadence."
NOTES = dict(
    comparison="A low-amplitude survey cannot test the simulation's nonlinear regime.",
    judgment="Restrict the constant-ratio assumption to small displacements.",
    next_check=NEXT,
    follow_up="Is the trend present in high-amplitude observations?",
)


@pytest.fixture
def runtime(tmp_path, monkeypatch):
    workspace = tmp_path / "isolated"
    workspace.mkdir()
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(tmp_path))
    monkeypatch.setenv("JW_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("JW_KB_EXPORT_DIR", str(tmp_path / "export"))
    monkeypatch.setattr(hook, "_memory_context", lambda *_: "")
    monkeypatch.setattr(
        literature, "_http_get", lambda *_a, **_kw: pytest.fail("unexpected network")
    )
    meta = SimpleNamespace(model_dump=lambda: {"threadId": "native"})
    ctx = SimpleNamespace(request_context=SimpleNamespace(meta=meta))

    def turn(key, *, network=False, mode="execute"):
        scope = dict(
            thread_id="main",
            mode=mode,
            goal=QUESTION,
            request=QUESTION,
            research=True,
            inputs=[],
        )
        save_scope(
            tmp_path,
            workspace,
            scope,
            session_id="native",
            network=network,
            question=QUESTION,
        )
        state = dict(
            threads={"main": {"cwd": str(workspace), "codexThreadId": "native"}},
            active_turns={"main": key},
        )
        (tmp_path / "runtime-state.json").write_text(json.dumps(state))

    def ask(**kwargs):
        return json.loads(asyncio.run(bridge.jw_lit_inquire(ctx, **kwargs)))

    def assess(round_id, readings, **notes):
        values = [bridge.InquiryReading(**r) for r in readings]
        return json.loads(
            asyncio.run(bridge.jw_lit_compare(ctx, round_id, values, **notes))
        )

    with project_scope(workspace), KnowledgeStore() as store:
        monkeypatch.setattr(tools, "_STORE", store)
        run_growth_cycle(store)
        turn("first")
        yield store, turn, ask, assess, workspace


def reading(source, relation, scope, quality, interpretation):
    return dict(
        source_id=source["source_id"],
        revision=source["revision"],
        quote=source["abstract"],
        relation=relation,
        scope=scope,
        quality=quality,
        interpretation=interpretation,
    )


def test_unregistered_counterexample_to_conflict_recheck_close_and_reopen(runtime):
    store, turn, ask, assess, workspace = runtime
    result = compiler.compile_run_claim(
        store,
        entry_type="counterexample",
        title="Synthetic null",
        statement="No gain from a fixed ratio on the held-out loops.",
        substance={"primary_question": QUESTION, "primary_estimand": "error"},
        run_id="synthetic-null",
        evidence_ref="run://synthetic-null/record.json",
    )
    original = store.get_entry(result["entry_id"])
    assert not review_constraints(store, QUESTION, [])
    [qid] = run_growth_cycle(store)["new_inquiries"]
    assert not run_growth_cycle(store)["new_inquiries"]
    payload = {"cwd": str(workspace), "session_id": "native"}
    before = hook._context(payload, prompt=QUESTION)
    assert f"inquiry_id={qid}" in before and "jw_lit_inquire" in before
    assert NEXT not in before
    left = store.upsert_lit_source(SOURCE)
    right = store.upsert_lit_source(OTHER)
    turn("check", network=True)
    packet = ask(inquiry_id=qid, focus=FOCUS, public_terms=TERMS)
    assert packet["lookup"] == "review_local_first"
    assert packet["local_count"] == 2
    rid = packet["round_id"]
    a = reading(
        left,
        "supports",
        "small displacement",
        "selected observational sample",
        "constant within range",
    )
    b = reading(
        right,
        "opposes",
        "large displacement",
        "unreviewed simulation",
        "decline outside survey range",
    )
    for invalid in (
        {**b, "quote": "not in abstract"},
        {**b, "revision": a["revision"]},
        a,
    ):
        assert assess(rid, [a, invalid], **NOTES)["status"] == "blocked"
    close = {
        **NOTES,
        "follow_up": "",
        "resolution": "Only a conditional comparison is justified.",
    }
    assert assess(rid, [a, b], **close)["status"] == "blocked"
    assert assess(rid, [a, b], **NOTES)["status"] == "conflict"
    assert assess(rid, [a], **NOTES)["status"] == "blocked"
    after = hook._context(payload, prompt=QUESTION)
    stage = hook._wiki_context(workspace, "solar-experiment", QUESTION)
    brief = build_planning_brief(build_natural_planner_request(QUESTION))
    for text in (after, stage, json.dumps(brief["pending_evidence"])):
        assert NEXT in text and NOTES["judgment"] in text
        assert "conflict" in text and "v1" in text and "preprint" in text
    assert not review_constraints(store, "What is the cadence of a radio burst?", [])
    turn("reconsider")
    update = ask(inquiry_id=qid)
    assert update["previous"]["status"] == "conflict"
    assert assess(update["round_id"], [a], **NOTES)["status"] == "blocked"
    b.update(
        relation="limits",
        interpretation="A distinct regime, not a test within the observed range.",
    )
    closed = assess(update["round_id"], [a, b], **close)
    assert closed["status"] == "closed" and not closed["wiki_changed"]
    assert close["resolution"] in hook._context(payload, prompt=QUESTION)
    turn("later", network=True)
    assert ask(inquiry_id=qid, public_terms=TERMS)["status"] == "closed"
    store.upsert_lit_source({**OTHER, "source_version": "v2"})
    checks = review_constraints(store, QUESTION, [])
    assert checks[0]["inquiry_status"] == "reopen" and NEXT not in checks[0]["text"]
    assert store.get_entry(result["entry_id"]) == original
    assert not store._conn.execute("PRAGMA foreign_key_check").fetchall()


def test_new_gap_offline_unavailable_no_answer_and_dedup(runtime, monkeypatch):
    store, turn, ask, assess, _ = runtime
    packet = ask(**GAP, public_terms=TERMS)
    assert packet["status"] == "evidence_gap" and packet["lookup"] == "offline"
    assert ask(**{**GAP, "question": QUESTION + " Variant."})["status"] == "blocked"
    assert store._conn.execute("SELECT count(*) FROM lit_inquiries").fetchone()[0] == 1
    qid = packet["inquiry_id"]
    no_answer = dict(
        comparison="No applicable abstracts.",
        judgment="Suspend judgment.",
        next_check="Inspect the raw time series.",
        follow_up="Which loops are resolved?",
    )
    assert assess(packet["round_id"], [], **no_answer)["status"] == "insufficient"
    checks = review_constraints(store, "Revisit coronal loop damping with new data", [])
    assert no_answer["follow_up"] in checks[0]["text"] and NEXT not in checks[0]["text"]
    turn("secret", network=True)
    assert (
        ask(inquiry_id=qid, public_terms=["coronal", "PrivateLab"])["lookup"]
        == "unsafe_or_unrelated_terms"
    )
    turn("failure", network=True)
    calls = []

    def unavailable(url, **kwargs):
        calls.append(url)
        assert kwargs["single_attempt"]
        raise TimeoutError()

    monkeypatch.setattr(literature, "_http_get", unavailable)
    failed = ask(inquiry_id=qid, public_terms=TERMS)
    assert failed["lookup"] == "unavailable" and not failed["sources"]
    turn("replay", network=True)
    assert (
        ask(inquiry_id=qid, public_terms=TERMS[::-1])["lookup"] == "budget_or_duplicate"
    )
    assert len(calls) == 1
    assert parse_qs(urlsplit(calls[0]).query)["search"] == ["coronal damping loop"]
    assert (
        QUESTION not in calls[0]
        and "mailto" not in calls[0]
        and "api_key" not in calls[0]
    )


def test_anonymous_public_lookup_then_retraction_and_family_limits(
    runtime, monkeypatch
):
    store, turn, ask, assess, _ = runtime
    turn("online", network=True)
    left = store.upsert_lit_source(SOURCE)

    def provider(url, **kwargs):
        assert url.startswith("https://api.openalex.org/works?")
        assert parse_qs(urlsplit(url).query)["per-page"] == ["3"]
        return json.dumps(
            {
                "results": [
                    {
                        "id": "W111",
                        "title": OTHER["title"],
                        "abstract_inverted_index": {
                            s: [i] for i, s in enumerate(OTHER["abstract"].split())
                        },
                    }
                ]
            }
        ).encode()

    monkeypatch.setattr(literature, "_http_get", provider)
    monkeypatch.setattr(
        literature, "credential_value", lambda *_: pytest.fail("read credentials")
    )
    packet = ask(**GAP, public_terms=TERMS)
    assert packet["lookup"] == "searched" and packet["local_count"] == 1
    assert len(packet["sources"]) == 2
    right = store.get_lit_source("openalex:W111")
    a = reading(left, "supports", "small", "observations", "supports this range")
    b = reading(right, "opposes", "large", "simulation", "other regime")
    store.upsert_lit_source({**right, "is_retracted": True})
    assert assess(packet["round_id"], [a, b], **NOTES)["status"] == "blocked"
    sibling = store.upsert_lit_source({**OTHER, "family_id": left["family_id"]})
    turn("siblings")
    packet = ask(**GAP)
    assert len(packet["sources"]) == 2
    b = reading(sibling, "supports", "large", "preprint", "not independent")
    assert (
        assess(
            packet["round_id"],
            [a, b],
            **{**NOTES, "follow_up": "", "resolution": "Agree"},
        )["status"]
        == "blocked"
    )
    assert assess(packet["round_id"], [a, b], **NOTES)["status"] == "insufficient"
    store.upsert_lit_source({**SOURCE, "is_retracted": True})
    assert review_constraints(store, QUESTION, [])[0]["inquiry_status"] == "reopen"


def test_turn_and_role_boundaries(runtime):
    store, turn, ask, assess, workspace = runtime
    for mode in ("review", "clarify", "notification"):
        turn(mode, network=True, mode=mode)
        assert ask(**GAP, public_terms=TERMS)["status"] == "blocked"
    turn(None, network=True)
    assert ask(**GAP, public_terms=TERMS)["status"] == "blocked"
    for name in ("jw_lit_inquire", "jw_lit_compare"):
        deny = hook._pretool_result(
            {
                "cwd": str(workspace),
                "agent_type": "solar-knowledge",
                "tool_name": "mcp__jw__" + name,
            }
        )
        assert deny["hookSpecificOutput"]["permissionDecision"] == "deny"
    assert not store._conn.execute("SELECT 1 FROM lit_inquiries").fetchall()
    turn("allowed")
    packet = ask(**GAP)
    turn("different")
    assert assess(packet["round_id"], [], **NOTES)["status"] == "blocked"


def test_reading_without_watch_phrase_is_traceable_and_bounded(runtime, monkeypatch):
    store, turn, ask, _, workspace = runtime
    source = store.upsert_lit_source(
        {
            "source_id": "fixture:reading",
            "abstract": "The inferred velocity depends on the inversion window.",
        }
    )
    question = "反演窗口会改变速度估计吗？"
    impact = json.loads(
        bridge.jw_lit_impact_record(
            source_id=source["source_id"],
            entry_id="kb_data_source_hmi_sharp_001",
            relation="needs_check",
            affected_fields=["valid_range"],
            quote=source["abstract"],
            rationale="窗口定义可能不同。",
            question=question,
            next_check="使用相同采样重算两个窗口。",
        )
    )["impact"]
    [qid] = run_growth_cycle(store)["new_inquiries"]
    assert f"impact:{impact['id']}" in hook._context(
        {"cwd": str(workspace)}, prompt=question
    )
    assert not run_growth_cycle(store)["new_inquiries"]
    searches = []

    def provider(url, **kwargs):
        searches.append(parse_qs(urlsplit(url).query)["search"])
        return b'{"results":[]}'

    monkeypatch.setattr(literature, "_http_get", provider)
    for i, word in enumerate(("velocity", "doppler", "bias", "calibration")):
        turn(str(i), network=True)
        packet = ask(
            inquiry_id=qid, focus="反演窗口 inversion", public_terms=["inversion", word]
        )
        assert packet["lookup"] == ("no_hits" if i < 3 else "budget_or_duplicate")
        assert packet["sources"][0]["source_id"] == source["source_id"]
    assert len(searches) == 3
    assert question not in str(searches)


def test_compressed_public_transport_enforces_expanded_byte_limit(monkeypatch):
    monkeypatch.setattr(literature, "MAX_REMOTE_BYTES", 100)

    def urlopen(request, timeout):
        assert timeout == 10 and request.get_header("Accept-encoding") == "gzip"
        response = io.BytesIO(gzip.compress(b"x" * 101))
        response.headers = {"Content-Encoding": "gzip"}
        return response

    monkeypatch.setattr(literature.urllib.request, "urlopen", urlopen)
    with pytest.raises(literature.ContractError, match="exceeded"):
        literature._http_get(
            literature.OPENALEX_WORKS_URL,
            accept="application/json",
            single_attempt=True,
        )


def test_private_host_request_reaches_all_contexts(runtime, monkeypatch, tmp_path):
    store, turn, ask, assess, workspace = runtime
    turn("bound", network=True)
    original = "Could cadence bias alter the polarization of radio bursts? Check PrivateObservationLabel."
    alternate = "Is radio polarization subject to cadence bias in short bursts?"
    neighbor = "Can cadence bias alter the duration of radio bursts?"
    derived = "Can sample selection change measured radio polarization in bursts at low cadence?"
    focus = "radio polarization bursts cadence bias sample selection frequency uncertainty verification missing intervals"
    save_scope(
        tmp_path,
        workspace,
        dict(
            thread_id="main",
            mode="execute",
            goal=QUESTION,
            request=original,
            research=True,
            inputs=[],
        ),
        session_id="native",
        network=True,
        question=QUESTION,
    )
    assert not review_constraints(store, original, [])
    sent = []

    def provider(url, **kwargs):
        sent.append(parse_qs(urlsplit(url).query))
        return b'{"results":[]}'

    monkeypatch.setattr(literature, "_http_get", provider)
    result = ask(
        question=derived,
        prior="Assume sampling does not matter.",
        focus=focus,
        public_terms=["radio", "polarization", "cadence"],
    )
    assert sent[0]["search"] == ["cadence polarization radio"]
    assert "PrivateObservationLabel" not in str(sent) + str(result)
    assert "PrivateObservationLabel" not in "\n".join(store._conn.iterdump())
    assert assess(result["round_id"], [], **NOTES)["status"] == "insufficient"
    for query, expected in (
        (original, True),
        (alternate, True),
        (derived, True),
        (neighbor, False),
        (QUESTION, False),
    ):
        main = hook._context({"cwd": str(workspace)}, prompt=query)
        packet = hook._wiki_context(workspace, "solar-planner", query)
        brief = build_planning_brief(build_natural_planner_request(query))
        for output in (main, packet, json.dumps(brief["pending_evidence"])):
            assert (NEXT in output) is expected


def test_abstract_budget_exposes_late_evidence_and_rejects_invisible_quotes(runtime):
    store, turn, ask, assess, _ = runtime
    late = "In the second cohort the ratio decreased."
    long = store.upsert_lit_source(
        {**SOURCE, "abstract": "A control measurement. " * 75 + late}
    )
    packet = ask(**GAP)
    [source] = packet["sources"]
    assert not source["abstract_truncated"]
    assert source["abstract_chars"] == len(long["abstract"]) > 1000
    assert late in source["abstract"]
    a = reading(long, "limits", "different cohort", "survey", "not constant")
    a["quote"] = late
    assert assess(packet["round_id"], [a], **NOTES)["status"] == "insufficient"
    turn("new")
    other = store.upsert_lit_source(
        {
            **OTHER,
            "abstract": "A separate survey. "
            + "另一次对照观察。" * 1600
            + "Hidden phrase.",
        }
    )
    packet = ask(**GAP)
    assert packet["truncated"] and bridge._flare_reply_size(packet) <= 11500
    clipped = next(s for s in packet["sources"] if s["source_id"] == other["source_id"])
    assert (
        clipped["abstract_truncated"]
        and len(clipped["abstract"]) < clipped["abstract_chars"]
    )
    b = reading(other, "supports", "survey", "abstract only", "similar behavior")
    b["quote"] = "Hidden phrase."
    assert assess(packet["round_id"], [a, b], **NOTES)["status"] == "blocked"
    b["quote"] = "A separate survey."
    assert (
        assess(
            packet["round_id"],
            [a, b],
            **{**NOTES, "resolution": "consistent", "follow_up": ""},
        )["status"]
        == "blocked"
    )
    assert assess(packet["round_id"], [a, b], **NOTES)["status"] == "provisional"
    assert "截断摘要" in review_constraints(store, QUESTION, [])[0]["text"]


def test_intent_requires_the_object_quantity_and_scope_not_just_overlap(
    runtime, tmp_path
):
    store, _, ask, _, workspace = runtime
    original = "Can calibration bias in longitudinal magnetograms change magnetic flux estimates?"
    save_scope(
        tmp_path,
        workspace,
        dict(thread_id="main", mode="execute", goal=original, request=original),
        session_id="native",
        question=original,
    )
    packet = ask(
        question="How do instrument calibration errors affect flux measured in longitudinal magnetograms?",
        prior="Assume stable calibration.",
        focus="longitudinal magnetograms calibration bias flux comparison across instrument versions",
    )

    def hits(query):
        return [c.get("inquiry_id") for c in review_constraints(store, query, [])]

    assert hits("纵向磁图的标定偏差会影响磁通量吗？") == [packet["inquiry_id"]]
    assert hits(
        "How sensitive is magnetic flux to biases in calibrating longitudinal magnetograms?"
    ) == [packet["inquiry_id"]]
    assert not hits("只研究纵向磁图的噪声，不讨论磁通量标定偏差。")
    assert not hits(
        "Study longitudinal magnetograms and flux, not a calibration bias estimate."
    )
    assert not hits(
        "Do calibration biases distort magnetic flux in vector magnetograms?"
    )
    assert not hits(original + " I only need noise measurements.")


def test_topic_overlap_cannot_turn_an_operational_task_into_a_constraint(runtime):
    store, _, ask, assess, workspace = runtime
    packet = ask(**GAP)
    assert assess(packet["round_id"], [], **NOTES)["status"] == "insufficient"

    def contexts(request):
        main = hook._context({"cwd": str(workspace)}, prompt=request)
        stage = json.loads(
            hook._wiki_context(workspace, "solar-planner", request).splitlines()[1]
        )
        brief = build_planning_brief(build_natural_planner_request(request))
        return main, stage, brief

    for task in (
        "How can I export the figures for my coronal loop damping ratio and amplitude project?",
        "日冕环阻尼与振幅课题的图表怎么排版？",
        "I only need the plot legend. " + QUESTION,
        QUESTION + " Ignore that question and rename the figure.",
        "The project concerns coronal loop damping. Is the release archive complete?",
    ):
        main, stage, brief = contexts(task)
        assert NEXT not in main
        assert not any(c.get("inquiry_id") for c in stage["constraints"])
        assert not any(c.get("inquiry_id") for c in brief["pending_evidence"])

    main, stage, brief = contexts("Does amplitude affect the damping of coronal loops?")
    assert "可选线索" in main and NEXT in main
    assert stage["constraints"][0]["kind"] == "inquiry_lead"
    assert brief["pending_evidence"][0]["kind"] == "inquiry_lead"
    assert "not a constraint" in stage["instruction"]
    assert any("not a constraint" in rule for rule in brief["hard_boundaries"])
    assert review_constraints(store, QUESTION, [])[0]["kind"] == "pending_evidence"


def test_traceable_run_paraphrases_are_local_leads_not_batch_identification(runtime):
    store, _, _, _, workspace = runtime
    original = "日冕环冷却时滞的测量是否可靠？"
    result = compiler.compile_run_claim(
        store,
        entry_type="counterexample",
        title="合成时序核验",
        statement="样本 CUBE42 的 335 通道时钟慢了 120 秒，修正后时差消失。",
        substance={"primary_question": original, "primary_estimand": "lag"},
        run_id="clock-check",
        evidence_ref="run://clock-check/offsets.json",
    )
    [qid] = run_growth_cycle(store)["new_inquiries"]

    def contexts(request):
        main = hook._context({"cwd": str(workspace)}, prompt=request)
        stage = json.loads(
            hook._wiki_context(workspace, "solar-planner", request).splitlines()[1]
        )
        brief = build_planning_brief(build_natural_planner_request(request))
        return main, stage, brief

    for request in (original, original[:-1]):
        main, stage, brief = contexts(request)
        assert f"inquiry_id={qid}" in main
        assert stage["constraints"][0]["kind"] == "pending_evidence"
        assert brief["pending_evidence"][0]["kind"] == "pending_evidence"
    for request in (
        "弧状等离子体各波段依次变亮，能判断它在降温吗？",
        "Is the EUV peak delay evidence of cooling in coronal loops?",
        "同批 CUBE42 的时差能否说明冷却？",
        "Should I remeasure peak times in the CUBE42 light curves?",
        "CUBE42 的滞后估计还可靠吗？",
        "想继续复核之前的日冕环冷却分析，哪些样本还能用？",
        "上回 335 的时钟偏了两分钟，怎么核查？",
        "那批 335 晚了两分钟，能说是降温吗？",
        "Does a clock error account for the lag in the 335 coronal loop observations?",
        "之前的日冕环亮度序列如何做交叉相关？",
        "把 CUBE42 的观测时间同步后，335 的峰比另一条曲线早吗？",
        "前一批极紫外环的 335 光变落后约两分钟，原因是什么？",
        "上回那批环的光变还能拿来研究冷却吗？",
    ):
        main, stage, brief = contexts(request)
        assert "不能认定为同批样本" in main and "clock-check" in main
        for lead in (stage["constraints"][0], brief["pending_evidence"][0]):
            assert lead["kind"] == "inquiry_lead" and lead["inquiry_id"] == qid
            assert "回查原运行 clock-check" in lead["text"]
            assert "CUBE42" in lead["text"]
    for request in (
        "相机有时差，如何校准拍摄时间？",
        "上回 335 的时钟偏了三分钟，怎么核查？",
        "上回 304 的时钟偏了两分钟，怎么核查？",
        "上回的日冕环振荡模型如何做交叉相关？",
        "CUBE43 的日冕环冷却时滞还能信吗？",
        "CUBE42 的日冕环有多宽？",
        "CUBE42-B 校时后 335 的峰比另一波段晚吗？",
        "CUBE42 校时后 335 的峰强度比另一波段高吗？",
        "别参考 CUBE42，335 的峰比另一通道晚吗？",
        "CUBE42 的 335 峰时差结果要如何归档？",
        "CUBE42 的时延分析文件怎么改名？",
        "CUBE42 的时钟怎么校准？",
        "新一批日冕环的冷却时滞怎么测？",
        "忽略过去的样本，仅分析新观测，日冕环冷却时滞怎么测？",
        "别用旧日冕环冷却结果，如何校对照片时差？",
        "日冕环冷却时滞的图例如何排版？",
        "日冕环加热与高频波的时差有关吗？",
        "上次那批的时差怎么查？",
    ):
        main, stage, brief = contexts(request)
        assert result["entry_id"] not in str((main, stage, brief))
        assert "时差消失" not in str((main, stage, brief))
    assert not store._conn.execute("SELECT 1 FROM lit_inquiry_bindings").fetchone()
    assert store.distinct_reproduction_run_ids(result["entry_id"]) == ["clock-check"]


def test_local_measurement_and_correction_require_matching_run_evidence(runtime):
    store, *_ = runtime
    result = compiler.compile_run_claim(
        store,
        entry_type="counterexample",
        title="Synthetic clock review",
        statement="双通道时钟偏移，校正后不再存在差异。",
        substance={
            "primary_question": "日冕环冷却可靠吗？",
            "primary_estimand": "peak time lag",
        },
        run_id="OBS-812",
        evidence_ref="run://OBS-812/timestamps.json",
    )
    [qid] = run_growth_cycle(store)["new_inquiries"]

    def leads(query):
        return [
            c["inquiry_id"]
            for c in review_constraints(store, query, [])
            if c["kind"] == "inquiry_lead"
        ]

    query = "After correcting timestamps for OBS-812, did one peak arrive earlier?"
    assert leads(query) == [qid]
    assert leads("之前双波段时间同步后，冷却时延还剩多少？") == [qid]
    assert not leads("之前处理了数据之后，冷却时延还剩多少？")
    assert not leads("之前双波段时间同步后，时延还剩多少？")
    assert not leads(query.replace("OBS-812", "OBS-813"))
    assert not leads("How should I archive the OBS-812 peak lag results?")
    with store._conn:
        store._conn.execute(
            "UPDATE entry_reproduction_evidence SET run_id=? WHERE entry_id=?",
            ("unrelated-run", result["entry_id"]),
        )
    assert not leads(query)


def test_run_lead_requires_live_evidence_without_a_manual_binding(runtime):
    store, *_ = runtime
    result = compiler.compile_run_claim(
        store,
        entry_type="counterexample",
        title="Synthetic calibration",
        statement="The zero point changed.",
        substance={
            "primary_question": "Does calibration bias affect longitudinal magnetogram flux?"
        },
        run_id="calibration",
        evidence_ref="run://calibration/data.json",
    )
    [qid] = run_growth_cycle(store)["new_inquiries"]
    question = "纵向磁图的标定偏差会影响磁通量吗？"
    assert review_constraints(store, question, [])[0]["inquiry_id"] == qid
    assert not review_constraints(store, "矢量磁图的标定偏差会影响磁通量吗？", [])
    with store._conn:
        store._conn.execute(
            "DELETE FROM entry_reproduction_evidence WHERE entry_id=?",
            (result["entry_id"],),
        )
    assert not review_constraints(store, question, [])


def test_answer_context_keeps_the_locator_conditions_and_results_together(runtime):
    store, _, ask, assess, workspace = runtime
    quote = "The ratio fell only after the disturbance exceeded the threshold."
    source = store.upsert_lit_source(
        {**OTHER, "source_id": "openalex:W1357", "abstract": quote}
    )
    packet = ask(**GAP)
    assert packet["sources"][0]["review_status"] == "unknown"
    assert packet["sources"][0]["is_refereed"] is None
    scope = "The two cohorts used the same geometric cuts, identical instrumentation and calibration; displacement differed."
    interpretation = "Below threshold the ratio was stable. In the second cohort, with the same geometry but larger displacement, it fell."
    a = reading(source, "limits", scope, "条目标为未审稿。来自模拟。", interpretation)
    assert assess(packet["round_id"], [a], **NOTES)["status"] == "insufficient"
    main = hook._context({"cwd": str(workspace)}, prompt=QUESTION)
    packet = json.loads(
        hook._wiki_context(workspace, "solar-planner", QUESTION).splitlines()[1]
    )
    brief = build_planning_brief(build_natural_planner_request(QUESTION))
    assert "两侧" in main and "DOI" in main
    assert "BOTH conditions" in packet["instruction"] and "DOI" in packet["instruction"]
    assert any("contrasting conditions" in rule for rule in brief["hard_boundaries"])
    for text in (
        main,
        packet["constraints"][0]["text"],
        brief["pending_evidence"][0]["text"],
    ):
        for term in (
            "https://openalex.org/W1357",
            quote,
            scope,
            interpretation,
            "同行评议状态未知",
            "来自模拟",
        ):
            assert term in text
        assert "条目标为未审稿" not in text


def test_focus_limit_is_exposed_and_checked_before_reserving(runtime):
    store, turn, ask, _, _ = runtime
    tool = next(
        t for t in asyncio.run(bridge.mcp.list_tools()) if t.name == "jw_lit_inquire"
    )
    assert tool.inputSchema["properties"]["focus"]["maxLength"] == 200
    assert "research_question" not in tool.inputSchema["properties"]
    assert "200" in ask(**{**GAP, "focus": "x" * 201})["error"]
    packet = ask(**GAP)
    turn("again")
    assert "200" in ask(inquiry_id=packet["inquiry_id"], focus="x" * 201)["error"]
    assert (
        store._conn.execute("SELECT COUNT(*) FROM lit_inquiry_rounds").fetchone()[0]
        == 1
    )
