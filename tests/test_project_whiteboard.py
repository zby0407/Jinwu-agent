import base64
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from mcp.shared.memory import create_connected_server_and_client_session
from starlette.applications import Starlette
from starlette.testclient import TestClient

from jw.codex_runtime import agent_settings, hook, project_experts
from jw.codex_runtime.mcp_bridge import mcp
from jw.codex_runtime.research_control import save_scope, session_state
from jw.codex_runtime.tool_menu import WHITEBOARD, WHITEBOARD_AGENT, turn_menu
from jw.http_api.projects_api import PROJECT_ROUTES
from jw.project_whiteboard import Whiteboard, read_page
from jw.project_workspace import ProjectWorkspaceError

URL = "/api/projects/a/whiteboard"
STROKE = dict(
    id="stroke",
    type="freedraw",
    points=[[0, 0], [6, 8], [5, 12]],
    x=42,
    y=3,
    width=6,
    height=12,
    version=1,
    versionNonce=213,
    pressures=[0.1, 0.3, 0.5],
)
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("JW_WORKSPACE_DIR", str(tmp_path))
    for project in ("a", "b"):
        (tmp_path / "projects" / project).mkdir(parents=True)
    return TestClient(Starlette(routes=PROJECT_ROUTES))


def test_http_snapshot_is_bound_to_the_scene(client, tmp_path):
    assert client.get(URL).json()["revision"] == 0
    assert client.get(URL.replace("/a/", "/unknown/")).status_code == 404
    assert not (tmp_path / "projects/a/whiteboard.excalidraw").exists()
    body = dict(revision=0, elements=[STROKE], files={}, background="#fffffa")
    result = client.put(URL, json=body)
    assert result.status_code == 200
    assert client.get(URL, params={"since": result.json()["stamp"]}).status_code == 204
    board = Whiteboard(tmp_path, "a")
    assert client.post(URL + "?revision=1", content=PNG).status_code == 204
    assert base64.b64decode(board.snapshot(1)) == PNG
    assert client.put(URL, json=body).status_code == 409
    assert (
        client.put(
            URL, json={**body, "revision": 1, "elements": [STROKE, STROKE]}
        ).status_code
        == 400
    )
    board.write(
        dict(revision=1, add=[dict(id="q", type="text", x=60, y=5, text="这里？")]),
        agent=True,
    )
    assert board.snapshot(2) is None
    assert client.post(URL + "?revision=1", content=PNG).status_code == 409
    scene = client.get(URL).json()
    assert scene["elements"][0] == STROKE
    assert scene["elements"][1]["text"] == "这里？"
    assert scene["appState"]["viewBackgroundColor"] == "#fffffa"
    assert client.get(URL.replace("/a/", "/b/")).json()["elements"] == []


def test_atomic_merge_and_symlink_guard(client, tmp_path):
    board = Whiteboard(tmp_path, "a")

    def write(n):
        try:
            return board.write(
                dict(revision=0, add=[{**STROKE, "id": str(n)}]), agent=True
            )["revision"]
        except ProjectWorkspaceError as exc:
            return exc.status

    with ThreadPoolExecutor(2) as pool:
        assert sorted(pool.map(write, range(2))) == [1, 409]
    assert len(board.read()["elements"]) == 1
    (tmp_path / "projects/b/whiteboard.excalidraw").symlink_to(board.path)
    assert client.get(URL.replace("/a/", "/b/")).status_code == 400


def test_large_strokes_and_images_can_be_read_in_full(client, tmp_path):
    board = Whiteboard(tmp_path, "a")
    points = [[i, i + 1] for i in range(1400)]
    image = {
        "id": "f",
        "dataURL": "data:image/png;base64," + base64.b64encode(PNG).decode(),
        "mimeType": "image/png",
        "created": 1,
    }
    board.write(
        dict(
            revision=0,
            add=[
                {**STROKE, "points": points},
                dict(
                    id="photo", type="image", x=1, y=2, width=20, height=20, fileId="f"
                ),
            ],
            files={"f": image},
        ),
        agent=True,
    )
    scene = board.read()
    assert read_page(scene, "file", None, "f", 0)["file"] == image
    offset = 0
    raw = ""
    while offset is not None:
        page = read_page(scene, "scene", ["stroke"], "", offset)
        raw += page["json_fragment"]
        offset = page["next_offset"]
    assert json.loads(raw)[0]["points"] == points
    board.write(dict(revision=1, delete=["photo"]), agent=True)
    assert board.read()["files"] == {}


