"""Comprehensive tests for 金乌 bot literature-driven research swarm."""

from __future__ import annotations

import asyncio
import hashlib
import json
import sqlite3
import uuid
from pathlib import Path

import pytest
from starlette.applications import Starlette
from starlette.testclient import TestClient

from jw.bot import followup
from jw.bot import service as bot_service
from jw.bot import swarm as bot_swarm
from jw.bot import tools as bot_tools
from jw.bot.service import WAKE_MARKER, bot_actor, bot_thread_id
from jw.codex_runtime import research_control
from jw.http_api import bot_api, tasks_api
from jw.tasks.dispatch import Dispatcher
from jw.tasks.service import TaskError, TaskService
from jw.workspaces import ensure_thread_workspace


def _key() -> str:
    return str(uuid.uuid4())


class FakeKnowledgeStore:
    """Minimal SQLite-backed store mirroring knowledge_base.store.KnowledgeStore."""

    def __init__(self, rows: list[dict]):
        self._conn = sqlite3.connect(":memory:", check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute(
            """
            CREATE TABLE lit_sources (
                source_id TEXT PRIMARY KEY,
                canonical_source_id TEXT,
                family_id TEXT,
                title TEXT,
                authors TEXT,
                year INTEGER,
                doi TEXT,
                url TEXT,
                publication_date TEXT,
                is_refereed INTEGER DEFAULT 0,
                is_retracted INTEGER DEFAULT 0,
                abstract TEXT
            )
            """
        )
        for row in rows:
            self.upsert(row)

    def upsert(self, row: dict) -> None:
        self._conn.execute(
            "INSERT OR REPLACE INTO lit_sources VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                row["source_id"],
                row.get("canonical_source_id") or row["source_id"],
                row.get("family_id") or row["source_id"],
                row["title"],
                json.dumps(row.get("authors") or []),
                row.get("year", 2025),
                row.get("doi", ""),
                row.get("url", ""),
                row.get("publication_date", ""),
                int(bool(row.get("is_refereed", False))),
                int(bool(row.get("is_retracted", False))),
                row.get("abstract", ""),
            ),
        )
        self._conn.commit()

    def get_lit_source(self, source_id: str) -> dict | None:
        row = self._conn.execute(
            "SELECT * FROM lit_sources WHERE source_id=?", (source_id,)
        ).fetchone()
        if row is None:
            return None
        d = dict(row)
        d["authors"] = json.loads(d["authors"] or "[]")
        return d

    def resolve_lit_source(self, source_id: str) -> dict | None:
        row = self.get_lit_source(source_id)
        if row is None:
            return None
        return self.get_lit_source(row.get("canonical_source_id") or source_id) or row


class FakeBotCodex:
    def __init__(self, base: Path):
        self.base = base
        self.bot_id = bot_thread_id(base)
        self._threads = {}
        self._messages = {}
        self.turns = []
        self.ready = True

    async def ensure_ready(self):
        return self.ready

    async def start_turn(self, thread_id, text, cwd, model, provider, mode="manual"):
        turn_id = f"turn-{len(self.turns) + 1}"
        self.turns.append({"thread_id": thread_id, "text": text, "cwd": cwd})
        rec = self._threads.setdefault(
            thread_id, {"kind": "bot", "title": "金乌 bot", "createdAt": 1.0}
        )
        rec.setdefault("turnInputs", {})[turn_id] = text
        self._messages.setdefault(thread_id, []).append(
            {"type": "human", "content": text}
        )
        return {"threadId": thread_id, "turnId": turn_id}

    def _thread_status(self, thread_id):
        return "idle"

    def update_thread_metadata(self, thread_id, patch):
        self._threads.setdefault(thread_id, {}).update(patch)


@pytest.fixture
def base(tmp_path, monkeypatch):
    root = tmp_path / "base"
    root.mkdir()
    monkeypatch.setenv("JW_MEMORIES_DIR", str(tmp_path / "memories"))
    monkeypatch.setenv("JW_MEMORY_QUEUE", str(tmp_path / "memory-queue.sqlite3"))
    monkeypatch.setattr("jw.paths.WORKSPACE_ROOT", str(root))
    monkeypatch.setattr(
        "jw.codex_runtime.mcp_bridge.WORKSPACE_ROOT", str(root), raising=False
    )
    return root


@pytest.fixture
def service(base):
    return TaskService(base)


@pytest.fixture
def kb_store():
    return FakeKnowledgeStore(
        [
            {
                "source_id": "arxiv:2601.10001",
                "family_id": "fam:2601.10001",
                "title": "Temporal Video Backbones for Magnetogram Flare Forecasting",
                "authors": ["Zhang, A.", "Li, B."],
                "year": 2026,
                "url": "https://arxiv.org/abs/2601.10001v2",
                "abstract": "We propose out-of-fold multi-point temporal fusion over magnetogram embeddings to improve low-FPR flare forecasting under strict AR-disjoint splits.",
            },
            {
                "source_id": "arxiv:2511.20002",
                "family_id": "fam:2511.20002",
                "title": "Top-Push Ranking and Calibration Losses for Rare Solar Flares",
                "authors": ["Chen, C.", "Wang, D."],
                "year": 2025,
                "url": "https://arxiv.org/abs/2511.20002",
                "abstract": "Pairing focal BCE with a Top-Push ranking penalty and post-hoc Platt scaling improves pAUC10 and HSS on imbalanced M1.0+ 24h flare prediction.",
            },
            {
                "source_id": "arxiv:2505.30003",
                "family_id": "fam:2505.30003",
                "title": "Multi-Fold Solar Magnetogram Representation Alignment",
                "authors": ["Liu, E."],
                "year": 2025,
                "url": "https://arxiv.org/abs/2505.30003",
                "abstract": "Year-leave-one-out fold training and logit-space ensembling stabilize cross-fold visual embedding drift across solar cycle phases.",
            },
            {
                "source_id": "arxiv:2401.99999",
                "family_id": "fam:2401.99999",
                "title": "Retracted Flare Paper Should Never Appear",
                "authors": ["Bad, X."],
                "year": 2026,
                "url": "https://arxiv.org/abs/2401.99999",
                "is_retracted": True,
                "abstract": "Retracted content.",
            },
        ]
    )


def _make_search_fn(kb_store: FakeKnowledgeStore):
    def fake_search(store, query, *, source, limit, from_year, to_year, sort):
        # Deliberately mimic literature.search_literature: returns metadata WITHOUT abstract body.
        return {
            "status": "ok",
            "results": [
                {
                    "source_id": "arxiv:2601.10001",
                    "family_id": "fam:2601.10001",
                    "title": "Temporal Video Backbones for Magnetogram Flare Forecasting",
                    "authors": ["Zhang, A.", "Li, B."],
                    "year": 2026,
                    "url": "https://arxiv.org/abs/2601.10001v1",
                    "abstract_chars": 150,
                    "is_retracted": False,
                },
                {
                    "source_id": "arxiv:2511.20002",
                    "family_id": "fam:2511.20002",
                    "title": "Top-Push Ranking and Calibration Losses for Rare Solar Flares",
                    "authors": ["Chen, C.", "Wang, D."],
                    "year": 2025,
                    "url": "https://arxiv.org/abs/2511.20002",
                    "abstract_chars": 140,
                    "is_retracted": False,
                },
                {
                    "source_id": "arxiv:2401.99999",
                    "family_id": "fam:2401.99999",
                    "title": "Retracted Flare Paper Should Never Appear",
                    "year": 2026,
                    "url": "https://arxiv.org/abs/2401.99999",
                    "is_retracted": True,
                },
            ],
        }

    return fake_search


