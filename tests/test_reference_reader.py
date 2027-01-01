import hashlib
import json
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
from mcp.shared.memory import create_connected_server_and_client_session

from jw.bot.service import bot_thread_id
from jw.codex_runtime import hook, mcp_bridge
from jw.codex_runtime.object_mentions import MARKER
from jw.codex_runtime.reference_reader import REFERENCE_RULE, missing_reads
from jw.codex_runtime.research_control import session_state
from jw.codex_runtime.service import CodexRuntimeService, ReferenceReadError
from jw.tasks.inputs import UPLOAD_HEADER
from jw.workspaces import ensure_thread_workspace


def user(text):
    return {"type": "userMessage", "content": [{"type": "text", "text": text}]}


@pytest.fixture
def runtime(tmp_path, monkeypatch):
    monkeypatch.setattr("jw.paths.WORKSPACE_ROOT", tmp_path)
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(tmp_path / "state"))
    service = CodexRuntimeService()
    project = tmp_path / "projects" / "archive"
    shared = project / "shared"
    shared.mkdir(parents=True)
    (shared / "notes.md").write_text("来自项目共享文件的原文", encoding="utf-8")
    (shared / "data.csv").write_bytes(b"date,count\n2026,5")
    (shared / ".hidden").write_text("hidden!")
    (shared / "leak.txt").symlink_to(shared / "notes.md")
    (shared / "link").symlink_to(tmp_path, target_is_directory=True)
    (project / "project.json").write_text(
        json.dumps({"display_name": "旧课题", "description": "项目简介"})
    )
    run = project / "runs" / "run_old"
    (run / "deliverables").mkdir(parents=True)
    (run / "deliverables" / "report.md").write_text("原始交付", encoding="utf-8")
    (run / "inputs").mkdir()
    (run / "inputs" / "count.csv").write_bytes(b"a,b\n1,2")
    (run / "inputs" / "other.csv").write_text("不属于该会话", encoding="utf-8")
    (run / "input_manifest.json").write_text(
        json.dumps(
            {
                "inputs": [
                    {
                        "path": "inputs/" + p.name,
                        "sha256": hashlib.sha256(p.read_bytes()).hexdigest(),
                    }
                    for p in (run / "inputs").iterdir()
                ]
            }
        )
    )
    service._threads["old"] = {
        "cwd": str(run),
        "title": "旧会话",
        "completedTurns": {"bad": "failed"},
    }
    service._threads["bot"] = {"cwd": str(run), "kind": "bot"}
    service._threads["cron"] = {"cwd": str(run), "kind": "cron"}
    service._threads["another"] = {
        "cwd": str(tmp_path),
        "codexThreadId": "other-native",
    }
    service._items["old"] = [
        user("很早的提问" + UPLOAD_HEADER + "- /inputs/count.csv"),
        {
            "type": "agentMessage",
            "phase": "final_answer",
            "text": "早期结论" + "A" * 3000 + "定位词",
        },
        {"type": "reasoning", "text": "hidden!"},
        {"type": "agentMessage", "phase": "commentary", "text": "hidden!"},
        {
            "type": "agentMessage",
            "turnId": "bad",
            "phase": "final_answer",
            "text": "hidden!",
        },
        user("后续" + MARKER + "hidden!"),
        *(user(str(i)) for i in range(10)),
    ]
    client = AsyncMock()
    client.request.return_value = {"turn": {"id": "turn-1"}}
    service._ensure_client = AsyncMock(return_value=client)
    service._schedule_workspace_git_checkpoint = lambda *_: None
    return service


async def start(runtime, question, *sources, thread="current"):
    base = runtime.state_dir.parent
    cwd = Path(ensure_thread_workspace(thread, base, shared=True).workspace)
    record = {"cwd": str(cwd), "threadId": thread, "codexThreadId": "native"}
    runtime._threads[thread] = record
    runtime.ensure_thread = AsyncMock(return_value=record)
    refs = [
        dict(kind=s.split(":")[0], id=s.split(":")[1], title="client") for s in sources
    ]
    await runtime.start_turn(
        thread,
        question + MARKER + json.dumps(refs),
        str(cwd),
        None,
        None,
        user_input=True,
    )
    params = runtime._ensure_client.return_value.request.call_args.args[1]
    return {"session_id": "native", "cwd": str(cwd), "turn_id": "turn-1"}, params[
        "input"
    ][0]["text"]


async def read(client, source, entry="", native="native", **kwargs):
    result = await client.call_tool(
        "jw_reference_read",
        dict(source=source, entry=entry, **kwargs),
        meta={"threadId": native},
    )
    assert not result.isError, result
    return json.loads(result.content[0].text)