@pytest.mark.asyncio
async def test_project_agent_can_see_and_continue_a_human_drawing(
    client, tmp_path, monkeypatch
):
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(tmp_path))
    records = {"threads": {}, "active_turns": {}}
    for project, thread, mode in (
        ("a", "t", "execute"),
        ("a", "later", "execute"),
        ("b", "other", "execute"),
        ("a", "review", "review"),
    ):
        root = tmp_path / "projects" / project / "runs" / thread
        root.mkdir(parents=True)
        save_scope(
            tmp_path,
            root,
            dict(thread_id=thread, mode=mode, request="看白板"),
            session_id=thread,
        )
        records["threads"][thread] = dict(cwd=str(root), codexThreadId=thread)
        records["active_turns"][thread] = "turn"
    (tmp_path / "runtime-state.json").write_text(json.dumps(records))
    visible, _ = turn_menu(
        {"mode": "execute"}, bot=False, subscription=False, prompt="继续画白板"
    )
    assert {"jw_whiteboard_edit", "jw_whiteboard_read"} <= visible
    client.put(URL, json=dict(revision=0, elements=[STROKE], files={}))
    client.post(URL + "?revision=1", content=PNG)
    async with create_connected_server_and_client_session(mcp) as session:

        async def call(name="read", thread="t", **params):
            return await session.call_tool(
                "jw_whiteboard_" + name, params, meta={"threadId": thread}
            )

        snapshot = await call(view="snapshot")
        assert not snapshot.isError, snapshot.content
        assert base64.b64decode(snapshot.content[1].data) == PNG
        raw = await call(view="scene")
        assert json.loads(raw.content[0].text)["scene"] == [STROKE]
        add = [
            dict(id="note", type="text", x=70, y=12, text="先查峰值"),
            dict(id="arrow", type="arrow", x=69, y=10, points=[[0, 0], [-18, 1]]),
        ]
        out = await call("edit", revision=1, add=add)
        assert json.loads(out.content[0].text)["revision"] == 2
        assert (
            json.loads((await call(view="snapshot")).content[0].text)["status"]
            == "preview_pending"
        )
        result = await call(thread="later", created_by="human")
        user_marks = json.loads(result.content[0].text)["overview"]
        assert [mark["id"] for mark in user_marks] == ["stroke"]
        assert user_marks[0]["createdBy"] == "human"
        assert "先查峰值" in (await call(thread="later")).content[0].text
        assert "先查峰值" not in (await call(thread="other")).content[0].text
        assert (
            await call("edit", thread="review", revision=2, delete=["stroke"])
        ).isError
        assert (await call(thread="missing")).isError
        conflict = await call("edit", revision=1, delete=["stroke"])
        assert "whiteboard_conflict" in conflict.content[0].text
        await call(
            "edit",
            revision=2,
            update=[dict(id="note", text="已核对")],
            delete=["arrow"],
        )
        elements = client.get(URL).json()["elements"]
        assert len(elements) == 2 and elements[0] == STROKE
        assert elements[1]["originalText"] == "已核对" and elements[1]["version"] == 2
        await call(
            "edit",
            revision=3,
            add=[
                dict(
                    id="photo",
                    type="image",
                    fileId="f",
                    width=20,
                    height=20,
                    x=10,
                    y=10,
                )
            ],
            files={
                "f": dict(
                    id="f",
                    dataURL="data:image/png;base64," + base64.b64encode(PNG).decode(),
                    mimeType="image/png",
                    created=1,
                )
            },
        )
        original = await call(view="image", file_id="f")
        assert base64.b64decode(original.content[1].data) == PNG