def _sample_proposals(r_ids: list[str]) -> list[dict]:
    return [
        {
            "branch_key": "loyo_oof_folds",
            "title": "年份留一多折 OOF Swin-B 稳健化",
            "angle": "数据划分与表征稳健性",
            "literature_refs": [r_ids[0], r_ids[2]] if len(r_ids) >= 3 else [r_ids[0]],
            "hypothesis": "用年份留一 OOF 替换 AR%3 可消除 fold1/2 质量塌陷并提升 validation pAUC10 ≥ 0.005。",
            "method": "在 ≤2022 内按观测年份划分 5 折训练 augmented Swin-B，保持相同四点采样与 AR-disjoint 评估。",
            "control": "对比现有 AR%3 3-fold `final_oofnp_balanced`。",
            "success_criteria": "validation-second-half pAUC10 提高且 2024–2025 AR cluster bootstrap CI 下界 > 0。",
            "boundary_check": "仅使用 JW-FD 磁图帧与体系内历史，不使用 GOES/AIA/SHARP。",
        },
        {
            "branch_key": "top_push_paired",
            "title": "Top-Push 排序损失单因素配对消融",
            "angle": "损失函数与低误报校准",
            "literature_refs": [r_ids[1]],
            "hypothesis": "同架构同种子下加入 Top-Push 排序惩罚相对纯 BCE 可显著提升低误报区 FPR10-TSS。",
            "method": "在 `swinoof_logit5` 与 `swinoof_all_nopos` 上固定骨干嵌入与随机种子，仅切换 BCE vs BCE+Top-Push 并执行 Platt 校准。",
            "control": "同架构、同种子纯 BCE 训练与 validation-first-half 凸融合权重对照。",
            "success_criteria": "validation pAUC10 与 FPR10-TSS 同时优于纯 BCE，并报告 95% AR cluster bootstrap CI。",
            "boundary_check": "严格遵循纯 JW-FD/JW-SSD 边界，无外部 X 射线或 SHARP 输入。",
        },
    ]


# ---------------------------------------------------------------------------
# Literature scouting, deduplication, offline honesty, validation
# ---------------------------------------------------------------------------


def test_survey_enriches_abstracts_dedups_and_filters_retracted(kb_store, monkeypatch):
    monkeypatch.setattr(
        "knowledge_base.context.build_knowledge_context",
        lambda store, query, stage, limit, record_usage: {
            "entries": [
                {
                    "id": "wiki-jwfd-v3",
                    "title": "JW-FD v3 baseline",
                    "type": "experiment_paradigm",
                    "status": "canonical",
                    "source_ref": "internal/jw-fd-v3",
                    "content": {
                        "summary": "AR-disjoint temporal split <=2022 / 2023 / 2024-2025"
                    },
                }
            ]
        },
    )
    payload = bot_swarm.search_literature_for_bot(
        ["solar flare magnetogram", "solar flare ranking"],
        store_factory=lambda: kb_store,
        search_fn=_make_search_fn(kb_store),
    )
    assert payload["offline_mode"] is False
    titles = [p["title"] for p in payload["papers"]]
    assert "Retracted Flare Paper Should Never Appear" not in titles
    # Deduped across two queries and local KB: 3 unique valid papers.
    assert payload["paper_count"] == 3
    assert [p["id"] for p in payload["papers"]] == ["R1", "R2", "R3"]
    # Abstracts enriched from KnowledgeStore despite search_fn omitting them!
    assert all(len(p["abstract"]) > 40 for p in payload["papers"])
    assert payload["wiki_anchors"][0]["id"] == "wiki-jwfd-v3"


def test_survey_offline_mode_uses_local_kb_only(kb_store):
    called = []

    def should_not_run(*args, **kwargs):
        called.append(True)
        return {"results": []}

    payload = bot_swarm.search_literature_for_bot(
        ["magnetogram flare"],
        allow_network=False,
        store_factory=lambda: kb_store,
        search_fn=should_not_run,
    )
    assert called == []
    assert payload["offline_mode"] is True
    assert payload["live_hits"] == 0
    assert payload["kb_hits"] == 3


def test_validate_proposals_enforces_grounding_and_diversity(kb_store):
    survey = bot_swarm.search_literature_for_bot(
        ["solar flare"],
        allow_network=False,
        store_factory=lambda: kb_store,
    )
    papers = survey["papers"]
    valid = bot_swarm.validate_proposals(
        _sample_proposals([p["id"] for p in papers]), papers
    )
    assert len(valid) == 2

    # Fabricated paper ID rejected.
    bad_ref = _sample_proposals(["R1", "R2", "R3"])
    bad_ref[1]["literature_refs"] = ["R99"]
    with pytest.raises(TaskError, match="R99"):
        bot_swarm.validate_proposals(bad_ref, papers)

    # Single paper across all branches rejected when >=2 papers exist.
    single_paper = _sample_proposals(["R1", "R1", "R1"])
    with pytest.raises(TaskError, match="2 篇不同"):
        bot_swarm.validate_proposals(single_paper, papers)

    # Less than 2 branches rejected.
    with pytest.raises(TaskError, match="2 到 6"):
        bot_swarm.validate_proposals(valid[:1], papers)

    # Duplicate branch_key rejected.
    dup = _sample_proposals(["R1", "R2", "R3"])
    dup[1]["branch_key"] = dup[0]["branch_key"]
    with pytest.raises(TaskError, match="重复"):
        bot_swarm.validate_proposals(dup, papers)

    # Empty papers require explicit evidence_gap.
    no_paper_bad = _sample_proposals(["R1", "R2", "R3"])
    for item in no_paper_bad:
        item["literature_refs"] = []
    with pytest.raises(TaskError, match="evidence_gap"):
        bot_swarm.validate_proposals(no_paper_bad, [])
    for item in no_paper_bad:
        item["evidence_gap"] = "离线环境无可用知识库文献"
    assert len(bot_swarm.validate_proposals(no_paper_bad, [])) == 2


def test_auto_ideation_and_cross_critique_handles_partial_timeout(service, kb_store):
    actor = bot_actor(service.base)
    surveyed = bot_swarm.survey_swarm(
        service,
        {
            "goal": "提升 JW-FD 磁图耀斑预报模型",
            "constraints": "仅用 JW-FD/JW-SSD",
            "allow_network": False,
        },
        actor=actor,
        store_factory=lambda: kb_store,
    )["swarm"]

    async def fake_ideation(base, doc, *, angles, critique=True):
        # Simulate 3 angles requested, 1 timed out, 2 succeeded + cross-critiqued.
        drafts = _sample_proposals(["R1", "R2", "R3"])
        critiques = [
            {
                "reviewer": "top_push_paired",
                "target": "loyo_oof_folds",
                "comment": "确认验证期 2023 与测试期 2024-2025 未参与折模型选择。",
            },
            {
                "reviewer": "loyo_oof_folds",
                "target": "top_push_paired",
                "comment": "请固定 Platt 校准仅用 validation-second-half，避免过拟合。",
            },
        ]
        traces = [
            {"angle": angles[0], "draft": drafts[0]},
            {"angle": angles[1], "error": "TimeoutError"},
            {"angle": angles[2], "draft": drafts[1]},
        ]
        return drafts, critiques, traces

    proposed = bot_swarm.propose_swarm(
        service,
        {
            "swarm_id": surveyed["id"],
            "num_branches": 3,
            "deferred_ideas": [
                {
                    "title": "融合 GOES X 射线通量与 SHARP 特征",
                    "reason": "超出仅用 JW-FD/JW-SSD 数据边界",
                    "future_requirement": "需用户放开多源外部数据限制",
                }
            ],
        },
        actor=actor,
        ideation_fn=fake_ideation,
    )["swarm"]
    assert proposed["status"] == "proposed"
    assert len(proposed["proposals"]) == 2
    assert len(proposed["critiques"]) == 2
    assert len(proposed["deferred_ideas"]) == 1
    assert any(t.get("error") == "TimeoutError" for t in proposed["proposer_traces"])


