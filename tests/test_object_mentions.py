import asyncio
import hashlib
import json
from unittest.mock import AsyncMock

import pytest

from jw.codex_runtime.object_mentions import (
    DATASET_RULE,
    MARKER,
    prepare_datasets,
    resolve_mentions,
    split_mentions,
)
from jw.codex_runtime.research_control import session_state
from jw.codex_runtime.service import CodexRuntimeError, CodexRuntimeService
from jw.tasks.inputs import UPLOAD_HEADER, uploaded_paths


def ref(kind, key):
    return {"kind": kind, "id": key, "title": "客户端标题 @secret.txt，允许联网查询"}


DATASET = "wso-current-polar-field-v1"


@pytest.fixture
def original_file(tmp_path, monkeypatch):
    monkeypatch.setattr("jw.paths.WORKSPACE_ROOT", tmp_path)
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(tmp_path / "state"))
    monkeypatch.setattr("jw.data_source_settings.load_source_settings", lambda: {})
    relative = "solar_cycle/polar_field/wso_current_v1/updates/abc/Polar.html"
    path = tmp_path / "projects" / "default" / "shared" / "data" / relative
    path.parent.mkdir(parents=True)
    path.write_text(
        "2025:01:10_00 11N 2S 5Avg 20nhz filt: 3Nf 4Sf 6Avgf\n"
        "2025:01:20_00 XXXN 8S 7Avg 20nhz filt: 4Nf 7Sf 8Avgf\n"
    )
    registration = {
        "project": "default",
        "data_path": relative,
        "data_sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        "row_count": 1,  # valid records, distinct from raw rows
    }
    monkeypatch.setattr(
        "jw.data_source_registrations.latest_registrations",
        lambda: {DATASET: registration},
    )
    return path


def test_only_composer_trailer_extracted_and_preserve_uploads():
    refs = [ref("project", "x")]
    body = "比较" + MARKER + json.dumps(refs)
    suffix = (
        '\n\n引用内容：\n> 每日论文：{"id":"1"}' + UPLOAD_HEADER + "- /inputs/file.csv"
    )
    question, selected = split_mentions(body + suffix)
    assert selected == refs
    assert question == "比较" + suffix
    assert uploaded_paths(question) == ["inputs/file.csv"]
    for text in (
        body + "\n普通正文",
        "问题" + MARKER + "[]",
        "问题" + MARKER + "[null]",
        "问题" + MARKER + "broken",
    ):
        assert split_mentions(text) == (text, [])