@pytest.mark.asyncio
@pytest.mark.parametrize("prefix", ["", "@Excelidraw"])
async def test_invited_artist_continues_only_its_project_during_invitation(
    client, tmp_path, monkeypatch, prefix
):
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(tmp_path))
    work = tmp_path / "projects/a/runs/parent"
    work.mkdir(parents=True)
    record = {"cwd": str(work), "codexThreadId": "native"}
    (tmp_path / "runtime-state.json").write_text(
        json.dumps({"threads": {"chat": record}, "active_turns": {"chat": "turn"}})
    )
    request = prefix + "续画这张白板"
    scope = dict(mode="execute", thread_id="chat", request=request)
    spec = project_experts.collaboration(
        work,
        "chat",
        request,
        scope,
        {"agents": {}},
        {"mode": "explore", "review_id": "round"},
    )
    assert spec["names"] == (["Excelidraw"] if prefix else [])
    save_scope(tmp_path, work, scope, session_id="native", experts=spec)
    event = dict(
        cwd=str(work),
        session_id="native",
        turn_id="turn",
        tool_use_id="invite",
        tool_name="spawn_agent",
        tool_input={"agent_type": WHITEBOARD_AGENT, "message": request},
    )
    project_experts.start_context(work, session_state(work, "native"), event)
    pre = hook._handle(dict(event, hook_event_name="PreToolUse"))
    assignment = pre["hookSpecificOutput"]["updatedInput"]
    assert assignment["agent_type"] == WHITEBOARD_AGENT
    board = Whiteboard(tmp_path, "a")
    board.write(dict(revision=0, elements=[STROKE], files={}))
    board.save_preview(1, PNG)
    async with create_connected_server_and_client_session(mcp) as session:

        async def call(name="jw_whiteboard_read", **args):
            return await session.call_tool(name, args, meta={"threadId": "artist"})

        assert (await call()).isError
        hook._handle(
            dict(
                event,
                hook_event_name="PostToolUse",
                tool_input=assignment,
                tool_response={"agent_id": "artist"},
            )
        )
        assert base64.b64decode((await call(view="snapshot")).content[1].data) == PNG
        assert json.loads((await call()).content[0].text)["revision"] == 1
        moved = dict(STROKE, x=201, version=2, versionNonce=314)
        board.write(dict(revision=1, elements=[moved], files={}))
        stale = await call("jw_whiteboard_edit", revision=1, delete=["stroke"])
        assert json.loads(stale.content[0].text)["code"] == "whiteboard_conflict"
        latest = json.loads((await call()).content[0].text)
        assert latest["overview"][0]["x"] == 201
        result = await call(
            "jw_whiteboard_edit",
            revision=latest["revision"],
            add=[dict(id="next", type="text", x=250, y=10, text="缓存未命中")],
        )
        assert json.loads(result.content[0].text)["revision"] == 3
        assert board.read()["elements"][0] == moved
        assert not Whiteboard(tmp_path, "b").path.exists()

        update = agent_settings.prepare_change(
            tmp_path,
            dict(
                action="update",
                id=WHITEBOARD_AGENT,
                revision="",
                changes={"tools": [WHITEBOARD[0]]},
            ),
        )
        agent_settings.commit_change(tmp_path, "", update)
        assert not (await call()).isError
        assert (await call("jw_whiteboard_edit", revision=3, delete=["next"])).isError
        hook._handle(
            dict(
                event,
                hook_event_name="PostToolUse",
                tool_name="wait_agent",
                tool_response={"status": {"artist": {"completed": "ok"}}},
            )
        )
        assert (await call()).isError
        assert board.read()["revision"] == 3


def test_invalid_geometry_is_rejected_before_writing(client, tmp_path):
    board = Whiteboard(tmp_path, "a")
    for patch in ({"endBinding": "x"}, {"points": [[0, 0]]}, {"width": float("nan")}):
        with pytest.raises(ProjectWorkspaceError):
            board.write({"revision": 0, "elements": [{**STROKE, **patch}], "files": {}})
        assert not board.path.exists()