# ---------------------------------------------------------------------------
# Concurrent launch, upload handoff, barrier wake, synthesis & HTTP surface
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_dispatcher_reconcile_launches_pending_concurrently(service):
    active_count = 0
    max_concurrent = 0
    started = asyncio.Event()
    proceed = asyncio.Event()

    class ConcurrentAdapter:
        async def prepare(self, target, task):
            tid = str(uuid.uuid4())
            b = ensure_thread_workspace(tid, service.base, first_request=task["title"])
            return {
                "thread_id": tid,
                "runtime": "codex",
                "workspace_path": b.workspace_path,
                "workspace": str(b.workspace),
                "project_id": b.project_id,
                "new_thread": True,
                "title": task["title"],
            }

        async def start(self, dispatch):
            nonlocal active_count, max_concurrent
            active_count += 1
            max_concurrent = max(max_concurrent, active_count)
            if active_count >= 3:
                started.set()
            await asyncio.wait_for(proceed.wait(), timeout=2.0)
            active_count -= 1
            return f"run-{dispatch['id'][:8]}"

        async def status(self, dispatch):
            return "running", dispatch["run_id"]

    dispatcher = Dispatcher(service, ConcurrentAdapter())
    for i in range(3):
        task = service.create({"title": f"branch-{i}"}, _key())["task"]
        await dispatcher.dispatch(
            task["id"],
            {"expected_revision": task["revision"], "target": {"kind": "new"}},
            _key(),
        )

    reconcile_task = asyncio.create_task(dispatcher.reconcile())
    await asyncio.wait_for(started.wait(), timeout=2.0)
    proceed.set()
    await asyncio.wait_for(reconcile_task, timeout=2.0)
    assert max_concurrent == 3


