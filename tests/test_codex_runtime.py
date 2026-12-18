import asyncio
import json

import pytest

from jw.codex_runtime.service import (
    CodexRuntimeError,
    CodexRuntimeService,
    UnsupportedCodexModelError,
    map_jw_model,
)


def test_map_custom_openai_to_codex_custom_provider():
    assert map_jw_model("custom-openai", "autoclaw-cn/zai_auto") == (
        "custom",
        "autoclaw-cn/zai_auto",
    )


def test_map_opencode_go_scoped_model_to_unscoped_upstream_id():
    assert map_jw_model("custom-openai", "opencode-go/kimi-k3") == (
        "custom",
        "kimi-k3",
    )


def test_map_rejects_unsupported_provider():
    with pytest.raises(UnsupportedCodexModelError):
        map_jw_model("anthropic", "claude-sonnet")


def test_service_persists_normalized_history(tmp_path):
    service = CodexRuntimeService(state_dir=tmp_path)
    service._threads["jw-1"] = {
        "threadId": "jw-1",
        "codexThreadId": "codex-1",
        "cwd": "/tmp/work",
        "model": "m",
        "provider": "custom-openai",
        "createdAt": 1,
    }
    service._upsert_message("jw-1", {"type": "human", "id": "h1", "content": "hello"})
    service._upsert_item("jw-1", {"type": "userMessage", "id": "h1"})
    service._append_event(
        "jw-1", {"type": "turn.completed", "turnId": "t1", "status": "completed"}
    )

    reloaded = CodexRuntimeService(state_dir=tmp_path)
    snapshot = reloaded.snapshot("jw-1")

    assert snapshot["codexThreadId"] == "codex-1"
    assert snapshot["messages"] == [{"type": "human", "id": "h1", "content": "hello"}]
    assert snapshot["items"] == [{"type": "userMessage", "id": "h1"}]
    assert snapshot["events"][-1]["type"] == "turn.completed"


@pytest.mark.asyncio
async def test_events_subscribe_before_replaying_existing_events(tmp_path):
    service = CodexRuntimeService(state_dir=tmp_path)
    service._threads["jw-1"] = {"threadId": "jw-1", "codexThreadId": "codex-1"}
    service._append_event("jw-1", {"type": "item.started", "item": {"id": "old"}})

    stream = service.events("jw-1")
    first = await anext(stream)
    service._append_event("jw-1", {"type": "item.completed", "item": {"id": "new"}})
    second = await asyncio.wait_for(anext(stream), timeout=0.1)

    assert first["item"]["id"] == "old"
    assert second["item"]["id"] == "new"
    await stream.aclose()
    assert not service._subscribers.get("jw-1")


def test_thread_list_derives_sidebar_fields(tmp_path):
    service = CodexRuntimeService(state_dir=tmp_path)
    service._threads["jw-1"] = {
        "threadId": "jw-1",
        "codexThreadId": "codex-1",
        "cwd": "/tmp/work",
        "createdAt": 1,
        "updatedAt": 2,
    }
    service._messages["jw-1"] = [
        {"type": "human", "id": "h1", "content": "first prompt"},
        {"type": "ai", "id": "a1", "content": "first answer"},
    ]

    row = service.list_threads()[0]

    assert row["id"] == "jw-1"
    assert row["title"] == "first prompt"
    assert row["description"] == "first answer"
    assert row["status"] == "idle"


def test_codex_title_claim_is_idempotent_and_custom_rename_invalidates_old_result(
    tmp_path,
):
    service = CodexRuntimeService(state_dir=tmp_path)
    service._threads["jw-title"] = {
        "threadId": "jw-title",
        "codexThreadId": "codex-title",
        "cwd": "/tmp/work",
        "createdAt": 1,
    }

    claimed, applied = service.update_thread_metadata_with_result(
        "jw-title",
        {
            "claimTitleGeneration": True,
            "titleGenerationStatus": "pending",
            "titleOperationId": "automatic-1",
        },
    )
    duplicate, duplicate_applied = service.update_thread_metadata_with_result(
        "jw-title",
        {
            "claimTitleGeneration": True,
            "titleGenerationStatus": "pending",
            "titleOperationId": "automatic-2",
        },
    )
    assert applied is True
    assert claimed["titleOperationId"] == "automatic-1"
    assert duplicate_applied is False
    assert duplicate["titleOperationId"] == "automatic-1"

    service.update_thread_metadata_with_result(
        "jw-title",
        {
            "title": "用户自定义标题",
            "titleSource": "user",
            "titleGenerationStatus": "idle",
            "titleOperationId": "rename-1",
        },
    )
    stale, stale_applied = service.update_thread_metadata_with_result(
        "jw-title",
        {
            "title": "过期自动标题",
            "titleSource": "generated",
            "titleGenerationStatus": "generated",
            "expectedTitleOperationId": "automatic-1",
            "protectUserTitle": True,
        },
    )

    assert stale_applied is False
    assert stale["title"] == "用户自定义标题"
    assert stale["titleSource"] == "user"
    assert service.thread_title_metadata("jw-title")["titleOperationId"] == "rename-1"


