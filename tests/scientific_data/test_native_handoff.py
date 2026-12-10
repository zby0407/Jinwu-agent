import json

import pytest

from jw.scientific_data.handoff import persist_native_reply, read_reply


def _transcript(path, messages):
    path.write_text(
        "\n".join(
            json.dumps({"type": "response_item", "payload": message})
            for message in messages
        ),
        encoding="utf-8",
    )
    return str(path)


def _message(text, *, role="assistant", phase="final_answer", message_id="final-1"):
    return {
        "type": "message",
        "role": role,
        "phase": phase,
        "id": message_id,
        "content": [{"type": "output_text", "text": text}],
    }


def test_native_scientific_stop_persists_exact_final_and_association(
    tmp_path, monkeypatch
):
    from jw.codex_runtime import hook

    monkeypatch.setattr(hook, "_checkpoint_native_producer", lambda payload: None)
    monkeypatch.setattr(hook, "_launch_memory_worker", lambda *args, **kwargs: None)
    raw = '  # 原始报告\n\n{"rows": 3, "missing": 2}\n'
    transcript = _transcript(
        tmp_path / "rollout.jsonl",
        [
            _message("request", role="user"),
            _message("working", phase="commentary"),
            _message(raw),
        ],
    )
    payload = {
        "hook_event_name": "SubagentStop",
        "agent_type": "scientific-data",
        "agent_id": "child/unsafe",
        "session_id": "parent-session",
        "tool_call_id": "spawn-1",
        "cwd": str(tmp_path),
        "agent_transcript_path": transcript,
    }
    assert hook._handle(payload) == {}
    receipts = list((tmp_path / "scientific_data/handoffs").glob("*.json"))
    assert len(receipts) == 1
    before = receipts[0].read_bytes()
    receipt, text = read_reply(tmp_path, str(receipts[0]))
    assert text == raw
    assert receipt["tool_call_id"] == "spawn-1"
    assert receipt["message_id"] == "final-1"
    assert receipt["codex_native"] == {
        "agent_id": "child/unsafe",
        "session_id": "parent-session",
    }
    assert hook._handle(payload) == {}
    assert receipts[0].read_bytes() == before
    assert len(list(receipts[0].parent.glob("*.json"))) == 1


def test_native_hook_final_text_works_without_transcript(tmp_path):
    raw = "[TOOL ERROR] retrieval failed\n"
    result = persist_native_reply(
        {
            "agent_type": "scientific-data",
            "agent_id": "../child",
            "cwd": str(tmp_path),
            "last_assistant_message": raw,
        }
    )
    receipt = json.loads(result.content)
    assert receipt["tool_call_id"] == "../child"
    assert receipt["status"] == "error"
    assert receipt["message_id"] is None
    assert read_reply(tmp_path, receipt["receipt_path"])[1] == raw
    assert (tmp_path / receipt["receipt_path"]).parent == (
        tmp_path / "scientific_data/handoffs"
    )


@pytest.mark.parametrize(
    "overrides",
    [
        {"agent_type": "research-agent"},
        {"agent_id": ""},
        {"last_assistant_message": ""},
    ],
)
def test_native_handoff_requires_scientific_identity_and_available_text(
    tmp_path, overrides
):
    payload = {
        "agent_type": "scientific-data",
        "agent_id": "child",
        "cwd": str(tmp_path),
        "last_assistant_message": "genuine report",
        **overrides,
    }
    assert persist_native_reply(payload) is None
    assert not (tmp_path / "scientific_data/handoffs").exists()


def test_native_handoff_ignores_commentary_and_previous_turn_final(tmp_path):
    transcript = _transcript(
        tmp_path / "rollout.jsonl",
        [
            _message("older final"),
            _message("new request", role="user"),
            _message("still working", phase="commentary"),
        ],
    )
    assert (
        persist_native_reply(
            {
                "agent_type": "scientific-data",
                "agent_id": "child",
                "cwd": str(tmp_path),
                "transcript_path": transcript,
            }
        )
        is None
    )
    assert not (tmp_path / "scientific_data/handoffs").exists()