def test_end_to_end_jwfd_swarm_barrier_synthesis_and_http(
    service, kb_store, monkeypatch
):
    actor = bot_actor(service.base)
    bot_id = bot_thread_id(service.base)
    bot_binding = ensure_thread_workspace(bot_id, service.base, shared=False)
    report_bytes = b"# JW-FD v3 baseline report"
    (Path(bot_binding.workspace) / "inputs" / "jwfd_v3.md").write_bytes(report_bytes)
    manifest_path = Path(bot_binding.workspace) / "input_manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["inputs"].append(
        {
            "path": "inputs/jwfd_v3.md",
            "sha256": hashlib.sha256(report_bytes).hexdigest(),
        }
    )
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")

    # 1. Proactive survey auto-creates Parent Task in_progress
    survey_out = bot_swarm.survey_swarm(
        service,
        {
            "title": "JW-FD 下一代 v4 并行探索",
            "goal": "基于最新太阳耀斑文献提升 JW-FD 磁图预报模型的 pAUC10 与低误报 TSS",
            "constraints": "仅使用 JW-FD/JW-SSD 体系内数据；禁止 GOES、AIA、SHARP 外部特征。",
            "baseline_summary": "final_oofnp_balanced: AUC 0.9002, pAUC10 0.5027, TSS 0.6345",
        },
        actor=actor,
        store_factory=lambda: kb_store,
        search_fn=_make_search_fn(kb_store),
    )
    s_res = survey_out["swarm"]
    parent_task = survey_out["parent_task"]
    assert s_res["status"] == "surveyed"
    assert s_res["code"] == "SWARM-1"
    assert parent_task is not None
    assert parent_task["id"] == s_res["parent_task_id"]
    assert parent_task["swarm_id"] == s_res["id"]
    assert parent_task["swarm_role"] == "parent"
    assert parent_task["status"] == "in_progress"

    # 2. Propose grounded branches + deferred out-of-scope idea
    p_res = bot_swarm.propose_swarm(
        service,
        {
            "swarm_id": s_res["id"],
            "mode": "manual",
            "proposals": _sample_proposals(["R1", "R2", "R3"]),
            "deferred_ideas": [
                {
                    "title": "原始 FITS 双阈值高动态范围三通道",
                    "reason": "当前 MP4/PNG 已 ±800G 截断，需原始 FITS。",
                }
            ],
        },
        actor=actor,
    )["swarm"]
    assert p_res["status"] == "proposed"

    # 3. Parallel launch with idempotency + attachment handoff
    launch_mid = _key()
    bot_turn = {
        "thread_id": bot_id,
        "network": False,
        "uploads": ["inputs/jwfd_v3.md"],
    }
    launched = bot_swarm.launch_swarm(
        service,
        {"swarm_id": s_res["id"], "mutation_id": launch_mid},
        actor=actor,
        bot_turn=bot_turn,
    )
    replayed = bot_swarm.launch_swarm(
        service,
        {"swarm_id": s_res["id"], "mutation_id": launch_mid},
        actor=actor,
        bot_turn=bot_turn,
    )
    assert replayed["swarm"]["id"] == launched["swarm"]["id"]
    assert len(launched["branches"]) == 2
    branch_ids = [b["task_id"] for b in launched["branches"]]

    # Verify upload staging copies jwfd_v3.md cleanly into BOTH branch workspaces
    from jw.tasks.inputs import stage_inputs

    dispatches = {d["task_id"]: d for d in service.dispatches()}
    for tid in branch_ids:
        stage_inputs(service.base, dispatches[tid])
        assert (
            Path(dispatches[tid]["workspace"]) / "inputs" / "jwfd_v3.md"
        ).read_bytes() == report_bytes

    # 4. Follow-up barrier: baseline first, then branch 0 finishes while branch 1 is still running
    codex = FakeBotCodex(service.base)
    monkeypatch.setattr(followup, "_runtime_service", lambda: codex)
    monkeypatch.setattr(followup, "_WAKE_COOLDOWN_SECONDS", 0.0)

    class Cfg:
        model = None
        provider = None

    monkeypatch.setattr("jw.config.get_effective_config", lambda: Cfg())
    asyncio.run(followup.deliver_pending_wake())  # baseline

    # Worker progress + completion on branch 0 ONLY -> held by barrier!
    d0 = dispatches[branch_ids[0]]
    service.dispatch_update(d0["id"], "running", run_id="r0")
    service.mutate(
        branch_ids[0],
        "complete",
        {"conclusion": "年份留一折 pAUC10 提升 +0.008"},
        _key(),
        context={
            "dispatch_id": d0["id"],
            "workspace": d0["workspace"],
            "thread_id": d0["thread_id"],
            "runtime": "codex",
        },
    )
    asyncio.run(followup.deliver_pending_wake())
    assert codex.turns == []  # Suppressed until branch 1 settles!

    # Direct user comment on STILL-RUNNING branch 1 MUST NOT be suppressed!
    comment_res = service.mutate(
        branch_ids[1], "comments", {"body": "请优先检查 2024 年低误报切片"}, _key()
    )
    comment_id = comment_res["comment"]["id"]
    asyncio.run(followup.deliver_pending_wake())
    assert len(codex.turns) == 1
    assert "commented" in codex.turns[0]["text"]
    assert comment_id in codex.turns[0]["text"]

    # Now branch 1 fails (settled!) -> emits ONE unified swarm_settled wake!
    d1 = dispatches[branch_ids[1]]
    service.dispatch_update(
        d1["id"],
        "failed",
        error={"code": "turn_failed", "message": "GPU OOM"},
    )
    asyncio.run(followup.deliver_pending_wake())
    assert len(codex.turns) == 2
    wake_msg = codex.turns[1]["text"]
    assert wake_msg.startswith(WAKE_MARKER)
    wake_payload = json.loads(wake_msg.split("\n", 1)[1])
    assert wake_payload["kind"] == "swarm_settled"
    assert wake_payload["parent_task_id"] == parent_task["id"]
    assert wake_payload["parent_task_code"] == parent_task["code"]
    assert "task_code" in wake_payload["instruction"]
    assert "SWARM-数字" in wake_payload["instruction"]
    assert {b["task_id"]: b["task_code"] for b in wake_payload["branches"]} == {
        b["task_id"]: b["task_code"] for b in launched["branches"]
    }
    assert wake_payload["progress"]["all_settled"] is True
    assert wake_payload["progress"]["done"] == 1
    assert wake_payload["progress"]["failed"] == 1

    # The worker submitted its task before the runtime finished the turn.
    # Its trailing state update must not produce another individual report.
    service.dispatch_update(d0["id"], "finished", run_id="r0")
    asyncio.run(followup.deliver_pending_wake())
    assert len(codex.turns) == 2

    # 4.5 Barrier settlement transitions Parent Task to in_review!
    assert service.get(parent_task["id"])["task"]["status"] == "in_review"

    # 5. Synthesize unified report via wake turn -> delivers report onto Parent Task and marks done!
    wake_ctx = bot_service.wake_context_for_turn(service, bot_id, "turn-2")
    assert wake_ctx is not None
    assert wake_ctx["swarm_id"] == s_res["id"]

    synth_out = bot_swarm.synthesize_swarm(
        service,
        {
            "swarm_id": s_res["id"],
            "mutation_id": _key(),
            "summary": "两路并行实验中年份留一 OOF 正向，Top-Push 支路 OOM 失败未完成。",
            "recommended_branch": "loyo_oof_folds",
            "comparison_table": [
                {
                    "branch_key": "loyo_oof_folds",
                    "outcome": "positive",
                    "key_metrics": "pAUC10 0.5107",
                    "vs_baseline": "+0.0080",
                    "statistical_note": "待补 CI",
                    "verdict": "建议保留复核",
                },
                {
                    "branch_key": "top_push_paired",
                    "outcome": "failed",
                    "key_metrics": "N/A",
                    "vs_baseline": "N/A",
                    "statistical_note": "GPU OOM 中断",
                    "verdict": "未完成，不宣称负结果",
                },
            ],
            "negative_results": ["top_push_paired 因 GPU OOM 未产出指标"],
            "limitations": ["仅 2 路并行，2024–2025 已多次观察"],
            "next_steps": ["降低 batch size 重跑 top_push_paired"],
        },
        actor=actor,
        wake=wake_ctx,
    )
    synth = synth_out["swarm"]
    completed_parent = synth_out["parent_task"]
    assert synth["status"] == "completed"
    assert synth["synthesis"]["recommended_branch"] == "loyo_oof_folds"
    assert synth["synthesis"]["report_path"] == "deliverables/swarm_swarm_1_report.md"
    assert completed_parent["status"] == "done"
    assert len(completed_parent["result"]["artifacts"]) == 1
    report_artifact = completed_parent["result"]["artifacts"][0]

    # 6. HTTP API reflects overview + swarm detail + native /api/tasks enrichment + report download
    dispatcher = Dispatcher(service)

    async def get_disp():
        return dispatcher

    monkeypatch.setattr(tasks_api, "get_dispatcher", get_disp)
    monkeypatch.setattr(bot_api, "codex_runtime_service", lambda: codex)
    http = TestClient(Starlette(routes=[*bot_api.BOT_ROUTES, *tasks_api.TASK_ROUTES]))

    overview = http.get("/api/bot/overview").json()
    assert len(overview["swarms"]) == 1
    assert overview["swarms"][0]["status"] == "completed"
    assert overview["swarms"][0]["recommended_branch"] == "loyo_oof_folds"
    assert overview["swarms"][0]["parent_task_id"] == parent_task["id"]
    assert overview["swarms"][0]["parent_task_code"] == parent_task["code"]
    # Parent Task deliverable appears in official bot deliverables!
    assert any(d["task_id"] == parent_task["id"] for d in overview["deliverables"])

    listed = http.get("/api/bot/swarms").json()
    assert listed["total"] == 1

    detail = http.get(f"/api/bot/swarms/{s_res['id']}").json()["swarm"]
    assert detail["synthesis"]["recommended_branch"] == "loyo_oof_folds"
    assert len(detail["deferred_ideas"]) == 1

    # Native /api/tasks/{id} returns full enriched swarm metadata for Parent and Child!
    parent_api = http.get(f"/api/tasks/{parent_task['id']}").json()["task"]
    assert parent_api["swarm"]["role"] == "parent"
    assert len(parent_api["swarm"]["branches"]) == 2
    assert len(parent_api["swarm"]["papers"]) == 3
    assert parent_api["swarm"]["synthesis"]["recommended_branch"] == "loyo_oof_folds"

    child_api = http.get(f"/api/tasks/{branch_ids[0]}").json()["task"]
    assert child_api["parent_task_id"] == parent_task["id"]
    assert child_api["swarm_role"] == "branch"
    assert child_api["branch_key"] == "loyo_oof_folds"
    assert child_api["swarm"]["parent_task_id"] == parent_task["id"]
    assert len(child_api["swarm"]["siblings"]) == 1

    # Download synthesized Markdown report through official Task artifact route!
    dl = http.get(report_artifact["download_path"])
    assert dl.status_code == 200
    report_md = dl.text
    assert "SWARM-1" in report_md
    assert "loyo_oof_folds" in report_md
    assert "GPU OOM" in report_md
    assert "原始 FITS 双阈值高动态范围三通道" in report_md


# ---------------------------------------------------------------------------
# Wake safety, user_override, and MCP bridge contract
# ---------------------------------------------------------------------------


