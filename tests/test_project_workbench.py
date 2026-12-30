"""Tests for Project Cognitive Workbench: schema, budget, prefix injection, and API."""

from __future__ import annotations

import asyncio
import json
import uuid
from pathlib import Path

import pytest
from starlette.testclient import TestClient

from jw.bot.swarm import launch_swarm, propose_swarm, survey_swarm
from jw.codex_runtime import hook as codex_hook
from jw.http_api.http import app as http_app
from jw.project_workspace import (
    DEFAULT_CONTEXT_BUDGET_TOKENS,
    ProjectWorkspaceError,
    build_project_system_prefix,
    compute_project_context_budget,
    next_anchor_ref_code,
    read_project_metadata,
    split_pinned_instruction_blocks,
    write_project_metadata,
)
from jw.tasks.dispatch import Dispatcher
from jw.tasks.service import TaskService
from jw.workspaces import ensure_thread_workspace


def _uuid() -> str:
    return str(uuid.uuid4())


def _create_legacy_project(base: Path, project_id: str = "flare-lab") -> Path:
    project_root = base / "projects" / project_id
    (project_root / "runs").mkdir(parents=True, exist_ok=True)
    (project_root / "project.json").write_text(
        json.dumps(
            {
                "schema_version": 2,
                "project_id": project_id,
                "display_name": "耀斑预报课题",
                "description": "24h M+ 耀斑预报与物理归因",
                "created_at": "2026-01-15T00:00:00Z",
                "custom_legacy_flag": "keep-intact",
            },
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    return project_root


def test_legacy_project_schema_backward_compatible_and_preserves_fields(tmp_path):
    project_root = _create_legacy_project(tmp_path, "legacy-proj")

    meta = read_project_metadata(tmp_path, "legacy-proj")
    assert meta["display_name"] == "耀斑预报课题"
    assert meta["description"] == "24h M+ 耀斑预报与物理归因"
    assert meta["created_at"] == "2026-01-15T00:00:00Z"
    assert meta["instructions"] == ""
    assert meta["pinned_ground_truth"] == []
    assert meta["context_budget_tokens"] == DEFAULT_CONTEXT_BUDGET_TOKENS

    # Empty project yields empty system prefix (0 overhead)
    prefix = build_project_system_prefix(tmp_path, "legacy-proj")
    assert prefix.text == ""
    assert prefix.raw_tokens == 0
    assert prefix.truncated is False

    # Updating cognitive fields preserves existing display_name, created_at, and custom keys
    updated = write_project_metadata(
        tmp_path,
        "legacy-proj",
        {
            "instructions": "## pinned\n禁止按样本随机切分，必须按 NOAA AR 切分。",
            "context_budget_tokens": 6000,
            "pinned_ground_truth": [
                {
                    "kind": "anchor_paper",
                    "mode": "pinned",
                    "ref_code": "R1",
                    "title": "Bobra & Couvidat (2015)",
                    "summary": "SHARP 25 参数基线 TSS=0.761",
                    "on_demand_meta": {
                        "doi": "10.1088/0004-637X/798/2/135",
                        "year": 2015,
                    },
                },
                {
                    "kind": "anchor_paper",
                    "mode": "on_demand",
                    "ref_code": "R2",
                    "title": "Background Survey (2024)",
                    "summary": "仅按需查阅",
                },
            ],
        },
    )
    assert updated["display_name"] == "耀斑预报课题"
    assert updated["context_budget_tokens"] == 6000
    assert len(updated["pinned_ground_truth"]) == 2
    assert updated["pinned_ground_truth"][0]["mode"] == "pinned"
    assert updated["pinned_ground_truth"][1]["mode"] == "on_demand"

    raw = json.loads((project_root / "project.json").read_text(encoding="utf-8"))
    assert raw["custom_legacy_flag"] == "keep-intact"
    assert raw["created_at"] == "2026-01-15T00:00:00Z"
    assert next_anchor_ref_code(updated["pinned_ground_truth"]) == "R3"


def test_context_budget_waterline_and_deterministic_truncation(tmp_path):
    project_root = _create_legacy_project(tmp_path, "budget-proj")
    shared_data = project_root / "shared" / "data"
    shared_data.mkdir(parents=True, exist_ok=True)
    (shared_data / "dictionary.md").write_text(
        "# 字段字典\n- USFLUX: 总无符号磁通量 (Mx)\n- TOTUSJH: 总无符号电流螺旋度\n",
        encoding="utf-8",
    )

    charter = (
        "## pinned\n"
        "- 防泄漏硬红线：仅在训练集拟合归一化参数。\n"
        "- 统计红线：报告 95% CI。\n\n"
        "## 背景说明\n" + ("背景补充段落用于测试截断优先级。" * 40)
    )
    pinned_block, general_block, has_pinned = split_pinned_instruction_blocks(charter)
    assert has_pinned is True
    assert "防泄漏硬红线" in pinned_block
    assert "背景补充段落" in general_block

    write_project_metadata(
        tmp_path,
        "budget-proj",
        {
            "instructions": charter,
            "context_budget_tokens": 500,
            "pinned_ground_truth": [
                {
                    "id": "p1",
                    "kind": "anchor_paper",
                    "mode": "pinned",
                    "ref_code": "R1",
                    "title": "Primary Anchor Paper",
                    "content": "Core baseline TSS=0.761. " * 40,
                },
                {
                    "id": "p2",
                    "kind": "project_file",
                    "mode": "pinned",
                    "title": "Data Dictionary File",
                    "source_path": "/project/data/dictionary.md",
                },
                {
                    "id": "p3",
                    "kind": "baseline_table",
                    "mode": "pinned",
                    "title": "Tail Baseline Table",
                    "content": "| Model | TSS |\n|---|---|\n" + ("| M | 0.70 |\n" * 60),
                },
                {
                    "id": "od1",
                    "kind": "note",
                    "mode": "on_demand",
                    "title": "Extended Appendix (On Demand)",
                    "content": "Should not count against permanent budget. " * 80,
                },
            ],
        },
    )

    budget = compute_project_context_budget(
        tmp_path, "budget-proj", include_on_demand_pool=True
    )
    assert budget["status"] == "exceeded"
    assert budget["will_truncate"] is True
    assert budget["overflow_tokens"] > 0
    assert budget["pinned_items_count"] == 3
    assert budget["on_demand_items_count"] == 1
    assert budget["on_demand_pool"]["mode"] == "on_demand_retrieval"
    assert budget["on_demand_pool"]["project_files"] == 1
    assert budget["on_demand_pool"]["on_demand_refs"] == 1

    # On-demand item consumes 0 permanent tokens
    od_row = next(r for r in budget["item_breakdown"] if r["id"] == "od1")
    assert od_row["mode"] == "on_demand"
    assert od_row["tokens"] == 0

    # Project file item auto-excerpts shared/data/dictionary.md
    pf_row = next(r for r in budget["item_breakdown"] if r["id"] == "p2")
    assert pf_row["tokens"] > 0

    # Deterministic prefix: ## pinned survives, tail omitted with clear warning, identical across calls
    p1 = build_project_system_prefix(tmp_path, "budget-proj")
    p2 = build_project_system_prefix(tmp_path, "budget-proj")
    assert p1.text == p2.text
    assert p1.digest == p2.digest
    assert p1.truncated is True
    assert "防泄漏硬红线" in p1.text
    assert "上下文预算提醒" in p1.text
    assert "Tail Baseline Table" in p1.omitted_items
    assert "Should not count against permanent budget" not in p1.text


def test_hook_dispatch_and_swarm_prefix_injection(tmp_path):
    _create_legacy_project(tmp_path, "alpha")
    write_project_metadata(
        tmp_path,
        "alpha",
        {
            "instructions": "## pinned\n- 严格按 NOAA AR 编号切分，禁止同活动区跨集泄漏。",
            "pinned_ground_truth": [
                {
                    "id": "r1",
                    "kind": "anchor_paper",
                    "mode": "pinned",
                    "ref_code": "R1",
                    "title": "Bobra & Couvidat (2015)",
                    "summary": "SHARP 25 参数基线 TSS=0.761",
                }
            ],
            "context_budget_tokens": 8000,
        },
    )

    # 1. Hook injection (_build_context)
    binding = ensure_thread_workspace(
        "thread-alpha-1", tmp_path, project_id="alpha", shared=True
    )
    ctx_normal = codex_hook._build_context(
        {"cwd": binding.workspace, "session_id": "sess-1"},
        agent_type="",
        prompt="请分析 SHARP 特征重要性",
    )
    assert ctx_normal.startswith('<project_context project_id="alpha"')
    assert "严格按 NOAA AR 编号切分" in ctx_normal
    assert "[R1] Bobra & Couvidat (2015)" in ctx_normal

    # Stable leading prefix across turns AND frozen across mid-session edits
    ctx_turn2 = codex_hook._build_context(
        {"cwd": binding.workspace, "session_id": "sess-1"},
        agent_type="",
        prompt="请复核消融实验",
    )
    expected_prefix = build_project_system_prefix(tmp_path, "alpha").text
    assert ctx_normal.startswith(expected_prefix)
    assert ctx_turn2.startswith(expected_prefix)

    # Mid-session charter update must NOT mutate the frozen leading prefix (preserves KV cache),
    # and must append an explicit <project_context_delta> at the tail.
    write_project_metadata(
        tmp_path,
        "alpha",
        {
            "instructions": "## pinned\n- 严格按 NOAA AR 编号切分，禁止同活动区跨集泄漏。\n- 新增要求：必须报告 Brier Skill Score。",
        },
    )
    ctx_after_edit = codex_hook._build_context(
        {"cwd": binding.workspace, "session_id": "sess-1"},
        agent_type="",
        prompt="继续评估",
    )
    assert ctx_after_edit.startswith(expected_prefix)
    assert "<project_context_delta" in ctx_after_edit
    assert "Brier Skill Score" in ctx_after_edit
    # Restore original metadata for subsequent dispatch/swarm assertions
    write_project_metadata(
        tmp_path,
        "alpha",
        {
            "instructions": "## pinned\n- 严格按 NOAA AR 编号切分，禁止同活动区跨集泄漏。",
        },
    )

    # 2. Task dispatch provenance (no duplicate full <project_context> in user prompt;
    #    hook.py is the single frozen prefix injector)
    service = TaskService(tmp_path)

    class _FakeAdapter:
        def __init__(self, base: Path):
            self.base = base

        async def prepare(self, target, task):
            tid = _uuid()
            b = ensure_thread_workspace(
                tid,
                self.base,
                project_id=task.get("source_project", "default"),
                first_request=task["title"],
            )
            return {
                "thread_id": tid,
                "runtime": "codex",
                "workspace_path": b.workspace_path,
                "workspace": str(b.workspace),
                "project_id": b.project_id,
                "new_thread": True,
                "title": f"{task['code']} {task['title']}",
            }

    dispatcher = Dispatcher(service, _FakeAdapter(tmp_path))
    research_actor = {
        "kind": "research",
        "project_id": "alpha",
        "thread_id": "thread-alpha-1",
    }
    created = service.create(
        {"title": "基线复现", "description": "复现 SHARP SVM 基线", "priority": "high"},
        _uuid(),
        actor=research_actor,
    )["task"]
    dispatched = asyncio.run(
        dispatcher.dispatch(
            created["id"],
            {"expected_revision": created["revision"], "target": {"kind": "new"}},
            _uuid(),
            actor=research_actor,
        )
    )
    dispatch_row = next(
        d for d in service.dispatches() if d["id"] == dispatched["dispatch"]["id"]
    )
    # Must preserve research_control.py dispatch prompt opening line and carry
    # provenance digest without duplicating the full <project_context> body!
    assert dispatch_row["prompt"].startswith(
        "请处理以下任务，并把进度和最终结果写回任务卡片。"
    )
    expected_digest = build_project_system_prefix(tmp_path, "alpha").digest
    assert dispatch_row["project_context_digest"] == expected_digest
    assert expected_digest in dispatch_row["prompt"]
    assert "<project_context project_id=" not in dispatch_row["prompt"]

    # 3. Swarm branch launch injection (jw/bot/swarm.py)
    def _fake_search(_store, query, **_kw):
        return {
            "results": [
                {
                    "source_id": "s1",
                    "title": "Magnetogram Flare Forecasting 2025",
                    "authors": ["Alice"],
                    "year": 2025,
                    "url": "https://arxiv.org/abs/2501.00001",
                    "abstract": "Sharp features and temporal attention.",
                },
                {
                    "source_id": "s2",
                    "title": "Calibration for Solar Flares 2024",
                    "authors": ["Bob"],
                    "year": 2024,
                    "url": "https://arxiv.org/abs/2401.00002",
                    "abstract": "Ranking loss and Brier score.",
                },
            ]
        }

    surveyed = survey_swarm(
        service,
        {
            "goal": "提升 24h M+ 耀斑预报 TSS",
            "queries": ["solar flare forecasting"],
        },
        actor=research_actor,
        store_factory=lambda: None,
        search_fn=_fake_search,
    )["swarm"]
    assert surveyed["project_id"] == "alpha"

    propose_swarm(
        service,
        {
            "swarm_id": surveyed["id"],
            "proposals": [
                {
                    "branch_key": "temporal_attn",
                    "title": "时序注意力骨干",
                    "angle": "表征与骨干架构改进",
                    "literature_refs": ["R1"],
                    "hypothesis": "时序演化特征能够显著提升 24h M+ 耀斑预报 TSS 指标",
                    "method": "构建轻量时序注意力编码器并融合 24h SHARP 序列特征进行训练",
                    "control": "对比单帧 MLP 基线",
                    "success_criteria": "TSS 提升 >= 0.02 且 Brier 不恶化",
                    "boundary_check": "按 NOAA AR 切分，无跨集泄漏",
                },
                {
                    "branch_key": "rank_calib",
                    "title": "排序与概率校准",
                    "angle": "损失函数、排序与概率校准优化",
                    "literature_refs": ["R2"],
                    "hypothesis": "排序损失与温度缩放可改善稀有 M+ 耀斑排序与概率校准",
                    "method": "使用 Focal + Pairwise ranking loss 并叠加验证集温度缩放校准",
                    "control": "对比标准交叉熵",
                    "success_criteria": "TSS 与 Brier 分数同时改善",
                    "boundary_check": "按 NOAA AR 切分，无跨集泄漏",
                },
            ],
        },
        actor=research_actor,
    )

    launched = launch_swarm(
        service,
        {"swarm_id": surveyed["id"], "mutation_id": _uuid()},
        actor=research_actor,
        dispatcher_factory=lambda svc: Dispatcher(svc, _FakeAdapter(tmp_path)),
    )
    assert launched["swarm"]["project_id"] == "alpha"
    assert (
        launched["swarm"]["project_context_digest"]
        == build_project_system_prefix(tmp_path, "alpha").digest
    )
    assert len(launched["branches"]) == 2
    for br in launched["branches"]:
        branch_task = service.get(br["task_id"])["task"]
        assert branch_task["project_id"] == "alpha"
        assert "<project_context project_id=" not in branch_task["description"]
        assert (
            launched["swarm"]["project_context_digest"][:12]
            in branch_task["description"]
        )
        assert (
            br["project_context_digest"] == launched["swarm"]["project_context_digest"]
        )


def test_projects_http_api_home_crud_and_file_preview(tmp_path, monkeypatch):
    monkeypatch.setenv("JW_WORKSPACE_DIR", str(tmp_path))
    project_root = _create_legacy_project(tmp_path, "flare-lab")
    shared_dir = project_root / "shared" / "data"
    shared_dir.mkdir(parents=True, exist_ok=True)
    (shared_dir / "metrics_baseline.csv").write_text(
        "model,tss,hss\nsvm,0.761,0.517\n", encoding="utf-8"
    )

    # Create a run with a deliverable
    binding = ensure_thread_workspace(
        "thread-flare-1", tmp_path, project_id="flare-lab", shared=True
    )
    deliv_path = Path(binding.workspace) / "deliverables" / "flare_report.md"
    deliv_path.write_text("# Flare Report\nTSS = 0.782\n", encoding="utf-8")

    # Mock Codex runtime threads for this project
    class _FakeCodex:
        def list_threads(self, limit=100):
            return [
                {
                    "id": "thread-flare-1",
                    "title": "SHARP 特征分析",
                    "status": "idle",
                    "pinned": True,
                    "updatedAt": 1_767_206_400,
                    "cwd": binding.workspace,
                },
                {
                    "id": "thread-other-1",
                    "title": "其他课题",
                    "status": "idle",
                    "pinned": False,
                    "updatedAt": 1_767_206_300,
                    "cwd": str(
                        tmp_path / "projects" / "other" / "runs" / "run_other_1"
                    ),
                },
            ]

    monkeypatch.setattr(
        "jw.codex_runtime.service.codex_runtime_service", lambda: _FakeCodex()
    )

    # Seed a project task
    service = TaskService(tmp_path)
    service.create(
        {"title": "评估 AR13842 盲测", "description": "盲测验证", "priority": "high"},
        _uuid(),
        actor={
            "kind": "research",
            "project_id": "flare-lab",
            "thread_id": "thread-flare-1",
        },
    )

    client = TestClient(http_app)

    # 1. List projects
    res_list = client.get("/api/projects")
    assert res_list.status_code == 200
    assert any(p["id"] == "flare-lab" for p in res_list.json()["projects"])

    # 2. Update charter & budget via PUT /api/projects/{id}/context
    res_put = client.put(
        "/api/projects/flare-lab/context",
        json={
            "instructions": "## pinned\n必须使用时间切分评估。",
            "context_budget_tokens": 4000,
        },
    )
    assert res_put.status_code == 200
    put_body = res_put.json()
    assert put_body["project"]["context_budget_tokens"] == 4000
    assert put_body["context_budget"]["has_pinned_heading"] is True
    assert "必须使用时间切分评估" in put_body["prefix_preview"]["text"]

    # 3. Add pinned anchor paper (auto R1) and remove test
    res_pin = client.post(
        "/api/projects/flare-lab/pinned",
        json={
            "kind": "anchor_paper",
            "mode": "pinned",
            "title": "Bobra & Couvidat (2015)",
            "summary": "SHARP 25 parameters",
        },
    )
    assert res_pin.status_code == 201
    added = res_pin.json()["item"]
    assert added["ref_code"] == "R1"
    assert res_pin.json()["next_ref_code"] == "R2"

    # 4. Get Project Home aggregated view
    res_home = client.get("/api/projects/flare-lab/home")
    assert res_home.status_code == 200
    home = res_home.json()
    assert home["project"]["id"] == "flare-lab"
    assert home["project"]["name"] == "耀斑预报课题"
    assert home["context_budget"]["budget_tokens"] == 4000
    assert home["context_budget"]["pinned_items_count"] == 1
    assert home["context_budget"]["on_demand_pool"]["project_files"] == 1
    assert len(home["threads"]) == 1
    assert home["threads"][0]["id"] == "thread-flare-1"
    assert home["tasks"]["counts"]["total"] == 1
    assert len(home["deliverables"]) == 1
    assert home["deliverables"][0]["name"] == "flare_report.md"
    assert len(home["project_files"]) == 1

    # 5. Preview deliverable content & reject path traversal
    run_id = home["deliverables"][0]["run_id"]
    res_file = client.get(
        "/api/projects/flare-lab/files/content",
        params={"path": "deliverables/flare_report.md", "run_id": run_id},
    )
    assert res_file.status_code == 200
    assert "TSS = 0.782" in res_file.text

    res_escape = client.get(
        "/api/projects/flare-lab/files/content",
        params={"path": "deliverables/../../project.json", "run_id": run_id},
    )
    assert res_escape.status_code in (400, 403)

    # 5b. Reject symlinks BEFORE .resolve() even when target lies inside shared/
    internal_link = shared_dir / "alias_baseline.csv"
    internal_link.symlink_to(shared_dir / "metrics_baseline.csv")
    res_symlink = client.get(
        "/api/projects/flare-lab/files/content",
        params={"path": "/project/data/alias_baseline.csv"},
    )
    assert res_symlink.status_code == 403
    from jw.project_workspace import _read_safe_project_file_excerpt

    assert _read_safe_project_file_excerpt(
        project_root, "/project/data/alias_baseline.csv"
    ) == ("", 0)
    internal_link.unlink()

    # 6. Delete pinned item
    res_del = client.delete(f"/api/projects/flare-lab/pinned/{added['id']}")
    assert res_del.status_code == 200
    assert res_del.json()["context_budget"]["pinned_items_count"] == 0

    # 7. Validation error on bad budget
    res_bad = client.put(
        "/api/projects/flare-lab/context",
        json={"context_budget_tokens": 50},
    )
    assert res_bad.status_code == 400

    with pytest.raises(ProjectWorkspaceError):
        read_project_metadata(tmp_path, "../escape")
