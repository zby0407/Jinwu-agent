import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from jw.codex_runtime import hook, mcp_bridge as bridge
from jw.codex_runtime.network import public_searches
from jw.codex_runtime.research_control import save_scope, session_state, turn_scope
from jw.codex_runtime.service import CodexRuntimeService, _user_requested_network_access
from jw.tasks.inputs import UPLOAD_HEADER
from knowledge_base import literature


@pytest.mark.parametrize(
    "request_text",
    [
        "只看本地的 nonlinear coronal loop damping 数据，概括差异。",
        "研究 nonlinear damping, online learning 和互联网数据集。",
        "解释公开来源与公开数据，例子 https://example.org/online",
        "研究 @download.csv 和 online.csv",
        "研究日冕环。\n\n引用内容：\n> 请联网检索",
        "说明“请联网查资料”是什么意思",
        "仅用本地资料，请联网检索日冕环",
        "请联网查日冕环，但不要使用任何外部网络",
        "Research coronal loops, don't search online.",
        "Use local files only, please search the web.",
        "Search online for nonlinear damping, no internet access.",
        "Explain the phrase `download https://example.org`.",
    ],
)
def test_no_implicit_consent(request_text):
    assert not _user_requested_network_access(
        request_text + UPLOAD_HEADER + "- /inputs/online.csv\n- /inputs/联网查询.txt"
    )


@pytest.mark.parametrize(
    "text",
    [
        "请联网检索日冕环。",
        "请在线搜索太阳活动周的公开文献",
        "Research nonlinear damping, please search the web.",
        "Please search online for solar flares",
        "Please download https://example.org/data",
    ],
)
def test_explicit_network_instruction(text):
    assert _user_requested_network_access(text)