def test_codex_title_metadata_persists_and_is_returned_in_sidebar(tmp_path):
    service = CodexRuntimeService(state_dir=tmp_path)
    service._threads["jw-title"] = {
        "threadId": "jw-title",
        "codexThreadId": "codex-title",
        "cwd": "/tmp/work",
        "createdAt": 1,
        "updatedAt": 123.5,
    }
    service._messages["jw-title"] = [
        {"type": "human", "id": "h1", "content": "用户问题"},
    ]
    service.update_thread_metadata(
        "jw-title",
        {
            "title": "耀斑样本整理",
            "titleSource": "generated",
            "titleGenerationStatus": "generated",
            "titleOperationId": "operation-1",
        },
    )

    reloaded = CodexRuntimeService(state_dir=tmp_path)
    row = reloaded.list_threads()[0]
    metadata = reloaded.thread_title_metadata("jw-title")

    assert row["title"] == "耀斑样本整理"
    assert row["updatedAt"] == 123.5
    assert row["titleSource"] == "generated"
    assert row["titleGenerationStatus"] == "generated"
    assert metadata["titleOperationId"] == "operation-1"


def test_codex_title_metadata_api_validates_patch_and_scopes_to_one_thread(
    monkeypatch, tmp_path
):
    from starlette.testclient import TestClient

    import jw.langgraph_dev.codex_api as codex_api
    from jw.langgraph_dev.http import app

    service = CodexRuntimeService(state_dir=tmp_path)
    service._threads["known-thread"] = {
        "threadId": "known-thread",
        "codexThreadId": "codex-thread",
        "cwd": "/tmp/work",
        "createdAt": 1,
    }
    monkeypatch.setattr(codex_api, "codex_runtime_service", lambda: service)
    client = TestClient(app)

    invalid = client.patch(
        "/api/codex/threads/known-thread/metadata",
        json={"titleGenerationStatus": "running"},
    )
    saved = client.patch(
        "/api/codex/threads/known-thread/metadata",
        json={
            "title": "新标题",
            "titleSource": "generated",
            "titleGenerationStatus": "generated",
            "titleOperationId": "operation-1",
        },
    )
    unknown = client.get("/api/codex/threads/not-this-thread/metadata")

    assert invalid.status_code == 400
    assert saved.status_code == 200
    assert saved.json()["applied"] is True
    assert saved.json()["thread"]["title"] == "新标题"
    assert unknown.status_code == 404
    assert service.thread_title_metadata("known-thread")["title"] == "新标题"


def test_thread_effort_reaches_codex_and_resets_to_the_configured_default(
    monkeypatch, tmp_path
):
    from starlette.testclient import TestClient

    import jw.http_api.codex_api as codex_api
    from jw.config import JWConfig
    from jw.http_api.http import app

    service = CodexRuntimeService(state_dir=tmp_path / "state")
    efforts = []

    class FakeClient:
        async def request(self, method, params, timeout=0):
            if method == "thread/start":
                return {"thread": {"id": "codex-1"}, "modelProvider": "openai"}
            assert method == "turn/start"
            efforts.append(params["effort"])
            return {"turn": {"id": f"turn-{len(efforts)}"}}

    async def ensure_client():
        return FakeClient()

    monkeypatch.setattr(service, "_ensure_client", ensure_client)
    monkeypatch.setattr(codex_api, "codex_runtime_service", lambda: service)
    monkeypatch.setattr(
        "jw.config.get_effective_config",
        lambda: JWConfig(reasoning_effort="medium"),
    )
    client = TestClient(app)
    body = {
        "threadId": "jw-1",
        "cwd": str(tmp_path),
        "model": "gpt-5.2",
        "provider": "openai",
    }
    assert client.post("/api/codex/threads", json=body).status_code == 200
    metadata = "/api/codex/threads/jw-1/metadata"
    assert client.patch(metadata, json={"reasoningEffort": "none"}).status_code == 200
    assert client.patch(metadata, json={"reasoningEffort": "bad"}).status_code == 400
    assert client.get(metadata).json()["reasoningEffort"] == "none"
    reloaded = CodexRuntimeService(state_dir=tmp_path / "state")
    assert reloaded.snapshot("jw-1")["thread"]["reasoningEffort"] == "none"
    turn = {**body, "text": "hello"}
    assert client.post("/api/codex/turns", json=turn).status_code == 200
    service._active_turns.clear()
    assert client.patch(metadata, json={"reasoningEffort": None}).status_code == 200
    assert client.post("/api/codex/turns", json=turn).status_code == 200
    assert efforts == ["none", "medium"]


@pytest.mark.asyncio
async def test_approval_decision_requires_known_request(tmp_path):
    service = CodexRuntimeService(state_dir=tmp_path)
    with pytest.raises(CodexRuntimeError):
        await service.decide_approval("missing", "accept")


def test_map_rejects_legacy_short_custom_model_name():
    with pytest.raises(UnsupportedCodexModelError):
        map_jw_model("custom-openai", "qwen3.7-plus")


@pytest.mark.asyncio
async def test_exec_approval_accept_maps_to_codex_approved(tmp_path):
    service = CodexRuntimeService(state_dir=tmp_path)
    service._threads["jw-1"] = {
        "threadId": "jw-1",
        "codexThreadId": "codex-1",
        "cwd": "/tmp/work",
        "createdAt": 1,
    }
    task = asyncio.create_task(
        service._handle_server_request(
            1, "execCommandApproval", {"threadId": "codex-1", "command": ["pwd"]}
        )
    )
    await asyncio.sleep(0)
    approval_id = next(iter(service._pending_approvals))

    await service.decide_approval(approval_id, "accept")

    assert await task == {"decision": "approved"}
    events = service._events["jw-1"]
    assert events[0]["type"] == "approval.requested"
    assert events[-1]["type"] == "approval.resolved"
    assert events[-1]["approval"]["decision"] == "accept"


