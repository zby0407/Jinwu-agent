import json

import pytest

from jw.bot.service import bot_thread_id
from jw.codex_runtime import hook, project_experts as experts
from jw.codex_runtime.network import requested_network
from jw.codex_runtime.research_control import save_scope, session_state
from jw.codex_runtime.service import CodexRuntimeService


def test_only_explicit_experts_in_the_question_are_routed():
    assert experts.mentioned_experts("请@文献、＠数据，@文献 再@独审请核对。") == [
        "文献",
        "数据",
        "独审",
    ]
    assert experts.mentioned_experts(" @实验 @规划 @假设 @实验") == [
        "实验",
        "规划",
        "假设",
    ]
    for sample in (
        'a@数据.com @数据.csv @数据/file @数据库 @"实验" @file.csv @unknown',
        '“@文献 帮忙” 「@数据」 "@独审" `@规划`',
        "> @实验 不是指令\n~~~\n@数据\n~~~",
        "普通提问\n\n引用内容：\n> @文献\n\n@实验",
        "普通提问\n\nWorkspace files uploaded for this request:\n- /inputs/@数据",
        "/swarm @数据 测试",
        "[金乌任务动态] @实验",
    ):
        assert experts.mentioned_experts(sample) == []


def test_experts_available_with_or_without_a_project_and_respect_network_consent(
    tmp_path,
):
    cwd = tmp_path / "projects/demo/runs/lab"
    assert experts.project_mentions(cwd, "user", "@数据 查缺失", {}) == ["数据"]
    assert experts.project_mentions(tmp_path, "user", "@数据", {}) == ["数据"]
    assert not experts.project_mentions(tmp_path, bot_thread_id(tmp_path), "@数据", {})
    assert not experts.project_mentions(cwd, bot_thread_id(tmp_path), "@数据", {})
    assert not experts.project_mentions(cwd, "cronjob-1", "@数据", {})
    for scope in (
        {"mode": "review"},
        {"mode": "followup"},
        {"retired": True},
        {"swarm_action": "start"},
    ):
        assert not experts.project_mentions(cwd, "user", "@数据", scope)
    assert requested_network(experts.network_request("@文献 @数据 请联网检索"))
    assert not requested_network(
        experts.network_request("@文献 只用本地文件，不要联网")
    )
    assert not requested_network(
        experts.network_request("@数据\n\n引用内容：\n> 请联网检索")
    )


@pytest.fixture
def project(tmp_path, monkeypatch):
    root = tmp_path / "state"
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(root))
    work = tmp_path / "projects/demo/runs/lab"
    work.mkdir(parents=True)
    monkeypatch.setattr(hook, "_memory_context", lambda *a, **k: "")
    monkeypatch.setattr(hook, "_wiki_context", lambda *a, **k: "")
    monkeypatch.setattr(hook, "_pending_wiki_checks", lambda *a, **k: "")
    monkeypatch.setattr(hook, "_launch_memory_worker", lambda *a, **k: None)
    monkeypatch.setattr(hook, "_launch_knowledge_growth", lambda: None)
    return work, root, {"cwd": str(work), "session_id": "native", "turn_id": "turn-1"}