def test_wake_blocks_new_swarm_actions_and_enforces_user_override(service, kb_store):
    bot_id = bot_thread_id(service.base)
    fake_wake = {"batch": "x:1", "task_id": "x", "cursor_to": 1}

    for op in ("swarm_survey", "swarm_propose", "swarm_launch"):
        res = bot_tools.run_bot_tool(
            op,
            {"goal": "x", "swarm_id": _key(), "mutation_id": _key()},
            thread_id=bot_id,
            base=service.base,
            wake=fake_wake,
        )
        assert res["error"]["code"] == "user_confirmation_required"

    # Notification mode allows read + synthesize, blocks survey/propose/launch/cancel.
    notif_scope = {"mode": "notification", "thread_id": bot_id, "research": False}
    for allowed in ("jw_bot_swarms", "jw_bot_swarm_status", "jw_bot_swarm_synthesize"):
        assert not research_control.tool_denial(notif_scope, service.base, allowed)
    for blocked in (
        "jw_bot_swarm_survey",
        "jw_bot_swarm_propose",
        "jw_bot_swarm_launch",
        "jw_bot_swarm_cancel",
        "jw_bot_lit_search",
    ):
        assert research_control.tool_denial(notif_scope, service.base, blocked)

    # Wake causality: user editing a branch after wake cursor blocks synthesize.
    actor = bot_actor(service.base)
    s = bot_swarm.survey_swarm(
        service,
        {"goal": "solar flare 测试因果保护", "allow_network": False},
        actor=actor,
        store_factory=lambda: kb_store,
    )["swarm"]
    bot_swarm.propose_swarm(
        service,
        {"swarm_id": s["id"], "proposals": _sample_proposals(["R1", "R2", "R3"])},
        actor=actor,
    )
    launched = bot_swarm.launch_swarm(
        service,
        {"swarm_id": s["id"], "mutation_id": _key()},
        actor=actor,
    )
    for b in launched["branches"]:
        t = service.get(b["task_id"])["task"]
        service.mutate(
            b["task_id"],
            "complete",
            {"expected_revision": t["revision"], "conclusion": "done"},
            _key(),
            actor=actor,
        )
    cursor_before = bot_service.max_activity_rowid(service)
    # User adds a comment AFTER the wake cursor.
    service.mutate(
        launched["branches"][0]["task_id"],
        "comments",
        {"body": "等一下我改了需求"},
        _key(),
    )
    with pytest.raises(TaskError) as exc_info:
        bot_swarm.synthesize_swarm(
            service,
            {"swarm_id": s["id"], "mutation_id": _key(), "summary": "试图覆盖"},
            actor=actor,
            wake={
                "batch": f"swarm:{s['id']}:{cursor_before}",
                "task_id": f"swarm:{s['id']}",
                "cursor_to": cursor_before,
            },
        )
    assert exc_info.value.code == "user_override"


async def test_swarm_mcp_tools_exposed_and_bound_to_bot(service, monkeypatch):
    from mcp.shared.memory import create_connected_server_and_client_session

    from jw.codex_runtime import mcp_bridge
    from jw.codex_runtime.service import CodexRuntimeService

    tools = await mcp_bridge.mcp.list_tools()
    names = {tool.name for tool in tools}
    expected = {
        "jw_bot_lit_search",
        "jw_bot_swarms",
        "jw_bot_swarm_status",
        "jw_bot_swarm_survey",
        "jw_bot_swarm_propose",
        "jw_bot_swarm_launch",
        "jw_bot_swarm_synthesize",
        "jw_bot_swarm_cancel",
    }
    assert expected <= names
    for tool in tools:
        if tool.name.startswith("jw_bot_"):
            assert "ctx" not in tool.inputSchema["properties"]

    state_dir = Path(service.base) / "runtime"
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(state_dir))
    runtime = CodexRuntimeService(state_dir=state_dir)
    bot_id = bot_thread_id(service.base)
    other_id = str(uuid.uuid4())
    runtime._threads[bot_id] = {"codexThreadId": "native-bot"}
    runtime._threads[other_id] = {"codexThreadId": "native-other"}
    runtime._save_state()
    monkeypatch.setattr("jw.codex_runtime.mcp_bridge.WORKSPACE_ROOT", str(service.base))

    async with create_connected_server_and_client_session(mcp_bridge.mcp) as client:
        denied = await client.call_tool(
            "jw_bot_swarms", {}, meta={"threadId": "native-other"}
        )
        assert (
            json.loads(denied.content[0].text)["error"]["code"] == "workspace_mismatch"
        )

        allowed = await client.call_tool(
            "jw_bot_swarms", {}, meta={"threadId": "native-bot"}
        )
        payload = json.loads(allowed.content[0].text)
        assert payload["total"] == 0


def test_bind_existing_task_and_bidirectional_lifecycle_sync(service, kb_store):
    actor = bot_actor(service.base)
    # 1. Bind an existing open Task as parent_task_id
    existing = service.create(
        {
            "title": "Improve solar flare low-FPR ranking",
            "description": "Use only JW-FD.",
        },
        _key(),
    )["task"]
    assert existing["status"] == "todo"

    survey_out = bot_swarm.survey_swarm(
        service,
        {"parent_task_id": existing["id"], "allow_network": False},
        actor=actor,
        store_factory=lambda: kb_store,
    )
    swarm = survey_out["swarm"]
    parent = survey_out["parent_task"]
    assert parent["id"] == existing["id"]
    assert parent["status"] == "in_progress"
    assert parent["swarm_role"] == "parent"
    assert parent["swarm_id"] == swarm["id"]
    assert "Improve solar flare low-FPR ranking" in swarm["goal"]

    bot_swarm.propose_swarm(
        service,
        {"swarm_id": swarm["id"], "proposals": _sample_proposals(["R1", "R2", "R3"])},
        actor=actor,
    )
    launched = bot_swarm.launch_swarm(
        service,
        {"swarm_id": swarm["id"], "mutation_id": _key()},
        actor=actor,
    )
    child0_id, child1_id = [b["task_id"] for b in launched["branches"]]

    # Cannot launch a swarm from a child branch task!
    with pytest.raises(TaskError, match="子分支任务"):
        bot_swarm.survey_swarm(
            service,
            {"parent_task_id": child0_id, "allow_network": False},
            actor=actor,
            store_factory=lambda: kb_store,
        )

    # Complete child0, leave child1 open
    c0 = service.get(child0_id)["task"]
    service.mutate(
        child0_id,
        "complete",
        {"expected_revision": c0["revision"], "conclusion": "child0 done"},
        _key(),
    )

    # 2. Canceling Parent Task cascades to Swarm + open child1, preserves done child0!
    p_fresh = service.get(parent["id"])["task"]
    service.mutate(
        parent["id"],
        "cancel",
        {"expected_revision": p_fresh["revision"], "reason": "研究优先级调整"},
        _key(),
    )
    assert bot_swarm.swarm_status(service, swarm["id"])["swarm"]["status"] == "canceled"
    assert service.get(child0_id)["task"]["status"] == "done"
    assert service.get(child1_id)["task"]["status"] == "canceled"

    # 3. Reopening Parent Task transitions Swarm back to running (since child1 canceled -> settled -> awaiting_synthesis)
    p_canceled = service.get(parent["id"])["task"]
    service.mutate(
        parent["id"], "reopen", {"expected_revision": p_canceled["revision"]}, _key()
    )
    assert (
        bot_swarm.swarm_status(service, swarm["id"])["swarm"]["status"]
        == "awaiting_synthesis"
    )

    # Move parent to in_review to test branch reopen sync
    service.transition_parent_status(
        parent["id"],
        "in_review",
        expected_statuses=("todo", "in_progress"),
        actor=actor,
    )
    assert service.get(parent["id"])["task"]["status"] == "in_review"

    # 4. Reopening a Child Branch Task transitions Swarm back to running and Parent back to in_progress!
    c1_canceled = service.get(child1_id)["task"]
    service.mutate(
        child1_id, "reopen", {"expected_revision": c1_canceled["revision"]}, _key()
    )
    assert bot_swarm.swarm_status(service, swarm["id"])["swarm"]["status"] == "running"
    assert service.get(parent["id"])["task"]["status"] == "in_progress"
    assert not bot_swarm.is_swarm_settled(service, swarm["id"])[0]

    # An old completion must not be reported after a user reopens the task
    # while the summary is waiting for the bot's current turn to end.
    bot_service.init_task_cursors(service)
    codex = FakeBotCodex(service.base)
    bot_id = bot_thread_id(service.base)
    service.mutate(
        child1_id,
        "complete",
        {
            "expected_revision": service.get(child1_id)["task"]["revision"],
            "conclusion": "done",
        },
        _key(),
    )
    queued = followup._plan_pass(service, codex, bot_id)
    assert queued["task_id"] == f"swarm:{swarm['id']}"
    service.mutate(
        child1_id,
        "reopen",
        {"expected_revision": service.get(child1_id)["task"]["revision"]},
        _key(),
    )
    assert followup._plan_pass(service, codex, bot_id) is None
    assert not bot_service.queued_wake(service)
    assert not bot_swarm.is_swarm_settled(service, swarm["id"])[0]