@pytest.mark.asyncio
async def test_exec_approval_decline_maps_to_codex_abort(tmp_path):
    service = CodexRuntimeService(state_dir=tmp_path)
    service._threads["jw-1"] = {
        "threadId": "jw-1",
        "codexThreadId": "codex-1",
        "cwd": "/tmp/work",
        "createdAt": 1,
    }
    task = asyncio.create_task(
        service._handle_server_request(
            1, "applyPatchApproval", {"threadId": "codex-1", "files": []}
        )
    )
    await asyncio.sleep(0)
    approval_id = next(iter(service._pending_approvals))

    await service.decide_approval(approval_id, "decline")

    assert await task == {"decision": "abort"}


@pytest.mark.asyncio
async def test_command_output_delta_updates_item_and_events(tmp_path):
    service = CodexRuntimeService(state_dir=tmp_path)
    service._threads["jw-1"] = {"threadId": "jw-1", "codexThreadId": "codex-1"}
    service._items["jw-1"] = [
        {
            "type": "commandExecution",
            "id": "cmd-1",
            "command": "printf x",
            "aggregatedOutput": "a",
        }
    ]

    await service._handle_notification(
        "item/commandExecution/outputDelta",
        {"threadId": "codex-1", "turnId": "turn-1", "itemId": "cmd-1", "delta": "b"},
    )

    assert service._items["jw-1"][0]["aggregatedOutput"] == "ab"
    assert service._events["jw-1"][-1]["type"] == "item.outputDelta"
    assert service._events["jw-1"][-1]["delta"] == "b"


@pytest.mark.asyncio
async def test_reasoning_summary_delta_updates_indexed_summary(tmp_path):
    service = CodexRuntimeService(state_dir=tmp_path)
    service._threads["jw-1"] = {"threadId": "jw-1", "codexThreadId": "codex-1"}
    service._items["jw-1"] = [
        {"type": "reasoning", "id": "rs-1", "summary": ["a"], "content": []}
    ]

    await service._handle_notification(
        "item/reasoning/summaryTextDelta",
        {
            "threadId": "codex-1",
            "turnId": "turn-1",
            "itemId": "rs-1",
            "delta": "b",
            "summaryIndex": 0,
        },
    )

    assert service._items["jw-1"][0]["summary"] == ["ab"]
    assert service._events["jw-1"][-1]["type"] == "item.reasoningDelta"


@pytest.mark.asyncio
async def test_file_change_patch_updated_replaces_changes(tmp_path):
    service = CodexRuntimeService(state_dir=tmp_path)
    service._threads["jw-1"] = {"threadId": "jw-1", "codexThreadId": "codex-1"}
    service._items["jw-1"] = [{"type": "fileChange", "id": "fc-1", "changes": []}]
    changes = [{"path": "a.txt", "kind": "add"}]

    await service._handle_notification(
        "item/fileChange/patchUpdated",
        {
            "threadId": "codex-1",
            "turnId": "turn-1",
            "itemId": "fc-1",
            "changes": changes,
        },
    )

    assert service._items["jw-1"][0]["changes"] == changes
    assert service._events["jw-1"][-1]["type"] == "item.patchUpdated"


@pytest.mark.asyncio
async def test_revert_message_truncates_turn_and_later_history(tmp_path, monkeypatch):
    service = CodexRuntimeService(state_dir=tmp_path)
    service._threads["jw-1"] = {
        "threadId": "jw-1",
        "codexThreadId": "codex-1",
        "cwd": "/tmp/work",
        "model": "m",
        "provider": "custom-openai",
        "turnInputs": {"turn-2": "original prompt"},
    }
    service._items["jw-1"] = [
        {
            "type": "userMessage",
            "id": "u1",
            "turnId": "turn-1",
            "content": [{"type": "text", "text": "first"}],
        },
        {"type": "agentMessage", "id": "a1", "turnId": "turn-1", "text": "answer"},
        {
            "type": "userMessage",
            "id": "u2",
            "turnId": "turn-2",
            "content": [{"type": "text", "text": "original prompt"}],
        },
        {
            "type": "agentMessage",
            "id": "a2",
            "turnId": "turn-2",
            "text": "later answer",
        },
    ]
    service._messages["jw-1"] = [
        {"type": "human", "id": "u1", "content": "first"},
        {"type": "ai", "id": "a1", "content": "answer"},
        {"type": "human", "id": "u2", "content": "original prompt"},
        {"type": "ai", "id": "a2", "content": "later answer"},
    ]

    class FakeClient:
        async def request(self, method, params, timeout=0):
            assert method == "thread/revert"
            assert params == {"threadId": "codex-1", "beforeTurnId": "turn-2"}
            return {"thread": {"id": "codex-1"}}

    async def ensure_client():
        return FakeClient()

    async def ensure_thread(*args, **kwargs):
        return service._threads["jw-1"]

    monkeypatch.setattr(service, "_ensure_client", ensure_client)
    monkeypatch.setattr(service, "ensure_thread", ensure_thread)

    result = await service.revert_message("jw-1", "u2")

    assert result["text"] == "original prompt"
    assert [item["id"] for item in service._items["jw-1"]] == ["u1", "a1"]
    assert [message["id"] for message in service._messages["jw-1"]] == ["u1", "a1"]
    assert service._threads["jw-1"]["turnInputs"] == {}
    assert service._events["jw-1"][-1]["type"] == "thread.reverted"