@pytest.mark.parametrize("bot", [False, True])
async def test_history_and_attachments_require_real_reads(runtime, tmp_path, bot):
    thread = bot_thread_id(tmp_path) if bot else "current"
    payload, prompt = await start(
        runtime, "总结并核对附件 count.csv", "thread:old", thread=thread
    )
    assert "早期结论" not in prompt and "定位词" not in prompt
    assert "inputs/count.csv" in prompt
    assert REFERENCE_RULE in hook._context(payload, prompt=prompt)

    def stop():
        return hook._handle({**payload, "hook_event_name": "Stop"})

    def before(tool):
        return hook._pretool_result({**payload, "tool_name": "mcp__jw__" + tool})

    assert stop()["decision"] == "block"
    assert "deny" in str(before("jw_bot_task_dispatch" if bot else "jw_task_complete"))
    assert "deny" not in str(before("jw_reference_read"))
    async with create_connected_server_and_client_session(mcp_bridge.mcp) as client:
        assert (await read(client, "thread:old", "."))["status"] == "directory"
        assert (await read(client, "thread:old", query="hidden!"))[
            "status"
        ] == "no_match"
        first = await read(client, "thread:old")
        assert "很早的提问" in first["text"] and "早期结论" in first["text"]
        last = await read(client, "thread:old", offset=first["next_offset"])
        assert last["next_offset"] is None and "hidden!" not in last["text"]
        assert "定位词" in (await read(client, "thread:old", query="定位词"))["text"]
        assert "count.csv" in stop()["reason"]
        for entry in [
            "inputs/other.csv",
            "inputs/../input_manifest.json",
            "/inputs/count.csv",
        ]:
            assert (await read(client, "thread:old", entry))["status"] == "unavailable"
        file = await read(client, "thread:old", "inputs/count.csv")
        assert file["text"] == "a,b\n1,2"
        assert not runtime._pending_references(thread)
        Path(file["path"]).write_text("corrupted")
        assert (await read(client, "thread:old", "inputs/count.csv"))[
            "status"
        ] == "unavailable"


async def test_project_read_visibility_and_per_turn_receipts(runtime):
    source = "project:archive"
    payload, prompt = await start(runtime, "对比 notes.md 和 report.md", source)
    assert (
        "shared/notes.md" in prompt
        and "thread:old" in prompt
        and "原始交付" not in prompt
    )
    assert not any(
        x in prompt for x in ["thread:cron", "thread:bot", "hidden!", "leak.txt"]
    )
    async with create_connected_server_and_client_session(mcp_bridge.mcp) as client:
        for key in ["thread:old", "project:default", "project:../archive"]:
            assert (await read(client, key))["status"] == "unavailable"
        assert (await read(client, source, native="other-native"))[
            "status"
        ] == "unavailable"
        for entry in [
            "shared/.hidden",
            "shared/leak.txt",
            "shared/link/state/runtime-state.json",
            "project.json",
            "thread:bot",
            "thread:another",
            "thread:cron",
            "shared/../project.json",
        ]:
            assert (await read(client, source, entry))["status"] == "unavailable"
        assert (await read(client, source, query="notes"))["total"] == 1
        assert "早期结论" in (await read(client, source, "thread:old"))["text"]
        assert (await read(client, source, "thread:old/inputs/count.csv"))[
            "text"
        ] == "a,b\n1,2"
        assert len(runtime._pending_references("current")) == 2
        assert (await read(client, source, "shared/notes.md"))[
            "text"
        ] == "来自项目共享文件的原文"
        assert "report.md" in runtime._pending_references("current")[0]
        assert (await read(client, source, "runs/run_old/deliverables/report.md"))[
            "text"
        ] == "原始交付"
        assert not runtime._pending_references("current")
        state = session_state(Path(payload["cwd"]), "native")
        assert not hook._reference_reminder(state)
        runtime._active_turns.clear()
        runtime._save_state()
        assert (await read(client, source))["status"] == "unavailable"
        await start(runtime, "总结 notes.md", source)
        assert runtime._pending_references("current")


async def test_skip_and_directory_only_do_not_publish_a_guess(runtime):
    await start(runtime, "分析趋势", "project:archive", "thread:old")
    async with create_connected_server_and_client_session(mcp_bridge.mcp) as client:
        await read(client, "thread:old")
        await read(client, "project:archive")
        assert len(runtime._pending_references("current")) == 1

    async def notify(method, **kwargs):
        await runtime._handle_notification(
            method, dict(threadId="native", turnId="turn-1", **kwargs)
        )

    msg = dict(
        type="agentMessage", phase="final_answer", id="unverified", text="made-up"
    )
    await notify("item/started", item=msg)
    await notify("item/agentMessage/delta", itemId=msg["id"], delta=msg["text"])
    await notify("item/completed", item=msg)
    await notify("turn/completed", turn={"id": "turn-1", "status": "completed"})
    assert "made-up" not in json.dumps(runtime._build_state_payload())
    completion = runtime._events["current"][-1]
    assert (
        completion["status"] == "failed"
        and "原始文件" in completion["error"]["message"]
    )