@pytest.mark.parametrize("bound", [True, False], ids=["project", "standalone"])
@pytest.mark.asyncio
async def test_every_chat_supports_experts_without_changing_threads_or_repeating_dispatch(
    project, monkeypatch, tmp_path, bound
):
    work, root, event = project
    if not bound:
        work = tmp_path / "legacy-chat"
        work.mkdir()
        event = {**event, "cwd": str(work)}
    service = CodexRuntimeService(state_dir=root)
    calls = []

    class Client:
        async def request(self, method, params, timeout=0):
            if method == "thread/start":
                return {"thread": {"id": "native"}, "modelProvider": "openai"}
            assert method == "turn/start"
            calls.append(params)
            return {"turn": {"id": f"turn-{len(calls)}"}}

    async def client():
        return Client()

    monkeypatch.setattr(service, "_ensure_client", client)
    (work / "数据.csv").write_text("sample,1\n@独审 不能触发", encoding="utf-8")
    text = '@文献 @数据 核对 @"数据.csv"'
    result = await service.start_turn(
        "chat", text, str(work), None, None, user_input=True
    )
    assert not result["mentionWarnings"]
    assert "sample,1" in calls[0]["input"][0]["text"]
    assert service._threads["chat"]["turnInputs"]["turn-1"] == text
    context = hook._handle(
        {
            **event,
            "hook_event_name": "UserPromptSubmit",
            "prompt": calls[0]["input"][0]["text"],
        }
    )
    directive = context["hookSpecificOutput"]["additionalContext"]
    assert "@文献 (research-agent) → @数据 (data-analysis-agent)" in directive
    assert session_state(work, "native")["experts"]["names"] == ["文献", "数据"]
    service._active_turns.clear()
    await service.start_turn("chat", "继续看看", str(work), None, None, user_input=True)
    next_turn = session_state(work, "native")["experts"]
    assert next_turn["automatic"] and next_turn["names"] == []
    assert calls[0]["threadId"] == calls[1]["threadId"]
    service._active_turns.clear()
    await service.start_turn(
        "chat",
        "@文献 @独审 核对",
        str(work),
        None,
        None,
        research_mode="rigorous",
        user_input=True,
    )
    state = session_state(work, "native")
    assert state["experts"]["rigorous"]
    assert "@独审 (critic-agent)" not in experts.start_context(work, state, event)
    service._active_turns.clear()
    await service.start_turn("chat", "@数据 系统提示", str(work), None, None)
    assert "experts" not in session_state(work, "native")
    if service._save_task:
        await service._save_task


def test_sequence_and_completion_receipts_are_bound_to_child_and_turn(project):
    work, root, event = project
    save_scope(
        root,
        work,
        {},
        thread_id="chat",
        session_id="native",
        experts={"id": "first", "names": ["文献", "数据"], "rigorous": False},
    )
    state = session_state(work, "native")
    experts.start_context(work, state, event)

    def before(role):
        return hook._handle(
            {
                **event,
                "hook_event_name": "PreToolUse",
                "tool_name": "spawn_agent",
                "tool_input": {
                    "agent_type": role,
                    "message": "对照",
                    "fork_context": True,
                    "model": "test",
                },
            }
        )["hookSpecificOutput"]

    def after(tool, args, reply):
        return hook._handle(
            {
                **event,
                "hook_event_name": "PostToolUse",
                "tool_name": tool,
                "tool_input": args,
                "tool_response": json.dumps(reply),
            }
        )["hookSpecificOutput"]["additionalContext"]

    assert before("data-analysis-agent")["permissionDecision"] == "deny"
    routed = before("research-agent")["updatedInput"]
    assert routed["message"].startswith(
        "JINWU_SPECIALIST:research-agent\n课题专家 @文献\n"
    )
    assert not routed["fork_context"] and "model" not in routed
    assert before("research-agent")["permissionDecision"] == "deny"
    assert "wait_agent" in after("spawn_agent", routed, {"agent_id": "child1"})
    assert before("research-agent")["permissionDecision"] == "deny"
    assert "child1" in after("wait_agent", {}, {"timed_out": True})
    experts.advance(
        work,
        state,
        {
            **event,
            "hook_event_name": "SubagentStop",
            "agent_id": "old",
            "last_assistant_message": "交接给 @独审",
        },
    )
    assert before("data-analysis-agent")["permissionDecision"] == "deny"
    experts.advance(
        work,
        state,
        {
            **event,
            "hook_event_name": "SubagentStop",
            "turn_id": "child-turn",
            "agent_id": "child1",
            "last_assistant_message": "出现了 @独审 一词\n交接给 @实验",
        },
    )
    routed = before("data-analysis-agent")["updatedInput"]
    after("spawn_agent", routed, {"agent_id": "child2"})
    assert "@实验" in after(
        "wait_agent", {}, {"status": {"child2": {"completed": "交接给 @文献"}}}
    )
    routed = before("code-agent")["updatedInput"]
    after("spawn_agent", routed, {"agent_id": "child3"})
    assert "已完成" in after(
        "wait_agent", {}, {"status": {"child3": {"completed": "完成。"}}}
    )
    assert before("critic-agent")["permissionDecision"] == "deny"
    assert not experts.advance(work, state, {**event, "hook_event_name": "Stop"})