@pytest.mark.asyncio
async def test_fork_message_uses_selected_turn_and_preserves_source(
    tmp_path, monkeypatch
):
    service = CodexRuntimeService(state_dir=tmp_path)
    service._threads["jw-1"] = {
        "threadId": "jw-1",
        "codexThreadId": "codex-1",
        "cwd": "/tmp/work",
        "model": "lab/shared",
        "provider": "custom-openai",
        "modelOverride": {
            "model": "override-model",
            "model_provider": "custom-openai",
            "api_key": "must-not-copy",
        },
        "title": "Do not copy this title",
    }
    service._items["jw-1"] = [
        {
            "type": "userMessage",
            "id": "u1",
            "turnId": "turn-1",
            "content": [{"type": "text", "text": "first"}],
        },
        {
            "type": "agentMessage",
            "id": "a1",
            "turnId": "turn-1",
            "phase": "final_answer",
            "text": "first answer",
        },
        {
            "type": "userMessage",
            "id": "u2",
            "turnId": "turn-2",
            "content": [{"type": "text", "text": "second"}],
        },
        {
            "type": "agentMessage",
            "id": "a2",
            "turnId": "turn-2",
            "phase": "final_answer",
            "text": "selected answer",
        },
        {
            "type": "userMessage",
            "id": "u3",
            "turnId": "turn-3",
            "content": [{"type": "text", "text": "later"}],
        },
    ]
    service._append_event(
        "jw-1",
        {
            "type": "turn.completed",
            "turnId": "turn-2",
            "status": "completed",
        },
    )
    original_items = [dict(item) for item in service._items["jw-1"]]
    calls = []

    class FakeClient:
        async def request(self, method, params, timeout=0):
            calls.append((method, params))
            return {"modelProvider": "custom", "thread": {"id": "codex-fork"}}

    async def ensure_client():
        return FakeClient()

    async def ensure_thread(thread_id, *args, **kwargs):
        return service._threads[thread_id]

    monkeypatch.setattr(service, "_ensure_client", ensure_client)
    monkeypatch.setattr(service, "ensure_thread", ensure_thread)

    result = await service.fork_thread("jw-1", "a2")

    child_id = result["threadId"]
    assert calls == [
        (
            "thread/fork",
            {
                "threadId": "codex-1",
                "lastTurnId": "turn-2",
                "modelProvider": "custom",
                "model": "lab/shared",
            },
        )
    ]
    assert child_id != "jw-1"
    assert [item["id"] for item in service._items[child_id]] == [
        "u1",
        "a1",
        "u2",
        "a2",
    ]
    assert service._items["jw-1"] == original_items
    assert service._threads[child_id]["modelOverride"] == {
        "model": "override-model",
        "model_provider": "custom-openai",
    }
    assert "title" not in service._threads[child_id]


@pytest.mark.asyncio
async def test_regenerate_message_rejects_turns_with_tool_side_effects(tmp_path):
    service = CodexRuntimeService(state_dir=tmp_path)
    service._threads["jw-1"] = {
        "threadId": "jw-1",
        "codexThreadId": "codex-1",
        "cwd": "/tmp/work",
    }
    service._items["jw-1"] = [
        {
            "type": "userMessage",
            "id": "u1",
            "turnId": "turn-1",
            "content": [{"type": "text", "text": "write a file"}],
        },
        {"type": "commandExecution", "id": "cmd1", "turnId": "turn-1"},
        {
            "type": "agentMessage",
            "id": "a1",
            "turnId": "turn-1",
            "phase": "final_answer",
            "text": "file written",
        },
    ]
    service._append_event(
        "jw-1",
        {
            "type": "turn.completed",
            "turnId": "turn-1",
            "status": "completed",
        },
    )

    with pytest.raises(CodexRuntimeError, match="repeat side effects"):
        await service.regenerate_message("jw-1", "a1")


@pytest.mark.asyncio
async def test_regenerate_message_replays_only_target_prompt_on_child(
    tmp_path, monkeypatch
):
    service = CodexRuntimeService(state_dir=tmp_path)
    service._threads["jw-1"] = {
        "threadId": "jw-1",
        "codexThreadId": "codex-1",
        "cwd": "/tmp/work",
        "model": "model-a",
        "provider": "openai",
        "reasoningEffort": "xhigh",
    }
    service._items["jw-1"] = [
        {
            "type": "userMessage",
            "id": "u1",
            "turnId": "turn-1",
            "content": [{"type": "text", "text": "first prompt"}],
        },
        {
            "type": "agentMessage",
            "id": "a1",
            "turnId": "turn-1",
            "phase": "final_answer",
            "text": "first answer",
        },
        {
            "type": "userMessage",
            "id": "u2",
            "turnId": "turn-2",
            "content": [{"type": "text", "text": "redo this answer"}],
        },
        {
            "type": "agentMessage",
            "id": "a2",
            "turnId": "turn-2",
            "phase": "final_answer",
            "text": "old answer",
        },
        {
            "type": "userMessage",
            "id": "u3",
            "turnId": "turn-3",
            "content": [{"type": "text", "text": "later turn"}],
        },
    ]
    service._append_event(
        "jw-1",
        {
            "type": "turn.completed",
            "turnId": "turn-1",
            "status": "completed",
        },
    )
    service._append_event(
        "jw-1",
        {
            "type": "turn.completed",
            "turnId": "turn-2",
            "status": "completed",
        },
    )
    original_items = [dict(item) for item in service._items["jw-1"]]
    calls = []

    class FakeClient:
        async def request(self, method, params, timeout=0):
            calls.append((method, params))
            if method == "thread/fork":
                return {"modelProvider": "openai", "thread": {"id": "codex-child"}}
            if method == "turn/start":
                return {"turn": {"id": "turn-new"}}
            raise AssertionError(method)

    async def ensure_client():
        return FakeClient()

    async def ensure_thread(thread_id, cwd, model, provider, approval_mode="manual"):
        if thread_id not in service._threads:
            service._threads[thread_id] = {
                "threadId": thread_id,
                "codexThreadId": "codex-1",
                "cwd": cwd,
                "model": model,
                "provider": provider,
            }
        return service._threads[thread_id]

    monkeypatch.setattr(service, "_ensure_client", ensure_client)
    monkeypatch.setattr(service, "ensure_thread", ensure_thread)
    monkeypatch.setattr(
        "jw.codex_runtime.service.resolve_file_mentions",
        lambda text, cwd: (text, text, []),
    )
    monkeypatch.setattr(
        "jw.codex_runtime.service._update_research_question",
        lambda *_args, **_kwargs: None,
    )

    result = await service.regenerate_message("jw-1", "a2")

    child_id = result["threadId"]
    assert result["turnId"] == "turn-new"
    assert calls[0] == (
        "thread/fork",
        {
            "threadId": "codex-1",
            "lastTurnId": "turn-1",
            "modelProvider": "openai",
            "model": "model-a",
        },
    )
    turn_start = next(params for method, params in calls if method == "turn/start")
    assert turn_start["input"] == [{"type": "text", "text": "redo this answer"}]
    assert turn_start["effort"] == "xhigh"
    assert [item["id"] for item in service._items[child_id]] == ["u1", "a1"]
    assert service._items["jw-1"] == original_items
    assert service._threads[child_id]["model"] == "model-a"
    assert service._threads[child_id]["regeneration"]["turnId"] == "turn-new"


