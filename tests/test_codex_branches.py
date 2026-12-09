import copy

import pytest
from starlette.applications import Starlette
from starlette.testclient import TestClient

from jw.codex_runtime.service import CodexRuntimeError, CodexRuntimeService
from jw.langgraph_dev import codex_api


def conversation(service, thread_id, prompt="original", answer="answer", prefix=None):
    service._threads[thread_id] = {
        "threadId": thread_id,
        "codexThreadId": f"codex-{thread_id}",
        "cwd": "/tmp/work",
        "createdAt": 1,
        "completedTurns": {f"turn-{thread_id}": "completed"},
    }
    service._items[thread_id] = list(prefix or []) + [
        {
            "type": "userMessage",
            "id": f"u-{thread_id}",
            "turnId": f"turn-{thread_id}",
            "content": [{"type": "text", "text": prompt}],
        },
        {
            "type": "agentMessage",
            "id": f"a-{thread_id}",
            "turnId": f"turn-{thread_id}",
            "text": answer,
            "phase": "final_answer",
        },
    ]
    service._messages[thread_id] = [
        {"id": f"u-{thread_id}", "type": "human", "content": prompt},
        {"id": f"a-{thread_id}", "type": "ai", "content": answer},
    ]


def test_branches_recover_existing_regeneration_and_persist(tmp_path):
    service = CodexRuntimeService(state_dir=tmp_path)
    conversation(service, "original")
    conversation(service, "regenerated", answer="new answer")
    conversation(service, "unrelated")
    service._threads["regenerated"]["regeneration"] = {
        "sourceThreadId": "original",
        "messageId": "a-original",
        "sourceTurnId": "turn-original",
        "turnId": "turn-regenerated",
    }
    service._save_state()
    restored = CodexRuntimeService(state_dir=tmp_path)
    snapshot = restored.snapshot("regenerated")
    assert snapshot["rootThreadId"] == "original"
    assert snapshot["messageBranches"] == [
        {
            "messageId": "a-regenerated",
            "branch": "regenerated",
            "branchOptions": ["original", "regenerated"],
        }
    ]
    assert (
        restored.select_branch("regenerated", "original")["snapshot"]["messages"][-1][
            "content"
        ]
        == "answer"
    )
    with pytest.raises(CodexRuntimeError, match="Unknown branch"):
        restored.select_branch("regenerated", "unrelated")
    restored._active_turns["regenerated"] = "running"
    with pytest.raises(CodexRuntimeError, match="active turn"):
        restored.select_branch("regenerated", "original")


@pytest.mark.asyncio
async def test_edit_forks_before_turn_and_preserves_original_followups(
    tmp_path, monkeypatch
):
    service = CodexRuntimeService(state_dir=tmp_path)
    conversation(service, "original")
    service._items["original"].extend(
        [
            {
                "type": "userMessage",
                "id": "later-user",
                "turnId": "later",
                "content": [{"type": "text", "text": "follow up"}],
            },
            {
                "type": "agentMessage",
                "id": "later-answer",
                "turnId": "later",
                "text": "later answer",
            },
        ]
    )
    original = copy.deepcopy(service._items["original"])
    calls = []

    async def ensure(thread_id, cwd, model, provider):
        service._threads[thread_id] = {"codexThreadId": f"native-{thread_id}"}
        return service._threads[thread_id]

    async def start(thread_id, text, cwd, model, provider, approval_mode):
        calls.append((thread_id, text, cwd))
        conversation(service, thread_id, prompt=text, answer="edited answer")
        return {"turnId": "edited-turn"}

    monkeypatch.setattr(service, "ensure_thread", ensure)

    async def start_with_metadata(*args):
        relation = service._threads[args[0]]["branch"]
        result = await start(*args)
        service._threads[args[0]]["branch"] = relation
        return result

    monkeypatch.setattr(service, "start_turn", start_with_metadata)
    result = await service.edit_message(
        "original", "u-original", "edited", "/tmp/work", None, None
    )
    child_id = result["threadId"]
    assert calls == [(child_id, "edited", "/tmp/work")]
    assert service._items["original"] == original
    metadata = service.snapshot(child_id)["messageBranches"]
    assert metadata == [
        {
            "messageId": f"u-{child_id}",
            "branch": child_id,
            "branchOptions": ["original", child_id],
        }
    ]
    service._save_state()
    restored = CodexRuntimeService(state_dir=tmp_path)
    assert restored.select_branch(child_id, "original")["snapshot"]["items"] == original
    with pytest.raises(CodexRuntimeError, match="workspace"):
        await restored.edit_message(
            "original", "u-original", "changed", "/tmp/other", None, None
        )