async def test_metadata_exception_and_stale_selection(runtime):
    with pytest.raises(ReferenceReadError):
        await start(runtime, "比较结论", "thread:missing")
    runtime.ensure_thread.assert_not_awaited()
    with pytest.raises(ReferenceReadError):
        await start(runtime, "总结报告", "project:../archive")
    payload, prompt = await start(runtime, "这个项目的简介是什么？", "project:archive")
    assert "项目简介" in prompt
    assert not runtime._pending_references("current")
    assert not missing_reads(
        runtime.state_dir,
        "current",
        session_state(Path(payload["cwd"]), "native")["references"],
    )


async def test_worker_inherits_reference_selection_and_must_read_again(
    runtime, tmp_path, monkeypatch
):
    import asyncio
    import uuid

    from jw.bot.tools import run_bot_tool
    from jw.tasks.dispatch import RuntimeAdapter
    from jw.tasks.service import TaskService

    bot = bot_thread_id(tmp_path)
    payload, _ = await start(runtime, "核对 notes.md", "project:archive", thread=bot)
    state = session_state(Path(payload["cwd"]), "native")
    async with create_connected_server_and_client_session(mcp_bridge.mcp) as client:
        await read(client, "project:archive", "shared/notes.md")
        assert not runtime._pending_references(bot)

        def operation(name, **kwargs):
            result = run_bot_tool(
                name,
                dict(**kwargs, mutation_id=str(uuid.uuid4())),
                thread_id=bot,
                base=tmp_path,
                turn=state,
            )
            assert not result.get("error"), result
            return result["task"]

        task = operation("create", title="核对结论")
        await asyncio.to_thread(
            operation,
            "dispatch",
            task_id=task["id"],
            target={"kind": "new"},
            expected_revision=task["revision"],
        )
        dispatch = TaskService(tmp_path).dispatches()[0]
        assert dispatch["reference_sources"] == {"project:archive": ["name:notes.md"]}
        assert "来自项目共享文件的原文" not in dispatch["prompt"]
        worker = dispatch["thread_id"]
        record = {
            "threadId": worker,
            "codexThreadId": "worker-session",
            "cwd": dispatch["workspace"],
        }
        runtime._threads[worker] = record
        runtime.ensure_thread = AsyncMock(return_value=record)
        adapter = RuntimeAdapter(tmp_path)
        monkeypatch.setattr(adapter, "_codex", lambda: runtime)
        await adapter.start(
            {**dispatch, "model": "test/model", "model_provider": "custom-openai"}
        )
        assert runtime._pending_references(worker)
        assert (
            await read(
                client, "project:archive", "shared/notes.md", native="worker-session"
            )
        )["status"] == "ok"
        assert not runtime._pending_references(worker)


async def test_full_conversation_cannot_skip_pages(runtime):
    await start(runtime, "总结完整会话", "thread:old")
    async with create_connected_server_and_client_session(mcp_bridge.mcp) as client:
        hit = await read(client, "thread:old", query="定位词")
        assert hit["next_offset"] is None and hit["continue_from"] == 0
        first = await read(client, "thread:old")
        assert first["continue_from"] == first["next_offset"] > 0
        assert runtime._pending_references("current")
        await read(client, "thread:old", offset=first["next_offset"])
        assert not runtime._pending_references("current")
    msg = dict(
        type="agentMessage", phase="final_answer", id="verified", text="有据可查"
    )
    await runtime._handle_notification(
        "item/completed", dict(threadId="native", turnId="turn-1", item=msg)
    )
    assert runtime._messages["current"][-1]["content"] == "有据可查"


async def test_archived_artifact_uses_verified_copy(runtime, tmp_path):
    from uuid import uuid4
    from jw.tasks.service import TaskService

    binding = ensure_thread_workspace("author", tmp_path, project_id="archive")
    original = Path(binding.workspace) / "summary.md"
    original.write_text("original")
    tasks = TaskService(tmp_path)
    task = tasks.create({"title": "verify"}, str(uuid4()))["task"]
    tasks.mutate(
        task["id"],
        "complete",
        {
            "expected_revision": task["revision"],
            "conclusion": "ok",
            "artifacts": [{"thread_id": "author", "path": "summary.md"}],
        },
        str(uuid4()),
    )
    original.write_text("changed")
    source = "project:archive"
    await start(runtime, "读取 summary.md", source)
    async with create_connected_server_and_client_session(mcp_bridge.mcp) as client:
        entry = (await read(client, source, query="summary.md"))["entries"][0]["entry"]
        result = await read(client, source, entry)
        assert result["text"] == "original"
        Path(result["path"]).write_text("corrupt")
        assert (await read(client, source, entry))["status"] == "unavailable"