def _active_regeneration_service(tmp_path):
    service = CodexRuntimeService(state_dir=tmp_path)
    service._threads["regen-child"] = {
        "threadId": "regen-child",
        "codexThreadId": "codex-child",
        "cwd": "/tmp/work",
        "regeneration": {
            "sourceThreadId": "jw-1",
            "messageId": "a1",
            "sourceTurnId": "source-turn",
            "turnId": "regen-turn",
        },
    }
    service._active_turns["regen-child"] = "regen-turn"
    service._loaded_codex_threads.add("codex-child")
    service._schedule_workspace_git_checkpoint = lambda *_args, **_kwargs: None
    return service


@pytest.mark.asyncio
async def test_stale_regeneration_cleanup_interrupts_then_deletes(
    tmp_path, monkeypatch
):
    service = _active_regeneration_service(tmp_path)
    calls = []
    interrupt_tasks = []

    class FakeClient:
        async def request(self, method, params, timeout=0):
            calls.append((method, params))
            if method == "turn/interrupt":

                async def complete_interrupted_turn():
                    await asyncio.sleep(0)
                    await service._handle_notification(
                        "turn/completed",
                        {
                            "threadId": "codex-child",
                            "turn": {
                                "id": "regen-turn",
                                "status": "interrupted",
                            },
                        },
                    )

                interrupt_tasks.append(asyncio.create_task(complete_interrupted_turn()))
                return {}
            if method == "thread/delete":
                assert "regen-child" in service._threads
                assert "regen-child" not in service._active_turns
                return {}
            raise AssertionError(method)

    async def ensure_client():
        return FakeClient()

    monkeypatch.setattr(service, "_ensure_client", ensure_client)

    result = await service.cleanup_regenerated_thread("regen-child", "regen-turn")

    assert [method for method, _ in calls] == ["turn/interrupt", "thread/delete"]
    assert result == {
        "threadId": "regen-child",
        "turnId": "regen-turn",
        "interrupted": True,
        "deleted": True,
        "cleanupConfirmed": True,
    }
    assert "regen-child" not in service._threads
    assert "codex-child" not in service._loaded_codex_threads
    await asyncio.gather(*interrupt_tasks)


@pytest.mark.asyncio
async def test_stale_regeneration_cleanup_failure_keeps_live_thread(
    tmp_path, monkeypatch
):
    from jw.codex_runtime.client import CodexRpcError

    service = _active_regeneration_service(tmp_path)
    calls = []

    class FakeClient:
        async def request(self, method, params, timeout=0):
            calls.append(method)
            raise CodexRpcError({"message": "interrupt rejected"})

    async def ensure_client():
        return FakeClient()

    monkeypatch.setattr(service, "_ensure_client", ensure_client)

    with pytest.raises(CodexRuntimeError, match="may still be running"):
        await service.cleanup_regenerated_thread("regen-child", "regen-turn")

    assert calls == ["turn/interrupt"]
    assert "regen-child" in service._threads
    assert service._active_turns["regen-child"] == "regen-turn"
    assert service._items.get("regen-child", []) == []


@pytest.mark.asyncio
async def test_stale_regeneration_delete_failure_is_not_reported_as_clean(
    tmp_path, monkeypatch
):
    service = _active_regeneration_service(tmp_path)
    calls = []
    interrupt_tasks = []

    class FakeClient:
        async def request(self, method, params, timeout=0):
            calls.append(method)
            if method == "turn/interrupt":
                interrupt_tasks.append(
                    asyncio.create_task(
                        service._handle_notification(
                            "turn/completed",
                            {
                                "threadId": "codex-child",
                                "turn": {
                                    "id": "regen-turn",
                                    "status": "interrupted",
                                },
                            },
                        )
                    )
                )
                return {}
            if method == "thread/delete":
                raise RuntimeError("thread delete failed")
            raise AssertionError(method)

    async def ensure_client():
        return FakeClient()

    monkeypatch.setattr(service, "_ensure_client", ensure_client)

    with pytest.raises(CodexRuntimeError, match="orphan conversation remains"):
        await service.cleanup_regenerated_thread("regen-child")

    assert calls == ["turn/interrupt", "thread/delete"]
    await asyncio.gather(*interrupt_tasks)
    assert "regen-child" in service._threads
    assert "regen-child" not in service._active_turns
    assert service._turn_status("regen-child", "regen-turn") == "interrupted"