def test_dispatch_needs_bound_consent_and_respects_local_only():
    prefix = "请处理以下任务，并把进度和最终结果写回任务卡片。\n\n任务上下文 JSON\n"
    task = {"title": "请联网查日冕环", "inputs": ["/inputs/online.csv"]}
    assert not _user_requested_network_access(prefix + json.dumps(task))
    task["network"] = True
    assert _user_requested_network_access(prefix + json.dumps(task))
    task["instructions"] = "仅分析本地附件"
    assert not _user_requested_network_access(prefix + json.dumps(task))


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("message", "online"),
    [
        ("仅分析附件中的 nonlinear coronal loop damping 样本。", False),
        ("请联网检索太阳风公开文献。", True),
    ],
)
async def test_runtime_binds_sandbox_and_hook_to_same_request(
    tmp_path, monkeypatch, message, online
):
    workspace = tmp_path / "runs" / "main"
    (workspace / "inputs").mkdir(parents=True)
    (workspace / "task.json").write_text(json.dumps({"thread_id": "main"}))
    state_dir = tmp_path / "runtime"
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(state_dir))
    monkeypatch.setenv("JW_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setattr(hook, "_memory_context", lambda *_: "")
    runtime = CodexRuntimeService(state_dir=state_dir)
    client = SimpleNamespace(request=AsyncMock(return_value={"turn": {"id": "turn"}}))
    runtime._threads["main"] = dict(
        codexThreadId="session", cwd=str(workspace), reasoningEffort="high"
    )
    monkeypatch.setattr(runtime, "_ensure_client", AsyncMock(return_value=client))
    monkeypatch.setattr(
        runtime, "ensure_thread", AsyncMock(return_value=runtime._threads["main"])
    )
    text = message + UPLOAD_HEADER + "- /inputs/online.csv"
    await runtime.start_turn("main", text, str(workspace), None, None, user_input=True)
    params = client.request.await_args.args[1]
    assert params["permissions"] == ("jw-online" if online else "jw-local")
    state = session_state(workspace, "session")
    assert state["network"] is online
    assert state["request"] == message
    result = hook._handle(
        dict(
            hook_event_name="UserPromptSubmit",
            cwd=str(workspace),
            session_id="session",
            prompt=text,
        )
    )
    assert (
        "本轮已许可联网" in result["hookSpecificOutput"]["additionalContext"]
    ) is online


def test_bound_turn_blocks_legacy_and_specialist_bypasses(tmp_path, monkeypatch):
    workspace = tmp_path / "run"
    workspace.mkdir()
    (workspace / "task.json").write_text(json.dumps({"thread_id": "main"}))
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(tmp_path))
    monkeypatch.setenv("JW_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("JW_KB_EXPORT_DIR", str(tmp_path / "export"))
    meta = SimpleNamespace(model_dump=lambda: {"threadId": "native"})
    ctx = SimpleNamespace(request_context=SimpleNamespace(meta=meta))
    seen = []

    def search(query, *args, **kwargs):
        seen.append((query, kwargs.get("anonymous")))
        return []

    monkeypatch.setattr(literature, "_search_openalex", search)
    monkeypatch.setattr(
        literature, "_http_get", lambda *a, **kw: pytest.fail("network")
    )

    def bind(text, turn, *, force_network=False):
        text += UPLOAD_HEADER + "- /inputs/online.csv"
        scope = turn_scope(workspace, "main", text, {}, user_input=True)
        save_scope(
            tmp_path,
            workspace,
            scope,
            thread_id="main",
            session_id="native",
            question=text,
            network=force_network or _user_requested_network_access(text),
        )
        runtime = dict(
            threads={"main": {"cwd": str(workspace), "codexThreadId": "native"}},
            active_turns={"main": turn},
        )
        (tmp_path / "runtime-state.json").write_text(json.dumps(runtime))
        return session_state(workspace, "native")

    def inquiry():
        return json.loads(
            asyncio.run(
                bridge.jw_lit_inquire(
                    ctx,
                    question="Does coronal loop damping vary?",
                    prior="Private document /inputs/online.csv",
                    focus="coronal loop damping",
                    public_terms=["coronal", "loop", "damping"],
                )
            )
        )

    def legacy(query):
        return json.loads(bridge.jw_lit_search(query, source="openalex", ctx=ctx))

    def pre(query):
        result = hook._handle(
            dict(
                cwd=str(workspace),
                session_id="native",
                hook_event_name="PreToolUse",
                tool_name="mcp__jw__jw_lit_search",
                tool_input={"query": query},
            )
        )
        return result.get("hookSpecificOutput", {}).get("permissionDecision")

    query = "coronal loop damping"
    assert json.loads(bridge.jw_lit_search(query))["status"] == "blocked"
    assert not bind(
        "请仅使用本地材料研究 nonlinear coronal loop damping 的振幅。", "first"
    )["network"]
    assert pre(query) == "deny"
    assert inquiry()["lookup"] == "offline"
    assert legacy(query)["status"] == "blocked"
    for tool, arguments in [
        ("lit_search", {"query": query}),
        ("research_planner_search_literature", {"query": query}),
        ("solar_research_evidence", {"queries": [query]}),
        ("sci_data_discover", {"queries": [query], "allow_network": True}),
        ("infl_snapshot_search", {"query": query, "allow_network": True}),
        ("lit_fetch_full_text", {"source_id": "openalex:W123"}),
        ("scientific_hypothesis_build_novelty_bundle", {"query_axes": [query]}),
    ]:
        result = asyncio.run(
            bridge.jw_specialist_tool_call("solar-data", tool, arguments, ctx=ctx)
        )
        assert json.loads(result)["status"] == "blocked"
    assert not bind("研究日冕环。请不要联网。", "veto", force_network=True)["network"]
    assert inquiry()["lookup"] == "offline"
    state = bind("请联网检索日冕环。", "online")
    assert state["network"]
    assert public_searches(state, [query])
    for unsafe in (
        "solar loop notebook.pdf",
        "solar /inputs/online.csv",
        "coronal PrivateLab",
        "radio burst",
    ):
        assert not public_searches(state, [query, unsafe])
        assert pre(unsafe) == "deny"
        assert legacy(unsafe)["status"] == "blocked"
    assert not seen
    assert pre(query) != "deny"
    assert inquiry()["lookup"] == "no_hits"
    assert seen == [("coronal damping loop", True)]
    legacy(query)
    assert [q for q, _ in seen] == ["coronal damping loop", query]
    bind("请联网检索日冕环。", None)
    assert legacy(query)["status"] == "blocked"
    assert len(seen) == 2
    bind("请联网查找太阳风相关论文。", "broad")
    packet = json.loads(
        asyncio.run(
            bridge.jw_lit_inquire(
                ctx,
                question="Does solar wind change?",
                prior="Unknown variability",
                focus="solar wind",
                public_terms=["solar", "wind"],
            )
        )
    )
    assert packet["lookup"] == "no_hits"
    assert seen[-1] == ("solar wind", True)