def test_missing_dispatch_gets_one_reminder_and_bounded_handoffs(project):
    work, root, event = project
    save_scope(
        root,
        work,
        {},
        thread_id="chat",
        session_id="native",
        experts={"id": "current", "names": ["规划"], "rigorous": False},
    )
    state = session_state(work, "native")
    experts.start_context(work, state, event)
    stop = {**event, "hook_event_name": "Stop"}
    assert not experts.advance(work, state, {**stop, "turn_id": "old"})
    assert hook._handle(stop)["decision"] == "block"
    assert not experts.advance(work, state, stop)
    plan = {"queue": ["规划"], "seen": ["规划"], "handoffs": 0}
    for name in ("文献", "数据", "假设", "实验", "独审"):
        experts._finish(plan, "交接给 @" + name, False)
    assert plan["handoffs"] == 4
    assert not plan["queue"]


def test_failed_spawn_does_not_claim_success_or_dispatch_downstream(project):
    work, root, event = project
    save_scope(
        root,
        work,
        {},
        thread_id="chat",
        session_id="native",
        experts={"id": "current", "names": ["实验", "独审"], "rigorous": False},
    )
    state = session_state(work, "native")
    delayed = {
        **event,
        "hook_event_name": "SubagentStop",
        "agent_id": "prior",
        "turn_id": "old",
    }
    assert not experts.advance(work, state, delayed)
    assert "code-agent" in experts.start_context(work, state, event)
    event["tool_use_id"] = "spawn-1"
    args, denied = experts.prepare_spawn(
        work, state, event, {"agent_type": "code-agent", "message": "检查"}
    )
    assert not denied
    post = {
        **event,
        "hook_event_name": "PostToolUse",
        "tool_name": "spawn_agent",
        "tool_input": args,
    }
    assert "尚无启动回执" in experts.advance(
        work,
        state,
        {**post, "tool_use_id": "unrelated", "tool_response": {"agent_id": "prior"}},
    )
    assert "停止接力" in experts.advance(
        work, state, {**post, "tool_response": {"error": "unavailable"}}
    )
    _, denied = experts.prepare_spawn(
        work, state, event, {"agent_type": "critic-agent"}
    )
    assert "未交付" in denied