@pytest.mark.asyncio
async def test_regenerate_message_rejects_unverified_turn_completion(tmp_path):
    service = CodexRuntimeService(state_dir=tmp_path)
    service._threads["jw-1"] = {
        "threadId": "jw-1",
        "codexThreadId": "codex-1",
        "cwd": "/tmp/work",
    }
    service._items["jw-1"] = [
        {
            "type": "userMessage",
            "id": "u1",
            "turnId": "turn-1",
            "content": [{"type": "text", "text": "summarize"}],
        },
        {
            "type": "agentMessage",
            "id": "a1",
            "turnId": "turn-1",
            "phase": "final_answer",
            "text": "summary",
        },
    ]

    with pytest.raises(CodexRuntimeError, match="verified successful"):
        await service.regenerate_message("jw-1", "a1")


@pytest.mark.asyncio
async def test_withdraw_message_rejects_unknown_message(tmp_path):
    service = CodexRuntimeService(state_dir=tmp_path)
    with pytest.raises(CodexRuntimeError):
        await service.withdraw_message("jw-1", "missing")


@pytest.mark.asyncio
async def test_start_turn_embeds_workspace_file_mentions_but_preserves_display_text(
    tmp_path, monkeypatch
):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "note.txt").write_text("file body", encoding="utf-8")
    service = CodexRuntimeService(state_dir=tmp_path / "state")
    record = {
        "threadId": "jw-1",
        "codexThreadId": "codex-1",
        "cwd": str(workspace),
        "model": None,
        "provider": None,
    }
    service._threads["jw-1"] = record
    requests = []

    class FakeClient:
        async def request(self, method, params, timeout=0):
            requests.append((method, params))
            if method == "turn/start":
                return {"turn": {"id": "turn-1"}}
            return {"thread": {"id": "codex-1"}}

    async def ensure_client():
        return FakeClient()

    async def ensure_thread(*args, **kwargs):
        return record

    monkeypatch.setattr(service, "_ensure_client", ensure_client)
    monkeypatch.setattr(service, "ensure_thread", ensure_thread)

    result = await service.start_turn(
        "jw-1", "联网 read @note.txt", str(workspace), None, None
    )

    turn_start = next(params for method, params in requests if method == "turn/start")
    sent_text = turn_start["input"][0]["text"]
    assert "联网 read @note.txt" in sent_text
    assert "## Referenced Files" in sent_text
    assert "file body" in sent_text
    assert turn_start["sandboxPolicy"]["networkAccess"] is True
    assert result["mentionWarnings"] == []
    assert record["turnInputs"] == {"turn-1": "联网 read @note.txt"}


@pytest.mark.asyncio
async def test_turn_start_includes_model_provider_for_custom_models(
    tmp_path, monkeypatch
):
    service = CodexRuntimeService(state_dir=tmp_path)
    record = {
        "threadId": "jw-1",
        "codexThreadId": "codex-1",
        "cwd": "/tmp/work",
        "model": "auto/claude-opus-5-5",
        "provider": "custom-openai",
    }
    service._threads["jw-1"] = record
    requests = []

    class FakeClient:
        async def request(self, method, params, timeout=0):
            requests.append((method, params))
            if method == "turn/start":
                return {"turn": {"id": "turn-1"}}
            return {"thread": {"id": "codex-1"}}

    async def ensure_client():
        return FakeClient()

    async def ensure_thread(*args, **kwargs):
        return record

    monkeypatch.setattr(service, "_ensure_client", ensure_client)
    monkeypatch.setattr(service, "ensure_thread", ensure_thread)
    monkeypatch.setattr(
        "jw.codex_runtime.service.resolve_file_mentions",
        lambda text, cwd: (text, text, []),
    )
    monkeypatch.setattr(
        "jw.codex_runtime.service._update_research_question",
        lambda *_args, **_kwargs: None,
    )

    await service.start_turn(
        "jw-1", "hello", "/tmp/work", "auto/claude-opus-5-5", "custom-openai"
    )

    turn_start = next(params for method, params in requests if method == "turn/start")
    assert turn_start["model"] == "auto/claude-opus-5-5"
    assert turn_start["modelProvider"] == "custom"


@pytest.mark.asyncio
async def test_turn_start_replaces_missing_loaded_codex_thread(tmp_path, monkeypatch):
    from jw.codex_runtime.client import CodexRpcError
    from jw.codex_runtime.research_control import session_state
    from jw.config import JWConfig

    workspace = tmp_path / "workspace"
    workspace.mkdir()
    state_dir = tmp_path / "runtime"
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(state_dir))
    config = JWConfig(
        provider="custom-openai",
        model="devin/swe-2-1",
        custom_openai_base_url="https://models.example/v1",
        custom_openai_api_key="test-key",
        custom_openai_revision="test-revision",
    )
    monkeypatch.setattr("jw.config.get_effective_config", lambda: config)
    service = CodexRuntimeService(state_dir=state_dir)
    service.process.account_revision = config.custom_openai_revision
    record = {
        "threadId": "jw-1",
        "codexThreadId": "codex-old",
        "cwd": str(workspace),
        "model": config.model,
        "provider": config.provider,
    }
    service._threads["jw-1"] = record
    service._loaded_codex_threads.add("codex-old")
    requests = []

    class FakeClient:
        async def request(self, method, params, timeout=0):
            if method == "thread/resume":
                requests.append((method, dict(params)))
                raise CodexRpcError({"message": "thread not found: codex-old"})
            if method == "thread/start":
                return {
                    "thread": {"id": "codex-new"},
                    "modelProvider": params["modelProvider"],
                }
            if method == "turn/start":
                requests.append((method, dict(params)))
                if params["threadId"] == "codex-old":
                    raise CodexRpcError({"message": "thread not found: codex-old"})
                return {"turn": {"id": "turn-1"}}
            raise AssertionError(method)

    async def ensure_client():
        return FakeClient()

    monkeypatch.setattr(service, "_ensure_client", ensure_client)
    monkeypatch.setattr(
        "jw.codex_runtime.service.resolve_file_mentions",
        lambda text, cwd: (text, text, []),
    )
    monkeypatch.setattr(
        "jw.codex_runtime.service._update_research_question",
        lambda *_args, **_kwargs: None,
    )

    result = await service.start_turn(
        "jw-1", "hello", str(workspace), config.model, config.provider
    )

    assert not session_state(workspace, "codex-old")
    assert session_state(workspace, "codex-new")["thread_id"] == "jw-1"
    assert result["codexThreadId"] == "codex-new"
    assert record["codexThreadId"] == "codex-new"
    turn_starts = [params for method, params in requests if method == "turn/start"]
    assert [params["threadId"] for params in turn_starts] == [
        "codex-old",
        "codex-new",
    ]