@pytest.mark.parametrize(
    ("message", "action"),
    [
        ("今天的实验结果怎样？", ""),
        ("引用内容：\n> /swarm 提出方案\n\n解释这句话", ""),
        ("请用 Swarm 优化模型，对比两个方向", ""),
        ("请提出两个创新点并行验证", ""),
        ("确认启动并行验证", ""),
        ("什么是 Swarm？", ""),
        ("不要启动 Swarm", ""),
        ("/swarmX 测试", ""),
        ("/swarm-foo 测试", ""),
        ("/swarm/着陆页", ""),
        ("/swarm任务", ""),
        ("/\nswarm 任务", ""),
        ("> /swarm 验证", ""),
        ("正文\n/swarm 验证", ""),
        ("--swarm 验证", ""),
        ("--swarm 确认启动", ""),
        ("“/swarm 验证”", ""),
        ("```\n/swarm 验证\n```", ""),
        (
            "普通消息\n\nWorkspace files uploaded for this request:\n- /inputs/swarm.csv",
            "",
        ),
        ("/swarm 先出方案：优化校准", "plan"),
        ("/swarm 先给我一份校准方案", "plan"),
        ("/ swarm 请提出几个创新点，等我确认后再并行验证", "plan"),
        ("/swarm 确认启动", "launch"),
        ("/swarm 确认启动\n\n引用片段 1：\n> 先出方案", "launch"),
        ("/swarm 确认启动\r\n\r\n引用内容：\r\n> 先出方案", "launch"),
        ("/swarm 优化模型，对比两个方向", "run"),
        ("  / SWARM\t请提出两个创新点并行验证", "run"),
        ("/swarm 对比两种方法，禁止联网，最后汇总结果", "run"),
        ("/swarm 取消刚才的并行实验", "cancel"),
        ("/swarm 汇总 SWARM-1", "synthesize"),
        ("/swarm 进度", "status"),
    ],
)
def test_research_swarm_opt_in(message, action):
    from jw.bot.research import command_action, swarm_command

    task = swarm_command(message)
    assert (command_action(task) if task else "") == action


@pytest.mark.parametrize(
    "suffix",
    [
        "",
        "\n\n引用内容：\n> /swarm 任务",
        "\n\n请根据以下图片批注（图 1）修改图像：\n文本",
        "\n\n文件引用（test.txt）\n\n原文\n> 任务",
        "\n\nWorkspace files uploaded for this request:\n- /inputs/swarm.txt",
    ],
)
@pytest.mark.parametrize("prefix", ["/ swarm ", "/swarm "])
def test_empty_command(suffix, prefix):
    from jw.bot.research import swarm_command

    with pytest.raises(ValueError, match="填写研究任务"):
        swarm_command(prefix + suffix)


def test_swarm_followup_without_launch_authority():
    from jw.bot.research import allowed, swarm_followup

    assert swarm_followup("取消刚才的并行实验", "") == "cancel"
    assert swarm_followup("请汇总 SWARM-1", "") == "synthesize"
    assert swarm_followup("看一下进度", "run") == "status"
    assert not allowed({"mode": "execute", "swarm_action": "run"}, "swarm_launch")