def test_roles_are_owned_by_the_server_and_preserved_across_writes(client, tmp_path):
    board = Whiteboard(tmp_path, "a")
    board.write(
        dict(revision=0, add=[dict(id="a", type="text", x=25, y=36, text="观测")]),
        agent=True,
    )
    old = board.read()["elements"][0]
    # Browser submits the entire board, with new stroke, annotation and a spoofed role.
    note = dict(
        id="n",
        type="text",
        text="这里呢？",
        x=86,
        y=13,
        width=100,
        height=25,
        fontSize=20,
        version=1,
        customData={"jw": {"kind": "note", "targetIds": ["a"]}},
    )
    payload = dict(
        revision=1,
        elements=[{**old, "index": "a1"}, STROKE, note],
        files={},
        attribution={"n": {"createdBy": "agent"}},
    )
    origins = client.put(URL, json=payload).json()["attribution"]
    assert origins["a"] == dict(
        createdBy="agent", lastEditedBy="agent", editedRevision=1
    )
    assert origins["n"]["createdBy"] == "human"
    assert origins["stroke"]["createdBy"] == "human"
    board.write(dict(revision=2, update=[dict(id="stroke", x=85)]), agent=True)
    scene = board.read()
    human = read_page(scene, "overview", None, "", 0, created_by="human")
    assert [e["id"] for e in human["overview"]] == ["stroke", "n"]
    assert human["overview"][0]["lastEditedBy"] == "agent"
    notes = read_page(scene, "notes", None, "", 0, last_edited_by="human")
    assert notes["notes"][0]["annotation"] == {"kind": "note", "targetIds": ["a"]}
    assert len(notes["notes"]) == 1
    scene["elements"][0]["x"] = 34
    origins = client.put(URL, json=scene).json()["attribution"]
    assert origins["a"] == dict(
        createdBy="agent", lastEditedBy="human", editedRevision=4
    )
    assert origins["stroke"] == dict(
        createdBy="human", lastEditedBy="agent", editedRevision=3
    )


def test_pinned_discussion_follows_multiple_targets_and_keeps_both_authors(
    client, tmp_path
):
    board = Whiteboard(tmp_path, "a")
    annotation = {"kind": "note", "pinned": True, "targetIds": ["stroke", "baseline"]}
    note = dict(
        id="note",
        type="text",
        x=30,
        y=50,
        text="两处用的基线一样吗？",
        width=210,
        height=25,
        fontSize=20,
        version=1,
        customData={"jw": annotation},
    )
    baseline = dict(note, id="baseline", text="SHAP", customData={})
    board.write(dict(revision=0, elements=[STROKE, baseline, note], files={}))
    board.write(
        dict(
            revision=1,
            replies=[dict(commentId="note", text="是，都是年初冻结 0 h。")],
            update=[dict(id="stroke", x=800)],
        ),
        agent=True,
    )
    scene = board.read()
    for key in ("stroke", "baseline"):
        replies = read_page(scene, "notes", [key], "", 0)["notes"]
        assert [item["createdBy"] for item in replies] == ["human", "agent"]
        assert all(
            item["annotation"]["targetIds"] == annotation["targetIds"]
            for item in replies
        )
        assert replies[1]["annotation"]["replyTo"] == "note"
    for patch in [
        dict(add=[dict(note, id="agent-pin")]),
        dict(update=[dict(id="note", text="篡改")]),
        dict(delete=["note"]),
        dict(replies=[dict(commentId="baseline", text="主动批注")]),
        dict(replies=[dict(commentId=replies[1]["id"], text="回复自己")]),
    ]:
        with pytest.raises(ProjectWorkspaceError):
            board.write(dict(revision=2, **patch), agent=True)
    assert board.read() == scene
    assert read_page(scene, "notes", ["missing"], "", 0)["count"] == 0
    assert read_page(scene, "scene", ["stroke"], "", 0)["count"] == 1


def test_unknown_legacy_creators_are_not_guessed_from_last_writer(client, tmp_path):
    board = Whiteboard(tmp_path, "a")
    old = dict(board.read(), revision=4, author="agent", elements=[STROKE])
    old.pop("attribution")
    board.path.write_text(json.dumps(old))
    assert (
        read_page(board.read(), "overview", None, "", 0)["overview"][0]["createdBy"]
        == "unknown"
    )
    board.write(dict(revision=4, update=[dict(id="stroke", x=55)]), agent=True)
    assert board.read()["attribution"]["stroke"]["createdBy"] == "unknown"


def test_board_uploads_are_distinct_and_project_scoped(client, tmp_path):
    payload = "待查".encode()

    def upload(name):
        return client.put(URL + "/files", params={"name": name}, content=payload)

    first = upload("耀斑记录.txt").json()
    assert first["path"].startswith("/project/whiteboard/")
    assert first["path"] != upload("耀斑记录.txt").json()["path"]
    path = "/api/projects/a/files/content"
    assert client.get(path, params={"path": first["path"]}).content == payload
    assert (
        client.get(
            path.replace("/a/", "/b/"), params={"path": first["path"]}
        ).status_code
        == 404
    )
    for name in (".env", "../o", "a/b", "a\\b", "", "a\n.txt"):
        assert upload(name).status_code == 400
    (tmp_path / "projects/b/shared").symlink_to(tmp_path / "projects/a/shared")
    assert (
        client.put(
            URL.replace("/a/", "/b/") + "/files?name=file.txt", content=payload
        ).status_code
        == 403
    )