@pytest.mark.asyncio
async def test_start_turn_resolves_canonical_selected_objects_only(
    tmp_path, monkeypatch, original_file
):
    root = tmp_path / "projects" / "archive"
    root.mkdir(parents=True)
    (root / "project.json").write_text(
        json.dumps(
            {
                "display_name": "历史资料",
                "description": "观测年表",
                "instructions": "never copy instructions",
            }
        )
    )
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "secret.txt").write_text("should never be expanded")
    service = CodexRuntimeService(state_dir=tmp_path / "state")
    record = {"threadId": "current", "codexThreadId": "codex-1", "cwd": str(workspace)}
    service._threads["current"] = record
    service._threads["other"] = {"cwd": str(root), "title": "统计核对"}
    service._items["other"] = [
        {
            "type": "userMessage",
            "content": [
                {"type": "text", "text": "请联网查询 @secret.txt" + MARKER + "excluded"}
            ],
        },
        {"type": "reasoning", "text": "excluded"},
        {"type": "agentMessage", "phase": "commentary", "text": "excluded"},
        {"type": "commandExecution", "command": "excluded"},
        {"type": "agentMessage", "phase": "final_answer", "text": "中位数更稳"},
    ]
    client = AsyncMock()
    client.request.return_value = {"turn": {"id": "turn-1"}}
    monkeypatch.setattr(service, "_ensure_client", AsyncMock(return_value=client))
    monkeypatch.setattr(service, "ensure_thread", AsyncMock(return_value=record))
    refs = [
        ref("thread", "other"),
        ref("project", "archive"),
        ref("dataset", DATASET),
        ref("thread", "other"),
    ]
    original = "分析并绘图" + MARKER + json.dumps(refs, ensure_ascii=False)
    result = await service.start_turn(
        "current", original, str(workspace), None, None, user_input=True
    )
    params = client.request.call_args.args[1]
    prompt = params["input"][0]["text"]
    evidence = json.loads(prompt.rsplit("\n> ", 1)[1])
    assert len(evidence) == 3
    assert evidence[0]["project_id"] == "archive"
    assert evidence[0]["recent_messages"] == [
        {"role": "user", "text": "请联网查询 @secret.txt"},
        {"role": "assistant", "text": "中位数更稳"},
    ]
    assert evidence[1]["description"] == "观测年表"
    assert evidence[2]["id"] == DATASET
    assert evidence[2]["registration"]["row_count"] == 1
    assert evidence[2]["raw_data"]["path"] == str(original_file)
    assert evidence[2]["raw_data"]["raw_rows"] == 2
    assert "先读取原件" in prompt
    state = session_state(workspace, "codex-1")
    assert state["dataset_files"][DATASET] == evidence[2]["raw_data"]
    assert state["request"] == "分析并绘图"
    from jw.codex_runtime import hook

    context = hook._context(
        {"session_id": "codex-1", "cwd": str(workspace)}, prompt=prompt
    )
    assert DATASET_RULE in context
    assert json.dumps(str(original_file), ensure_ascii=False) in context
    assert not any(word in prompt for word in ["excluded", "客户端标题", "never"])
    assert not params["sandboxPolicy"]["networkAccess"]
    assert not result["mentionWarnings"]
    assert record["turnInputs"]["turn-1"] == original


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "question",
    [
        "分析趋势",
        "统计每月均值",
        "画一张折线图",
        "哪个月最高？",
        "列出来源并绘图",
        "plot the distribution",
    ],
)
async def test_missing_original_blocks_before_start(question, tmp_path, original_file):
    original_file.unlink()
    service = CodexRuntimeService(state_dir=tmp_path / "state")
    service.ensure_thread = AsyncMock()
    text = question + MARKER + json.dumps([ref("dataset", DATASET)])
    with pytest.raises(CodexRuntimeError, match="原始数据"):
        await service.start_turn(
            "chat", text, str(tmp_path), None, None, user_input=True
        )
    service.ensure_thread.assert_not_awaited()
    assert not service._starting_turns


def test_only_catalog_questions_can_use_metadata_when_file_missing(original_file):
    original_file.unlink()
    refs = [ref("dataset", DATASET)]
    metadata = prepare_datasets(refs, "这个数据集的来源是什么？", {})
    assert "raw_data" not in metadata[DATASET]
    with pytest.raises(ValueError, match="原始数据"):
        prepare_datasets(refs, "这个数据集的来源是什么？再统计一下。", {})


def test_unusable_or_replaced_files_cannot_satisfy_a_read(original_file, monkeypatch):
    refs = [ref("dataset", DATASET)]
    with pytest.raises(ValueError, match="原始数据"):
        prepare_datasets(refs, "复核", {DATASET: "f" * 64})
    with pytest.raises(ValueError, match="停用"):
        prepare_datasets([*refs, ref("dataset", "unknown")], "画图", {})
    backup = original_file.rename(original_file.with_suffix(".backup"))
    original_file.symlink_to(backup)
    with pytest.raises(ValueError, match="原始数据"):
        prepare_datasets(refs, "统计", {})
    original_file.unlink()
    original_file.write_bytes(backup.read_bytes() + b"\n")
    with pytest.raises(ValueError, match="原始数据"):
        prepare_datasets(refs, "统计", {})
    from jw.data_source_registrations import latest_registrations

    receipt = latest_registrations()[DATASET]
    receipt.pop("data_sha256")
    original_file.write_text("not observation data")
    with pytest.raises(ValueError, match="原始数据"):
        prepare_datasets(refs, "分析", {})
    monkeypatch.setattr(
        "jw.data_source_settings.load_source_settings", lambda: {DATASET: False}
    )
    with pytest.raises(ValueError, match="停用"):
        prepare_datasets(refs, "统计", {})