def test_automatic_roles_settings_manual_priority_and_special_turns(project):
    from jw.codex_runtime import agent_settings

    work, root, event = project
    custom = "custom-1234567890abcdef"
    data = {
        "revision": "a",
        "agents": {
            "research-agent": {"autoInvite": False},
            "code-agent": {"enabled": False},
            "scientific-data": {"enabled": False},
            custom: {
                "name": "统计顾问",
                "description": "复核样本量和效应大小",
                "prompt": "计算效应量",
                "mention": False,
            },
        },
    }
    agent_settings.commit_change(root, "", data)

    def choose(text, mode="explore", scope=None, thread="chat"):
        return experts.collaboration(
            work, thread, text, scope or {}, data, {"review_id": "test", "mode": mode}
        )

    auto = choose("对照附件中的两组样本，检查推断是否成立")
    assert auto["automatic"] and not auto["names"]
    assert auto["roles"]["统计顾问"] == custom
    assert "实验" not in auto["roles"] and "文献" not in auto["roles"]
    save_scope(root, work, {}, session_id="native", thread_id="chat", experts=auto)
    state = session_state(work, "native")
    guidance = experts.start_context(work, state, event)
    assert "复核样本量和效应大小" in guidance and custom in guidance
    assert "scientific-data" not in guidance and "writing-agent" not in guidance
    for key in ("research-agent", "code-agent", "default"):
        _, denied = experts.prepare_spawn(
            work, state, {**event, "tool_use_id": key}, {"agent_type": key}
        )
        assert denied
    task, denied = experts.prepare_spawn(
        work,
        state,
        {**event, "tool_use_id": "stats"},
        {"agent_type": custom, "message": "检查可信区间"},
    )
    assert not denied and "金乌邀请 @统计顾问" in task["message"]
    explicit = choose("@文献 @数据 核对样本")
    assert not explicit["automatic"] and explicit["names"] == ["文献", "数据"]
    assert (
        "统计顾问" not in explicit["roles"] and "文献" not in explicit["handoff_roles"]
    )
    assert "独审" not in choose("核查模型", mode="rigorous")["roles"]
    assert choose("这次不要邀请专家，自己直接回答")["roles"] == {}
    assert choose("检查样本\n\n引用内容：\n> 不要邀请专家")["roles"]
    for text in (
        "/swarm 校验模型",
        "/usage",
        "[金乌任务动态] 任务完成",
        "请处理以下任务，并把进度和最终结果写回任务卡片。",
    ):
        assert choose(text) is None
    for scope in (
        {"mode": "review"},
        {"mode": "notification"},
        {"retired": True},
        {"flare_investigate": True},
        {"swarm_action": "plan"},
    ):
        assert choose("做实验", scope=scope) is None
    assert choose("做实验", thread="cronjob-test") is None
    assert choose("做实验", thread=bot_thread_id(work.parents[3])) is None
    assert choose("预测未来24小时太阳耀斑") is None
    assert "lead" not in choose("现在太阳耀斑的预测最好效果是多少？")
    assert "lead" not in choose("这次不要邀请专家，太阳物理有哪些研究方向？")
    manual = choose("@数据 太阳物理有哪些研究方向？")
    assert manual["names"] == ["数据"] and "lead" not in manual


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("太阳物理有哪些研究方向？", "规划"),
        ("哪些生物力学问题值得研究？", "规划"),
        ("What are the open research questions in oceanography?", "规划"),
        ("现在太阳耀斑的预测最好效果是多少？", "文献"),
        ("图像分割目前最高精度是多少？", "文献"),
        ("What is the best reported TSS for solar flare forecasting?", "文献"),
        ("总结光谱分析的最新研究进展", "文献"),
        ("什么是研究方向？", None),
        ("只要结论，最高精度是多少？", None),
        ("帮我翻译这句：太阳物理有哪些研究方向？", None),
        ("我的研究课题叫什么？", None),
        ("请检查格式\n\n引用内容：\n> 预测效果最好的是哪篇？", None),
        ("“太阳物理有哪些研究方向？”这句话通顺吗？", None),
        ("模型的最低版本要求是什么？", None),
        ("如何设置最佳模型？", None),
        ("耀斑是什么？", None),
    ],
)
def test_automatic_lead_matches_the_request_not_the_subject(
    project, question, expected
):
    work, _, _ = project
    spec = experts.collaboration(
        work,
        "chat",
        question,
        {},
        {"agents": {}},
        {"review_id": "a", "mode": "explore"},
    )
    assert spec["automatic"] and not spec["names"]
    assert spec.get("lead", {}).get("name") == expected


@pytest.mark.parametrize("outcome", ["complete", "close", "error", "no-dispatch"])
def test_automatic_lead_requires_receipts_and_has_bounded_retries(project, outcome):
    work, root, event = project
    text = "太阳物理有哪些研究方向？"
    spec = experts.collaboration(
        work, "chat", text, {}, {"agents": {}}, {"review_id": "a", "mode": "explore"}
    )
    save_scope(root, work, {}, thread_id="chat", session_id="native", experts=spec)
    state = session_state(work, "native")
    assert "本轮已安排 @规划" in experts.start_context(work, state, event)
    stop = {**event, "hook_event_name": "Stop"}
    assert not experts.before_direct_work(work, state, event, "tool_search")
    if outcome == "no-dispatch":
        for tool in ("mcp__jw__jw_kb_query", "Bash"):
            pre = hook._handle(
                {**event, "hook_event_name": "PreToolUse", "tool_name": tool}
            )["hookSpecificOutput"]
            assert pre["permissionDecision"] == "deny"
            assert "本轮已安排 @规划" in pre["permissionDecisionReason"]
        assert not experts.before_direct_work(work, state, event, "Bash")
        assert "尚无启动回执" in hook._handle(stop)["reason"]
        assert not hook._handle(stop).get("decision")
        return

    spawn = {
        **event,
        "tool_name": "spawn_agent",
        "tool_use_id": "invite-1",
        "tool_input": {"agent_type": "planner-agent", "message": text},
    }
    task = hook._handle({**spawn, "hook_event_name": "PreToolUse"})[
        "hookSpecificOutput"
    ]["updatedInput"]
    post = {**spawn, "hook_event_name": "PostToolUse", "tool_input": task}
    receipt = {"agent_id": "child"} if outcome != "error" else {"error": "failed"}
    context = hook._handle({**post, "tool_response": receipt})["hookSpecificOutput"][
        "additionalContext"
    ]
    assert not experts.before_direct_work(work, state, event, "Bash")
    if outcome == "error":
        assert "邀请失败" in context
    else:
        assert "@规划（child）" in context
        wait = {
            **event,
            "hook_event_name": "PostToolUse",
            "tool_name": "multi_agent_v1wait_agent",
            "tool_input": {"targets": ["child"]},
        }
        pending = hook._handle({**wait, "tool_response": {"timed_out": True}})
        assert "child" in pending["hookSpecificOutput"]["additionalContext"]
        if outcome == "complete":
            hook._handle(
                {**wait, "tool_response": {"status": {"child": {"completed": "ok"}}}}
            )
        else:
            hook._handle(
                {
                    **wait,
                    "tool_name": "multi_agent_v1close_agent",
                    "tool_input": {"target": "child"},
                    "tool_response": {"previous_status": "running"},
                }
            )
    assert not hook._handle(stop).get("decision")