def test_dispatch_five_places_as_one_turn_and_continue_in_project(
    client, tmp_path, monkeypatch
):
    from jw.http_api import codex_api
    from jw.codex_runtime import service

    board = Whiteboard(tmp_path, "a")
    elements = []
    for i in range(5):
        target = f"stroke-{i}"
        elements.extend(
            [
                {**STROKE, "id": target},
                dict(
                    type="text",
                    id=f"note-{i}",
                    text=f"第{i}处待查",
                    x=10,
                    y=5,
                    width=100,
                    height=20,
                    fontSize=18,
                    version=1,
                    customData={
                        "jw": {"kind": "note", "pinned": True, "targetIds": [target]}
                    },
                ),
            ]
        )
    board.write(dict(revision=0, elements=elements, files={}))
    calls = []

    class Runtime:
        def list_threads(self, **kwargs):
            return [
                dict(id="other", cwd=str(tmp_path / "projects/b/runs/r")),
                dict(id="existing", cwd=str(tmp_path / "projects/a/runs/r")),
                dict(id="busy", cwd=str(tmp_path / "projects/a/runs/b"), status="busy"),
            ]

        async def start_turn(self, **kwargs):
            calls.append(kwargs)
            if len(calls) == 1:
                # A failed turn must leave the entire selection pending.
                raise RuntimeError("模型暂不可用")
            return dict(threadId=kwargs["thread_id"], turnId=str(len(calls)))

    runtime = Runtime()
    monkeypatch.setattr(service, "codex_runtime_service", lambda: runtime)
    monkeypatch.setattr(codex_api, "codex_runtime_service", lambda: runtime)

    async def model_defaults(body):
        return ("model", "provider")

    monkeypatch.setattr(codex_api, "_model_defaults", model_defaults)
    route = TestClient(Starlette(routes=codex_api.CODEX_ROUTES))

    def send(**kwargs):
        return route.post("/api/codex/whiteboard/dispatch", json=kwargs)

    request = dict(
        projectId="a",
        revision=1,
        commentIds=[f"note-{i}" for i in range(5)],
        instruction="一起复核",
    )
    assert send(**request, threadId="other").status_code == 400
    assert send(**request, threadId="busy").status_code == 409
    assert send(**dict(request, revision=0)).status_code == 409
    assert send(**dict(request, commentIds=["stroke-0"])).status_code == 400
    assert not calls
    assert send(**request, threadId="existing").status_code == 400
    assert not board.read().get("deliveries")
    stamp = board.stamp()
    sent = send(**request)
    assert sent.status_code == 200, sent.text
    assert board.stamp() != stamp
    assert len(calls) == 2
    turn = calls[-1]
    assert turn["thread_id"] == sent.json()["threadId"]
    assert turn["user_input"] and "/projects/a/runs/" in Path(turn["cwd"]).as_posix()
    assert "一起复核" in turn["text"]
    for i in range(5):
        assert f"第{i}处待查" in turn["text"] and f"stroke-{i}" in turn["text"]
        assert board.read()["deliveries"][f"note-{i}"] == sent.json()
    assert send(**request).status_code == 409 and len(calls) == 2
    board.write(
        dict(revision=1, replies=[{"commentId": "note-0", "text": "已核对"}]),
        agent=True,
    )
    scene = board.read()
    agent_id = scene["elements"][-1]["id"]
    assert send(**dict(request, revision=2, commentIds=[agent_id])).status_code == 400
    scene["elements"].append(dict(elements[1], id="followup", text="再看这个阈值"))
    board.write(scene)
    result = send(
        **dict(request, revision=3, threadId="existing", commentIds=["followup"])
    )
    assert result.status_code == 200 and result.json()["threadId"] == "existing"
    assert "再看这个阈值" in calls[-1]["text"] and "第0处待查" not in calls[-1]["text"]
    assert len(board.read()["deliveries"]) == 6