def test_branch_http_routes_and_unrelated_selection(tmp_path, monkeypatch):
    service = CodexRuntimeService(state_dir=tmp_path)
    conversation(service, "original")
    conversation(service, "other")
    monkeypatch.setattr(codex_api, "codex_runtime_service", lambda: service)
    client = TestClient(Starlette(routes=codex_api.CODEX_ROUTES))
    response = client.get("/api/codex/branches", params={"threadId": "original"})
    assert response.status_code == 200
    assert response.json()["rootThreadId"] == "original"
    selected = client.post(
        "/api/codex/branches/select",
        json={"threadId": "original", "branchId": "original"},
    )
    assert selected.json()["snapshot"]["messages"][-1]["content"] == "answer"
    rejected = client.post(
        "/api/codex/branches/select", json={"threadId": "original", "branchId": "other"}
    )
    assert rejected.status_code == 400


@pytest.mark.asyncio
async def test_edit_later_turn_uses_native_fork_and_keeps_previous_context(
    tmp_path, monkeypatch
):
    service = CodexRuntimeService(state_dir=tmp_path)
    conversation(service, "original")
    prefix = copy.deepcopy(service._items["original"])
    service._items["original"].extend(
        [
            {
                "id": "u2",
                "type": "userMessage",
                "turnId": "turn-2",
                "content": [{"type": "text", "text": "later"}],
            },
            {
                "id": "a2",
                "type": "agentMessage",
                "turnId": "turn-2",
                "text": "later answer",
            },
        ]
    )
    original = copy.deepcopy(service._items["original"])
    calls = []

    class Client:
        async def request(self, method, params, **kwargs):
            calls.append((method, params))
            return {"thread": {"id": "forked-native"}}

    async def client():
        return Client()

    async def ensure(*args):
        return service._threads[args[0]]

    async def start(thread_id, text, *args):
        assert service._items[thread_id] == prefix
        assert text == "changed later turn"
        return {"turnId": "edited"}

    monkeypatch.setattr(service, "_ensure_client", client)
    monkeypatch.setattr(service, "ensure_thread", ensure)
    monkeypatch.setattr(service, "start_turn", start)
    result = await service.edit_message(
        "original", "u2", "changed later turn", "/tmp/work", None, None
    )
    assert calls == [
        ("thread/fork", {"threadId": "codex-original", "lastTurnId": "turn-original"})
    ]
    assert service._items["original"] == original
    assert service._threads[result["threadId"]]["branch"]["sourceTurnId"] == "turn-2"


@pytest.mark.asyncio
async def test_edit_preserves_branch_if_start_result_is_uncertain(
    tmp_path, monkeypatch
):
    service = CodexRuntimeService(state_dir=tmp_path)
    conversation(service, "original")

    async def ensure(thread_id, *args):
        return {"codexThreadId": f"codex-{thread_id}"}

    async def start(*args):
        raise ConnectionError("lost start response")

    monkeypatch.setattr(service, "ensure_thread", ensure)
    monkeypatch.setattr(service, "start_turn", start)
    with pytest.raises(ConnectionError):
        await service.edit_message(
            "original", "u-original", "edited", "/tmp/work", None, None
        )
    child = next(
        record for key, record in service._threads.items() if key != "original"
    )
    assert child["branch"]["startError"] == "ConnectionError"
    assert service._items["original"][-1]["text"] == "answer"
    if service._save_task:
        await service._save_task
    restored = CodexRuntimeService(state_dir=tmp_path)
    assert len(restored.branches("original")["branches"]) == 2


def test_nested_branch_excludes_versions_from_replaced_earlier_context(tmp_path):
    service = CodexRuntimeService(state_dir=tmp_path)
    conversation(service, "root")
    prefix = list(service._items["root"])
    conversation(service, "original-later", prefix=prefix)
    conversation(service, "regenerated-later", prefix=prefix)
    service._threads["regenerated-later"]["regeneration"] = {
        "sourceThreadId": "original-later",
        "messageId": "a-original-later",
    }
    conversation(service, "earlier-edit", prompt="earlier changed")
    service._threads["earlier-edit"]["branch"] = {
        "sourceThreadId": "regenerated-later",
        "messageId": "u-root",
        "kind": "edit",
    }
    metadata = service.branches("earlier-edit")["messageBranches"]
    assert metadata == [
        {
            "messageId": "u-earlier-edit",
            "branch": "earlier-edit",
            "branchOptions": ["regenerated-later", "earlier-edit"],
        }
    ]


def test_repeated_regeneration_groups_all_versions_on_current_answer(tmp_path):
    service = CodexRuntimeService(state_dir=tmp_path)
    for thread_id in ("original", "second", "third"):
        conversation(service, thread_id)
    service._threads["second"]["regeneration"] = {
        "sourceThreadId": "original",
        "messageId": "a-original",
    }
    service._threads["third"]["regeneration"] = {
        "sourceThreadId": "second",
        "messageId": "a-second",
    }
    assert service.branches("third")["messageBranches"] == [
        {
            "messageId": "a-third",
            "branch": "third",
            "branchOptions": ["original", "second", "third"],
        }
    ]
    assert service.branches("original")["messageBranches"] == [
        {
            "messageId": "a-original",
            "branch": "original",
            "branchOptions": ["original", "second", "third"],
        }
    ]