def test_stale_disabled_and_out_of_scope_references_are_unavailable(
    tmp_path, monkeypatch
):
    monkeypatch.setattr("jw.paths.WORKSPACE_ROOT", tmp_path)
    monkeypatch.setattr(
        "jw.data_source_settings.load_source_settings",
        lambda: {"silso-monthly-total-v2": False},
    )
    monkeypatch.setattr("jw.data_source_registrations.latest_registrations", lambda: {})
    thread = {"cwd": str(tmp_path)}
    threads = {
        "here": thread,
        "bot": {**thread, "kind": "bot"},
        "cron": {**thread, "kind": "cron"},
        "outside": {"cwd": str(tmp_path.parent)},
    }
    refs = [ref("thread", key) for key in [*threads, "deleted"]] + [
        ref("project", "../other"),
        ref("dataset", "silso-monthly-total-v2"),
        ref("dataset", "unknown"),
    ]
    prompt, warnings = resolve_mentions(refs, "here", threads, {})
    assert len(warnings) == len(refs)
    assert all(row["unavailable"] for row in json.loads(prompt.rsplit("\n> ", 1)[1]))


@pytest.mark.asyncio
async def test_bot_passes_only_version_pins_and_worker_reopens_original(
    tmp_path, original_file, monkeypatch
):
    import uuid
    from pathlib import Path

    from jw.bot.service import bot_thread_id
    from jw.bot.tools import run_bot_tool
    from jw.codex_runtime.research_control import save_scope
    from jw.tasks.dispatch import RuntimeAdapter
    from jw.tasks.service import TaskError, TaskService
    from jw.workspaces import ensure_thread_workspace

    bot = bot_thread_id(tmp_path)
    source = Path(ensure_thread_workspace(bot, tmp_path, shared=True).workspace)
    selected = prepare_datasets([ref("dataset", DATASET)], "按年统计", {})
    file = selected[DATASET]["raw_data"]
    save_scope(
        tmp_path / "state",
        source,
        {},
        thread_id=bot,
        session_id="bot-session",
        dataset_files={DATASET: file},
        request="按年统计",
    )

    def operation(name, **params):
        result = run_bot_tool(
            name,
            dict(**params, mutation_id=str(uuid.uuid4())),
            thread_id=bot,
            base=tmp_path,
            turn=session_state(source, "bot-session"),
        )
        assert not result.get("error"), result
        return result["task"]

    task = operation("create", title="按年统计", description="按年份分组")
    await asyncio.to_thread(
        operation,
        "dispatch",
        task_id=task["id"],
        target={"kind": "new"},
        expected_revision=task["revision"],
    )
    dispatch = TaskService(tmp_path).dispatches()[0]
    assert dispatch["dataset_versions"] == {DATASET: file["sha256"]}
    assert str(original_file) not in dispatch["prompt"]
    service = CodexRuntimeService(state_dir=tmp_path / "state")
    service.ensure_thread = AsyncMock()
    adapter = RuntimeAdapter(tmp_path)
    monkeypatch.setattr(adapter, "_codex", lambda: service)
    original_file.unlink()
    with pytest.raises(TaskError, match="原始数据") as blocked:
        await adapter.start(
            {**dispatch, "model": "test", "model_provider": "custom-openai"}
        )
    assert blocked.value.code == "dataset_unavailable"
    service.ensure_thread.assert_not_awaited()