@pytest.mark.parametrize(
    ("review_first", "bot"),
    [(False, False), (True, False), (False, True), (True, True)],
)
async def test_research_swarm_from_chat_to_report(
    service, monkeypatch, review_first, bot
):
    import httpx
    from mcp.shared.memory import create_connected_server_and_client_session
    from types import SimpleNamespace

    from jw.codex_runtime import hook, isolated, mcp_bridge
    from jw.codex_runtime.service import CodexRuntimeService
    from jw.http_api import codex_api
    from jw.tasks.inputs import UPLOAD_HEADER
    from jw.workspaces import read_binding

    base = service.base
    state_dir = base / "runtime"
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(state_dir))
    runtime = CodexRuntimeService(state_dir=state_dir)
    dispatcher = Dispatcher(service)
    cfg = SimpleNamespace(model=None, provider=None, reasoning_effort="high")
    monkeypatch.setattr("jw.config.get_effective_config", lambda: cfg)
    monkeypatch.setattr(codex_api, "get_effective_config", lambda: cfg)
    monkeypatch.setattr(codex_api, "codex_runtime_service", lambda: runtime)
    monkeypatch.setattr(bot_api, "codex_runtime_service", lambda: runtime)
    monkeypatch.setattr(
        "jw.codex_runtime.service.codex_runtime_service", lambda: runtime
    )
    monkeypatch.setattr(
        "jw.codex_runtime.service.ensure_workspace_git", lambda *_: None
    )
    monkeypatch.setattr(hook, "_memory_context", lambda *_: "")
    monkeypatch.setattr(hook, "_wiki_context", lambda *_: "")
    monkeypatch.setattr(bot_swarm, "_default_store_factory", lambda: None)
    owner, other, outside = _key(), _key(), _key()
    for thread in (owner, other, outside):
        ensure_thread_workspace(
            thread,
            base,
            project_id="beta" if thread == outside else "alpha",
            shared=True,
        )
    workspace = Path(read_binding(owner, base).workspace)
    assert workspace == Path(read_binding(other, base).workspace)
    assert workspace != Path(read_binding(outside, base).workspace)
    (workspace / "inputs" / "data.csv").write_bytes(b"demo")
    (workspace / "input_manifest.json").write_text(
        json.dumps(
            {
                "inputs": [
                    {
                        "path": "inputs/data.csv",
                        "sha256": hashlib.sha256(b"demo").hexdigest(),
                    }
                ]
            }
        )
    )
    rpc_calls = []

    class FakeClient:
        async def request(self, method, params, timeout=0):
            rpc_calls.append((method, params))
            if method == "turn/start":
                return {"turn": {"id": _key()}}
            assert method in {"thread/start", "thread/resume"}
            if bot:
                assert "jinwu_bot_role" in params["developerInstructions"]
                assert "/swarm 确认启动" in params["developerInstructions"]
                assert "执行中默认静默" in params["developerInstructions"]
            else:
                assert "developerInstructions" not in params
            return {"thread": {"id": _key()}, "modelProvider": "openai"}

    async def client():
        return FakeClient()

    async def get_dispatcher():
        return dispatcher

    async def design(**kwargs):
        assert Path(kwargs["workspace"]) == (base if bot else workspace)
        assert kwargs["tools"] == {}
        assert kwargs["model"] == ("openai", "mock-research")
        payload = json.loads(kwargs["prompt"])
        if "target_proposal" in payload:
            return "检查对照组"
        proposal = _sample_proposals(["R1", "R2"])[
            int(payload["assigned_angle"] == "校准")
        ]
        proposal.update(literature_refs=[], evidence_gap="本地没有文献")
        return json.dumps(proposal)

    monkeypatch.setattr(runtime, "_ensure_client", client)
    monkeypatch.setattr(tasks_api, "get_dispatcher", get_dispatcher)
    monkeypatch.setattr(isolated, "run_isolated", design)
    app = Starlette(
        routes=[*codex_api.CODEX_ROUTES, *tasks_api.TASK_ROUTES, *bot_api.BOT_ROUTES]
    )
    transport = httpx.ASGITransport(app=app)
    async with (
        httpx.AsyncClient(transport=transport, base_url="http://test") as http,
        create_connected_server_and_client_session(mcp_bridge.mcp) as mcp,
    ):

        async def send(thread, text):
            runtime._active_turns.pop(thread, None)
            cwd = str(read_binding(thread, base).workspace)
            response = await http.post(
                "/api/codex/turns",
                json={
                    "threadId": thread,
                    "text": text,
                    "cwd": cwd,
                    "provider": "openai",
                    "model": "mock-research",
                },
            )
            assert response.status_code == 200, response.text
            return hook._handle(
                dict(
                    hook_event_name="UserPromptSubmit",
                    cwd=cwd,
                    session_id=response.json()["codexThreadId"],
                    prompt=text,
                )
            )["hookSpecificOutput"]["additionalContext"]

        async def call(thread, name, **params):
            native = runtime._threads[thread]["codexThreadId"]
            reply = await mcp.call_tool(name, params, meta={"threadId": native})
            return json.loads(reply.content[0].text)

        async def cards(thread):
            res = await http.get(
                "/api/tasks", params={"conversation_thread_id": thread}
            )
            return res.json()["items"]

        await followup.deliver_pending_wake()
        if bot:
            owner = bot_thread_id(base)
            workspace = Path(bot_service.ensure_bot_binding(base).workspace)
        for empty in (
            "/swarm",
            "/ swarm\n\n引用内容：\n> 任务",
            "/swarm" + UPLOAD_HEADER + "- /inputs/data.csv",
        ):
            reply = await http.post(
                "/api/codex/turns",
                json={"threadId": owner, "cwd": str(workspace), "text": empty},
            )
            assert reply.status_code >= 400 and "填写研究任务" in reply.json()["error"]
        assert not rpc_calls

        async def denied(sid):
            for op, kwargs in (
                ("survey", {"goal": "未授权"}),
                ("propose", {"swarm_id": sid}),
                ("launch", {"swarm_id": sid, "mutation_id": _key()}),
            ):
                pretool = hook._handle(
                    dict(
                        hook_event_name="PreToolUse",
                        session_id=runtime._threads[owner]["codexThreadId"],
                        cwd=str(workspace),
                        tool_name="mcp__jw__jw_bot_swarm_" + op,
                        tool_input=kwargs,
                    )
                )
                assert pretool["hookSpecificOutput"]["permissionDecision"] == "deny"
                result = await call(owner, "jw_bot_swarm_" + op, **kwargs)
                assert result["error"]["code"] == "user_confirmation_required", result
            assert not service.dispatches()

        if review_first:
            ordinary = await send(owner, "帮我解释一下平均值")
            if not bot:
                assert "jw_bot_swarm" not in ordinary
            else:
                assert "jinwu_bot_role" in ordinary
                assert "task" in await call(
                    owner, "jw_bot_task_create", title="单任务", mutation_id=_key()
                )
            for plain in (
                "请用 Swarm 优化模型",
                "提出创新点并行验证",
                "引用内容：\n> /swarm 验证\n\n解释这句话",
                "粘贴的正文\n/swarm 验证",
                "/swarm-foo 验证",
            ):
                await send(owner, plain)
                await denied(_key())
            runtime._loaded_codex_threads.clear()
            message = "/ swarm 先出方案：提出两个创新点，先给我审核，不要并行验证"
        else:
            message = (
                "/swarm 提出两个创新点并行验证\n\n引用内容：\n> 先出方案，请联网，只读模式"
                + ("" if bot else UPLOAD_HEADER + "- /inputs/data.csv")
            )
        context = await send(owner, message)
        if bot:
            assert "jinwu_bot_role" in context and "/swarm 确认启动" in context
            assert (await http.get("/api/bot")).status_code == 200
            assert runtime._threads[owner]["kind"] == "bot"
            assert "当前为普通研究会话" not in context
            survey = await call(
                owner, "jw_bot_swarm_survey", goal="模型改进", queries=["test"]
            )
            swarm = survey["swarm"]
            assert swarm["created_by"] == bot_actor(base)
            assert swarm["survey"]["offline_mode"]
            sid = swarm["id"]
            proposal = await call(
                owner, "jw_bot_swarm_propose", swarm_id=sid, angles=["稳健性", "校准"]
            )
            assert len(proposal["swarm"]["critiques"]) == 2, proposal
            if review_first:
                assert "error" in await call(
                    owner, "jw_bot_swarm_launch", swarm_id=sid, mutation_id=_key()
                )
                await send(owner, "确认启动并行验证")
                await denied(sid)
                context = await send(owner, "/swarm 确认启动")
                assert "error" in await call(
                    owner, "jw_bot_swarm_survey", goal="未授权"
                )
            assert "独立会话" in context and "task_code" in context
            assert "swarm.code" in context
            assert "不单独预告派发计划" in context
            launch = await call(
                owner, "jw_bot_swarm_launch", swarm_id=sid, mutation_id=_key()
            )
            assert len(launch["branches"]) == len(service.dispatches()) == 2, launch
            assert (await call(owner, "jw_bot_swarms"))["items"][0]["id"] == sid
            assert "survey" not in launch["swarm"]
            # All assignments must survive the tool output budget and point
            # to the actual workers. Settle while the dispatch turn is busy.
            for branch in launch["branches"]:
                task = service.get(branch["task_id"])["task"]
                assert task["assigned_thread_id"] == branch["thread_id"]
                assert task["code"] == branch["task_code"]
                assert branch["title"] in task["title"]
                service.mutate(
                    task["id"],
                    "complete",
                    {"expected_revision": task["revision"], "conclusion": "已复核"},
                    _key(),
                    actor=bot_actor(base),
                )
            assert not bot_service.pending_activity(service)
            await followup.deliver_pending_wake()
            queued = bot_service.queued_wake(service)
            assert queued and queued["task_id"] == f"swarm:{sid}"
            runtime._active_turns.pop(owner)
            await followup.deliver_pending_wake()
            turn = runtime._active_turns[owner]
            assert runtime._threads[owner]["turnInputs"][turn] == queued["message"]
            assert (
                bot_service.wake_context_for_turn(service, owner, turn)["swarm_id"]
                == sid
            )
            assert not bot_service.queued_wake(service)
            report = await call(
                owner,
                "jw_bot_swarm_synthesize",
                swarm_id=sid,
                mutation_id=_key(),
                summary="两组均已复核",
            )
            assert report["parent_task"]["code"] == launch["swarm"]["parent_task_code"]
            assert report["parent_task"]["status"] == "done"
            await followup.deliver_pending_wake()
            assert not bot_service.queued_wake(service)
            return
        assert "jw_bot_swarm_propose" in context and "jinwu_bot_role" not in context
        assert "error" in await call(owner, "jw_bot_tasks")
        assert "error" in await call(
            owner, "jw_bot_task_create", title="test", mutation_id=_key()
        )
        assert "error" in await call(
            owner, "jw_bot_swarm_survey", goal="test", parent_task_id=_key()
        )
        survey = await call(
            owner,
            "jw_bot_swarm_survey",
            goal="模型改进",
            queries=["test"],
            constraints="仅本项目",
        )
        swarm = survey["swarm"]
        sid = swarm["id"]
        assert swarm["survey"]["offline_mode"]
        assert swarm["created_by"] == {
            "kind": "research",
            "thread_id": owner,
            "project_id": "alpha",
        }
        assert (await cards(owner))[0]["swarm"]["status"] == "surveyed"
        proposal = await call(
            owner, "jw_bot_swarm_propose", swarm_id=sid, angles=["稳健性", "校准"]
        )
        assert len(proposal["swarm"]["critiques"]) == 2, proposal
        assert (await cards(owner))[0]["swarm"]["proposal_count"] == 2
        detail = (await http.get(f"/api/tasks/{swarm['parent_task_id']}")).json()[
            "task"
        ]
        assert (
            detail["swarm"]["proposals"][0]["hypothesis"]
            == proposal["swarm"]["proposals"][0]["hypothesis"]
        )
        if review_first:
            assert "error" in await call(
                owner, "jw_bot_swarm_launch", swarm_id=sid, mutation_id=_key()
            )
            assert not service.dispatches()
            await send(owner, "确认启动并行验证")
            await denied(sid)
            await send(owner, "继续")
            await denied(sid)
            runtime._active_turns.pop(owner)
            await runtime.start_turn(
                owner, "/swarm 确认启动", str(workspace), "mock-research", "openai"
            )
            await denied(sid)
            await send(owner, "/swarm 确认启动")
            assert "error" in await call(owner, "jw_bot_swarm_survey", goal="未授权")
            assert any(method == "thread/resume" for method, _ in rpc_calls)
        for thread in (other, outside):
            await send(thread, "/swarm 探索其他方向")
            assert not await cards(thread)
            assert not (await call(thread, "jw_bot_swarms"))["items"]
            for name, params in [
                ("status", {}),
                ("launch", {"mutation_id": _key()}),
                ("propose", {}),
                ("survey", {"goal": "篡改"}),
            ]:
                assert (
                    await call(thread, "jw_bot_swarm_" + name, swarm_id=sid, **params)
                )["error"]["code"] == "workspace_mismatch"
        assert (await call(owner, "jw_bot_swarms"))["items"][0]["id"] == sid
        original = runtime._threads[owner]["cwd"]
        runtime._threads[owner]["cwd"] = str(read_binding(outside, base).workspace)
        runtime._save_state()
        assert (await call(owner, "jw_bot_swarm_status", swarm_id=sid))["error"][
            "code"
        ] == "workspace_mismatch"
        runtime._threads[owner]["cwd"] = original
        runtime._save_state()
        mutation = _key()
        for _ in range(2):
            launch = await call(
                owner, "jw_bot_swarm_launch", swarm_id=sid, mutation_id=mutation
            )
            assert len(launch["branches"]) == 2, launch
        assert len(service.dispatches()) == 2
        await dispatcher.reconcile()
        assert (await cards(owner))[0]["swarm"]["progress"]["running"] == 2
        for index, dispatch in enumerate(service.dispatches()):
            assert dispatch["state"] == "running", dispatch
            assert runtime._threads[dispatch["thread_id"]]["model"] == "mock-research"
            assert dispatch["project_id"] == "alpha"
            assert dispatch["network"] is False
            assert bool(dispatch.get("uploads")) != review_first
            worker = dispatch["thread_id"]
            assert "error" in await call(worker, "jw_bot_swarm_survey", goal="递归派发")
            assert len(await cards(worker)) == 1
            assert not runtime._threads[worker]["researchScope"].get("swarm_action")
            if index:
                service.dispatch_update(
                    dispatch["id"], "failed", error={"code": "test"}
                )
            else:
                done = await call(
                    worker,
                    "jw_task_complete",
                    task_id=dispatch["task_id"],
                    dispatch_id=dispatch["id"],
                    workspace=dispatch["workspace"],
                    conclusion="无提升",
                    mutation_id=_key(),
                )
                assert done["task"]["status"] == "done", done
            await followup.deliver_pending_wake()
            assert (await cards(owner))[0]["swarm"]["progress"]["settled"] == index + 1
            assert bot_thread_id(base) not in runtime._threads
        assert not bot_service.pending_activity(service)
        assert not bot_service.queued_wake(service)
        assert (await cards(owner))[0]["swarm"]["status"] == "awaiting_synthesis"
        bot_service.write_bot_state(service, paused=1)
        runtime._active_turns.pop(owner)
        await followup.deliver_pending_wake()
        turn = runtime._active_turns[owner]
        wake = runtime._threads[owner]["turnInputs"][turn]
        assert wake.startswith(WAKE_MARKER) and "jw_bot_task_close" not in wake
        assert (
            bot_service.wake_context_for_turn(service, owner, turn)["swarm_id"] == sid
        )
        assert not bot_service.wake_context_for_turn(service, other, turn)
        assert not bot_service.wake_context_for_turn(service, bot_thread_id(base), turn)
        assert not bot_service.read_bot_state(service)["materialized"]
        assert runtime._threads[owner].get("kind", "chat") == "chat"
        assert "error" in await call(owner, "jw_bot_swarm_survey", goal="test")
        assert "error" in await call(
            owner, "jw_bot_swarm_launch", swarm_id=sid, mutation_id=_key()
        )
        view = (await call(owner, "jw_bot_swarm_status", swarm_id=sid))["swarm"]
        assert view["progress"]["failed"] == 1
        assert view["progress"]["done"] == 1
        summary = await call(
            owner,
            "jw_bot_swarm_synthesize",
            swarm_id=sid,
            mutation_id=_key(),
            summary="没有提升，另一分支失败",
        )
        assert summary["swarm"]["status"] == "completed", summary
        parent = (await cards(owner))[0]
        assert parent["result"]["artifacts"][0]["thread_id"] == owner
        assert "没有提升" in (
            workspace / summary["swarm"]["synthesis"]["report_path"]
        ).read_text(encoding="utf-8")
        assert not await cards(other)
        overview = (await http.get("/api/bot/overview")).json()
        assert (
            not overview["tasks"]
            and not overview["deliverables"]
            and not overview["swarms"]
        )
        assert (await http.get(f"/api/bot/swarms/{sid}")).status_code == 404
        assert not read_binding(bot_thread_id(base), base)
        await send(owner, "普通问题")
        assert "error" in await call(
            owner, "jw_bot_swarm_launch", swarm_id=sid, mutation_id=mutation
        )
        await send(owner, "/swarm 研究两个方向，先给我看方案")
        draft = (
            await call(
                owner, "jw_bot_swarm_survey", goal="另一个研究", queries=["test"]
            )
        )["swarm"]
        await send(owner, "取消刚才的并行研究")
        result = await call(
            owner,
            "jw_bot_swarm_cancel",
            swarm_id=draft["id"],
            reason="用户取消",
            mutation_id=_key(),
        )
        assert result["swarm"]["status"] == "canceled"
        assert len(service.dispatches()) == 2
        runtime._active_turns.pop(owner)
        runtime._save_state()
        assert (await call(owner, "jw_bot_swarms"))["error"][
            "code"
        ] == "turn_unavailable"