def test_network_access_detection_is_explicit_and_honors_opt_out():
    from jw.codex_runtime.service import _user_requested_network_access

    assert _user_requested_network_access("请联网寻找公开数据并下载原件")
    assert _user_requested_network_access("download https://example.org/data.csv")
    assert not _user_requested_network_access("请不要联网，使用本地文件")
    assert not _user_requested_network_access("整理这个本地 CSV 文件")


@pytest.mark.asyncio
async def test_goal_command_sets_pauses_resumes_and_clears_goal(tmp_path, monkeypatch):
    service = CodexRuntimeService(state_dir=tmp_path)
    record = {"threadId": "jw-1", "codexThreadId": "codex-1", "cwd": "/tmp/work"}
    service._threads["jw-1"] = record
    calls = []

    class FakeClient:
        async def request(self, method, params, timeout=0):
            calls.append((method, params))
            if method == "thread/goal/set":
                return {
                    "goal": {
                        "threadId": "codex-1",
                        "objective": params.get("objective") or "goal",
                        "status": params.get("status") or "active",
                        "tokensUsed": 0,
                        "timeUsedSeconds": 0,
                        "createdAt": 1,
                        "updatedAt": 1,
                    }
                }
            if method == "thread/goal/clear":
                return {"cleared": True}
            return {"goal": None}

    async def ensure_client():
        return FakeClient()

    async def ensure_thread(*args, **kwargs):
        return record

    monkeypatch.setattr(service, "_ensure_client", ensure_client)
    monkeypatch.setattr(service, "ensure_thread", ensure_thread)

    result = await service.goal_command("jw-1", "set", "finish the audit")
    assert result["goal"]["objective"] == "finish the audit"
    assert record["goal"]["status"] == "active"
    assert calls[-1][1]["origin"] == "user"

    result = await service.goal_command("jw-1", "pause")
    assert result["goal"]["status"] == "paused"

    result = await service.goal_command("jw-1", "resume")
    assert result["goal"]["status"] == "active"

    result = await service.goal_command("jw-1", "clear")
    assert result["cleared"] is True
    assert "goal" not in record


@pytest.mark.asyncio
async def test_read_info_formats_usage_mcp_skills_and_memory(tmp_path, monkeypatch):
    service = CodexRuntimeService(state_dir=tmp_path)

    class FakeClient:
        async def request(self, method, params, timeout=0):
            if method == "account/rateLimits/read":
                return {
                    "rateLimits": {
                        "planType": "pro",
                        "primary": {
                            "usedPercent": 12,
                            "windowDurationMins": 300,
                            "resetsAt": 1798173262,
                        },
                    }
                }
            if method == "account/usage/read":
                return {
                    "summary": {
                        "lifetimeTokens": 1234,
                        "peakDailyTokens": 500,
                        "currentStreakDays": 2,
                        "longestStreakDays": 9,
                    },
                    "dailyUsageBuckets": [],
                }
            if method == "mcpServerStatus/list":
                return {
                    "data": [
                        {
                            "name": "server",
                            "authStatus": "ok",
                            "tools": {"a": {}},
                            "resources": [],
                        }
                    ]
                }
            if method == "skills/list":
                return {
                    "data": [
                        {"skills": [{"name": "pdf", "scope": "user", "enabled": True}]}
                    ]
                }
            if method == "memory/status":
                return {"v2Ready": True, "v2ConsolidatedThreads": 3}
            raise AssertionError(method)

    async def ensure_client():
        return FakeClient()

    monkeypatch.setattr(service, "_ensure_client", ensure_client)

    usage = await service.read_info("usage")
    assert "当前窗口已用 12%" in usage["text"]
    assert "累计 tokens：1,234" in usage["text"]

    mcp = await service.read_info("mcp")
    assert "server" in mcp["text"]
    assert "tools: 1" in mcp["text"]

    skills = await service.read_info("skills")
    assert "pdf" in skills["text"]

    memory = await service.read_info("memory")
    assert "True" in memory["text"]
    assert "3" in memory["text"]


