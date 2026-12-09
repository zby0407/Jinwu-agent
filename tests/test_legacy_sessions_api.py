import json
import sqlite3
from pathlib import Path

from langchain_core.messages import AIMessage, HumanMessage
from langgraph.checkpoint.serde.jsonplus import JsonPlusSerializer
from starlette.applications import Starlette
from starlette.testclient import TestClient

from jw.http_api.legacy_sessions_api import LEGACY_SESSION_ROUTES
from jw.sessions import AGENT_NAME


def _app() -> Starlette:
    return Starlette(routes=LEGACY_SESSION_ROUTES)


def _create_database(path: Path) -> None:
    conn = sqlite3.connect(path)
    conn.executescript(
        """
        CREATE TABLE checkpoints (
            thread_id TEXT NOT NULL,
            checkpoint_ns TEXT NOT NULL DEFAULT '',
            checkpoint_id TEXT NOT NULL,
            parent_checkpoint_id TEXT,
            type TEXT,
            checkpoint BLOB,
            metadata TEXT,
            PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id)
        );
        CREATE TABLE writes (
            thread_id TEXT NOT NULL,
            checkpoint_ns TEXT NOT NULL DEFAULT '',
            checkpoint_id TEXT NOT NULL,
            task_id TEXT NOT NULL,
            idx INTEGER NOT NULL,
            channel TEXT NOT NULL,
            type TEXT NOT NULL,
            value BLOB,
            PRIMARY KEY (
                thread_id, checkpoint_ns, checkpoint_id, task_id, idx
            )
        );
        """
    )
    conn.commit()
    conn.close()


def _insert_checkpoint(
    path: Path,
    *,
    thread_id: str,
    checkpoint_id: str,
    parent_checkpoint_id: str | None,
    workspace: Path,
    messages: list,
    graph_id: str = AGENT_NAME,
    checkpoint_ns: str = "",
    corrupt: bool = False,
) -> None:
    checkpoint = {
        "v": 4,
        "id": checkpoint_id,
        "ts": "2026-12-09T10:00:00+00:00",
        "channel_values": {"messages": messages},
        "channel_versions": {},
        "versions_seen": {},
    }
    serde = JsonPlusSerializer()
    blob_type, blob = (
        ("json", b"not-json") if corrupt else serde.dumps_typed(checkpoint)
    )
    metadata = json.dumps(
        {
            "agent_name": AGENT_NAME,
            "graph_id": graph_id,
            "workspace_dir": str(workspace),
            "updated_at": "2026-12-09T10:00:00+00:00",
        }
    )
    conn = sqlite3.connect(path)
    conn.execute(
        """
        INSERT INTO checkpoints (
            thread_id, checkpoint_ns, checkpoint_id, parent_checkpoint_id,
            type, checkpoint, metadata
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (
            thread_id,
            checkpoint_ns,
            checkpoint_id,
            parent_checkpoint_id,
            blob_type,
            blob,
            metadata,
        ),
    )
    conn.commit()
    conn.close()


def test_history_state_preserves_branch_parent_and_reconstructs_selected_state(
    tmp_path: Path, monkeypatch
):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    db_path = data_dir / "sessions.db"
    _create_database(db_path)

    root = [HumanMessage(content="question", id="h1")]
    branch_a = [
        HumanMessage(content="question", id="h1"),
        AIMessage(content="A", id="a1"),
    ]
    branch_b = [
        HumanMessage(content="question", id="h1"),
        AIMessage(content="B", id="b1"),
    ]
    _insert_checkpoint(
        db_path,
        thread_id="thread-1",
        checkpoint_id="root",
        parent_checkpoint_id=None,
        workspace=workspace,
        messages=root,
    )
    _insert_checkpoint(
        db_path,
        thread_id="thread-1",
        checkpoint_id="branch-a",
        parent_checkpoint_id="root",
        workspace=workspace,
        messages=branch_a,
    )
    _insert_checkpoint(
        db_path,
        thread_id="thread-1",
        checkpoint_id="branch-b",
        parent_checkpoint_id="root",
        workspace=workspace,
        messages=branch_b,
    )
    monkeypatch.setenv("JW_WORKSPACE_DIR", str(workspace))
    monkeypatch.setenv("JW_DATA_DIR", str(data_dir))
    client = TestClient(_app())

    history = client.get("/api/legacy/sessions/thread-1/history")
    assert history.status_code == 200
    assert [row["checkpoint_id"] for row in history.json()["checkpoints"]] == [
        "root",
        "branch-a",
        "branch-b",
    ]
    assert history.json()["checkpoints"][1]["parent_checkpoint_id"] == "root"

    response = client.get("/api/legacy/sessions/thread-1/state?checkpointId=branch-b")
    assert response.status_code == 200
    payload = response.json()
    assert payload["parent_checkpoint_id"] == "root"
    assert [
        message["data"]["content"] for message in payload["values"]["messages"]
    ] == ["question", "B"]


def test_sessions_are_workspace_scoped_and_internal_rows_are_excluded(
    tmp_path: Path, monkeypatch
):
    workspace = tmp_path / "workspace"
    other_workspace = tmp_path / "other"
    workspace.mkdir()
    other_workspace.mkdir()
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    db_path = data_dir / "sessions.db"
    _create_database(db_path)
    _insert_checkpoint(
        db_path,
        thread_id="visible",
        checkpoint_id="visible-1",
        parent_checkpoint_id=None,
        workspace=workspace,
        messages=[],
    )
    _insert_checkpoint(
        db_path,
        thread_id="foreign",
        checkpoint_id="foreign-1",
        parent_checkpoint_id=None,
        workspace=other_workspace,
        messages=[],
    )
    _insert_checkpoint(
        db_path,
        thread_id="worker",
        checkpoint_id="worker-1",
        parent_checkpoint_id=None,
        workspace=workspace,
        messages=[],
        graph_id="jwmemory-worker",
    )
    monkeypatch.setenv("JW_WORKSPACE_DIR", str(workspace))
    monkeypatch.setenv("JW_DATA_DIR", str(data_dir))
    client = TestClient(_app())

    assert client.get("/api/legacy/sessions").json()["sessions"] == [
        {
            "thread_id": "visible",
            "updated_at": "2026-12-09T10:00:00+00:00",
            "workspace_dir": str(workspace),
        }
    ]
    assert client.get("/api/legacy/sessions/foreign/history").status_code == 404
    assert client.get("/api/legacy/sessions/worker/history").status_code == 404


def test_missing_database_does_not_create_it_and_corrupt_rows_fail_gracefully(
    tmp_path: Path, monkeypatch
):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    data_dir = tmp_path / "missing-data"
    monkeypatch.setenv("JW_WORKSPACE_DIR", str(workspace))
    monkeypatch.setenv("JW_DATA_DIR", str(data_dir))
    client = TestClient(_app())

    assert client.get("/api/legacy/sessions").json() == {"sessions": []}
    assert client.get("/api/legacy/sessions/missing/history").json() == {
        "checkpoints": []
    }
    assert not (data_dir / "sessions.db").exists()

    data_dir.mkdir()
    db_path = data_dir / "sessions.db"
    _create_database(db_path)
    _insert_checkpoint(
        db_path,
        thread_id="broken",
        checkpoint_id="broken-1",
        parent_checkpoint_id=None,
        workspace=workspace,
        messages=[],
        corrupt=True,
    )
    response = client.get("/api/legacy/sessions")
    assert response.status_code == 503
    assert response.json() == {"error": "legacy_session_unavailable"}