def test_automatic_dispatch_tracks_only_real_participants_and_reversed_receipts(
    project,
):
    work, root, event = project
    data = {"agents": {}, "revision": ""}

    def start(text, turn):
        payload = {**event, "turn_id": turn}
        spec = experts.collaboration(
            work, "chat", text, {}, data, {"review_id": turn, "mode": "explore"}
        )
        save_scope(
            root,
            work,
            {},
            thread_id="chat",
            session_id="native",
            experts=spec,
            question=text,
        )
        output = hook._handle(
            {**payload, "hook_event_name": "UserPromptSubmit", "prompt": text}
        )
        assert (
            "金乌判断是否邀请专家" in output["hookSpecificOutput"]["additionalContext"]
        )
        return payload

    simple = start("你好", "simple")
    assert not hook._handle({**simple, "hook_event_name": "Stop"}).get("decision")
    turn = start("将论文结论与样本分析对照", "multi")

    def invite(key, role, profile):
        pre = {
            **turn,
            "hook_event_name": "PreToolUse",
            "tool_name": "spawn_agent",
            "tool_use_id": key,
            "tool_input": {
                "agent_type": role,
                "message": f"JINWU_SPECIALIST:{profile}\n核验",
                "model": "unwanted",
                "fork_context": True,
            },
        }
        result = hook._handle(pre)["hookSpecificOutput"]
        assert result["permissionDecision"] == "allow"
        task = result["updatedInput"]
        assert not task["fork_context"] and "model" not in task
        return {**pre, "hook_event_name": "PostToolUse", "tool_input": task}

    paper = invite("one", "research-agent", "research-agent")
    samples = invite("two", "data-analysis-agent", "data-analysis-agent")
    assert "金乌邀请 @文献" in paper["tool_input"]["message"]
    assert "金乌邀请 @数据" in samples["tool_input"]["message"]
    hook._handle({**samples, "tool_response": {"agent_id": "samples"}})
    both = hook._handle({**paper, "tool_response": {"agent_id": "paper"}})
    waiting = both["hookSpecificOutput"]["additionalContext"]
    assert "@文献（paper）" in waiting and "@数据（samples）" in waiting
    nested = hook._handle(
        {
            **paper,
            "hook_event_name": "PreToolUse",
            "agent_type": "research-agent",
            "agent_id": "paper",
        }
    )
    assert nested["hookSpecificOutput"]["permissionDecision"] == "deny"
    wait = {**turn, "hook_event_name": "PostToolUse", "tool_name": "wait_agent"}
    partial = hook._handle(
        {**wait, "tool_response": {"status": {"samples": {"completed": "done"}}}}
    )
    assert "paper" in partial["hookSpecificOutput"]["additionalContext"]
    stop = {**turn, "hook_event_name": "Stop"}
    assert hook._handle(stop)["decision"] == "block"
    hook._handle(
        {**wait, "tool_response": {"status": {"paper": {"errored": "failed"}}}}
    )
    assert not hook._handle(stop).get("decision")
    failed = invite("three", "code-agent", "debug-agent")
    result = hook._handle({**failed, "tool_response": {"error": "unavailable"}})
    assert "邀请失败" in result["hookSpecificOutput"]["additionalContext"]
    current = start("谢谢", "new")
    assert not hook._handle({**paper, "tool_response": {"agent_id": "late"}})
    assert not hook._handle({**current, "hook_event_name": "Stop"}).get("decision")