def test_publish_collab_child_items_tracks_multiple_receivers_independently(tmp_path):
    service = CodexRuntimeService(state_dir=tmp_path)
    service._threads["jw-1"] = {"threadId": "jw-1", "codexThreadId": "codex-1"}
    service._items["jw-1"] = [
        {
            "type": "collabAgentToolCall",
            "id": "wait-1",
            "tool": "wait",
            "receiverThreadIds": ["child-a", "child-b"],
        }
    ]

    assert service._publish_collab_child_items(
        "jw-1", "wait-1", "child-a", [{"type": "agentMessage", "id": "a", "text": "A"}]
    )
    assert service._publish_collab_child_items(
        "jw-1", "wait-1", "child-b", [{"type": "agentMessage", "id": "b", "text": "B"}]
    )

    parent = service._items["jw-1"][0]
    assert parent["childItemsByThreadId"]["child-a"][0]["text"] == "A"
    assert parent["childItemsByThreadId"]["child-b"][0]["text"] == "B"
    assert "childItems" not in parent
    assert [event["type"] for event in service._events["jw-1"]].count(
        "item.childUpdated"
    ) == 2


def test_native_agent_name_and_rollout_model_call_count(tmp_path):
    rollout = tmp_path / "rollout.jsonl"
    rollout.write_text(
        '{"type":"session_meta","payload":{}}\n'
        '{"type":"token_usage_record","response_id":"r1"}\n'
        '{"type":"event_msg","payload":{}}\n'
        '{"type": "token_usage_record", "response_id":"r2"}\n',
        encoding="utf-8",
    )

    assert (
        CodexRuntimeService._native_agent_name(
            "JINWU_SPECIALIST:solar-planner\ndo work"
        )
        == "solar-planner"
    )
    assert CodexRuntimeService._native_agent_name("ordinary prompt") == ""
    assert CodexRuntimeService._count_rollout_model_calls(str(rollout)) == 2


@pytest.mark.asyncio
async def test_collab_hydration_interrupts_child_at_native_model_call_limit(
    tmp_path, monkeypatch
):
    state_dir = tmp_path / "state"
    service = CodexRuntimeService(state_dir=state_dir)
    codex_home = state_dir / "codex-home"
    codex_home.mkdir(parents=True)
    (codex_home / "jw-agents.json").write_text(
        json.dumps({"roles": {"solar-planner": {"modelCallLimit": 1}}}),
        encoding="utf-8",
    )
    rollout = tmp_path / "child-rollout.jsonl"
    rollout.write_text(
        '{"type":"token_usage_record","response_id":"r1"}\n'
        '{"type":"token_usage_record","response_id":"r2"}\n',
        encoding="utf-8",
    )
    service._threads["jw-1"] = {"threadId": "jw-1", "codexThreadId": "codex-1"}
    service._items["jw-1"] = [
        {
            "type": "collabAgentToolCall",
            "id": "spawn-1",
            "tool": "spawnAgent",
            "receiverThreadIds": ["child-1"],
            "prompt": "JINWU_SPECIALIST:solar-planner\nwork",
        }
    ]

    class FakeClient:
        def __init__(self):
            self.interrupted = False
            self.interrupts = []

        async def request(self, method, params, timeout=0):
            if method == "thread/resume":
                return {}
            if method == "thread/read":
                return {"thread": {"id": params["threadId"], "path": str(rollout)}}
            if method == "thread/items/list":
                return {
                    "data": [
                        {
                            "turnId": "child-turn-1",
                            "item": {
                                "type": "reasoning",
                                "id": "r1",
                                "summary": ["working"],
                            },
                        }
                    ]
                }
            if method == "thread/turns/list":
                return {
                    "data": [
                        {
                            "id": "child-turn-1",
                            "status": "interrupted"
                            if self.interrupted
                            else "inProgress",
                        }
                    ]
                }
            if method == "turn/interrupt":
                self.interrupted = True
                self.interrupts.append(params)
                return {}
            raise AssertionError(method)

    fake = FakeClient()

    async def ensure_client():
        return fake

    monkeypatch.setattr(service, "_ensure_client", ensure_client)

    await service._hydrate_collab_child("jw-1", "spawn-1", "child-1")

    assert fake.interrupts == [{"threadId": "child-1", "turnId": "child-turn-1"}]
    event = next(
        event
        for event in service._events["jw-1"]
        if event["type"] == "item.childModelCallLimit"
    )
    assert event["modelCalls"] == 2
    assert event["modelCallLimit"] == 1


@pytest.mark.asyncio
async def test_token_usage_notification_updates_snapshot_and_persists(tmp_path):
    service = CodexRuntimeService(state_dir=tmp_path)
    service._threads["jw-1"] = {
        "threadId": "jw-1",
        "codexThreadId": "codex-1",
        "cwd": "/tmp/work",
        "createdAt": 1,
    }
    usage = {
        "total": {
            "totalTokens": 18400,
            "inputTokens": 15200,
            "cachedInputTokens": 9000,
            "cacheWriteInputTokens": 0,
            "outputTokens": 3200,
            "reasoningOutputTokens": 600,
        },
        "last": {
            "totalTokens": 6400,
            "inputTokens": 5100,
            "cachedInputTokens": 3000,
            "cacheWriteInputTokens": 0,
            "outputTokens": 1300,
            "reasoningOutputTokens": 200,
        },
        "modelContextWindow": 200000,
    }

    await service._handle_notification(
        "thread/tokenUsage/updated",
        {"threadId": "codex-1", "turnId": "t1", "tokenUsage": usage},
    )

    snapshot = service.snapshot("jw-1")
    assert snapshot["tokenUsage"] == usage
    assert snapshot["events"][-1]["type"] == "thread.tokenUsage"
    assert snapshot["events"][-1]["tokenUsage"] == usage

    reloaded = CodexRuntimeService(state_dir=tmp_path)
    assert reloaded.snapshot("jw-1")["tokenUsage"] == usage

    await reloaded.delete_thread("jw-1")
    assert reloaded.snapshot("jw-1")["tokenUsage"] is None
