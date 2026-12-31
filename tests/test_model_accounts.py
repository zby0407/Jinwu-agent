import asyncio
import json
import os
import secrets
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

import pytest

from jw.codex_runtime.process import codex_config_overrides, codex_process_environment
from jw.codex_runtime.service import (
    CodexRuntimeService,
    UnsupportedCodexModelError,
)
from jw.config import (
    get_config_path,
    get_effective_config,
    list_config,
    load_config,
    save_config,
)
from jw.desktop_setup import (
    SetupError,
    configuration_status,
    configure_from_payload,
    list_provider_models,
)
from jw.model_accounts import CUSTOM, accounts
from jw.tasks.dispatch import RuntimeAdapter, dispatch_models

MODEL = "lab/shared"


@pytest.fixture
def endpoints(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path / "config"))
    if not os.environ.get("JW_CODEX_BINARY"):
        monkeypatch.setenv("JW_CODEX_BINARY", str(tmp_path / "mock"))
    monkeypatch.setenv("JW_CODEX_HOME", str(tmp_path / "codex"))
    monkeypatch.setenv("NO_PROXY", "127.0.0.1")
    for key in (
        "CUSTOM_OPENAI_API_KEY",
        "CUSTOM_OPENAI_BASE_URL",
        "JW_CONFIG_APPLIED_ENV_KEYS",
    ):
        monkeypatch.delenv(key, raising=False)
    keys = {k: secrets.token_hex() for k in ("a", "b", "c")}
    seen = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def account(self):
            return next(
                (
                    name
                    for name, key in keys.items()
                    if self.headers.get("Authorization") == f"Bearer {key}"
                ),
                None,
            )

        def do_GET(self):
            account = self.account()
            seen.append((account, self.path))
            ok = (account, self.path) in {
                ("a", "/a/models"),
                ("b", "/b/models"),
                ("c", "/a/models"),
            }
            self.send_response(200 if ok else 401)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(
                json.dumps({"data": [{"id": MODEL}, {"id": f"lab/{account}"}]}).encode()
            )

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            seen.append((self.account(), self.path, body["model"]))
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            for kind in ("created", "completed"):
                data = {
                    "type": f"response.{kind}",
                    "response": {"id": "resp_1", "status": kind, "output": []},
                }
                self.wfile.write(
                    f"event: response.{kind}\ndata: {json.dumps(data)}\n\n".encode()
                )

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    url = f"http://127.0.0.1:{server.server_port}"
    # A pre-accounts installation only has the legacy fields.
    path = get_config_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(
            {
                "provider": CUSTOM,
                "model": MODEL,
                "custom_openai_api_key": keys["a"],
                "custom_openai_base_url": url + "/a",
            }
        )
    )
    try:
        yield url, keys, seen
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


def add(url, key, name):
    configure_from_payload(
        {
            "provider": CUSTOM,
            "account_id": "new",
            "account_name": name,
            "model": MODEL,
            "api_key": key,
            "base_url": url,
        }
    )
    rows = configuration_status()["customOpenAIAccounts"]
    return next(a["id"] for a in rows if a["name"] == name)


def test_accounts_keep_distinct_credentials_across_reload_and_fail_closed(
    endpoints, tmp_path
):
    url, keys, seen = endpoints
    assert list_provider_models({"provider": CUSTOM})["models"] == [MODEL, "lab/a"]
    b = add(url + "/b", keys["b"], "second")
    c = add(url + "/a", keys["c"], "third")
    assert b != c
    configure_from_payload(
        {
            "provider": CUSTOM,
            "account_id": b,
            "account_name": "renamed",
            "model": "lab/new",
            "api_key": "",
        }
    )
    config = get_effective_config()
    assert config.provider == CUSTOM
    assert config.model == MODEL
    assert accounts(config)[b].model == "lab/new"
    assert accounts(config)[b].name == "renamed"
    for provider, label in ((CUSTOM, "a"), (b, "b"), (c, "c")):
        assert list_provider_models({"provider": CUSTOM, "account_id": provider})[
            "models"
        ] == [MODEL, f"lab/{label}"]
    for draft in (
        {"account_id": b, "base_url": url + "/a"},
        {"base_url": url + "/b"},
        {"account_id": "new", "base_url": url + "/a"},
        {"account_id": "unknown"},
        {"account_id": b, "base_url": url + "/b?token=hidden"},
    ):
        for fn in (list_provider_models, configure_from_payload):
            with pytest.raises(SetupError):
                fn({"provider": CUSTOM, "model": MODEL, **draft})
    for value in ("", "lab/", "/model"):
        with pytest.raises(SetupError, match="模型"):
            configure_from_payload(
                {"provider": CUSTOM, "account_id": b, "model": value}
            )
    with pytest.raises(SetupError):
        list_provider_models(
            {"provider": CUSTOM, "account_id": b, "api_key": secrets.token_hex()}
        )
    assert seen == [
        ("a", "/a/models"),
        ("a", "/a/models"),
        ("b", "/b/models"),
        ("c", "/a/models"),
        (None, "/b/models"),
    ]
    env = codex_process_environment(tmp_path)
    assert env[accounts(config)[b].env_key] == keys["b"]
    assert env[accounts(config)[c].env_key] == keys["c"]
    assert env["JW_CUSTOM_OPENAI_API_KEY"] == keys["a"]
    public = json.dumps([configuration_status(), codex_config_overrides()])
    assert all(key not in public for key in keys.values())
    assert "custom_openai_accounts" not in list_config()
    if os.name != "nt":
        assert get_config_path().stat().st_mode & 0o077 == 0


def test_default_and_endpoint_change_only_affect_the_edited_account(endpoints):
    url, keys, seen = endpoints
    b = add(url + "/b", keys["b"], "second")
    first = configuration_status()["customOpenAIAccounts"][0]
    draft = {
        "provider": CUSTOM,
        "account_id": b,
        "model": "lab/second",
        "account_action": "apply",
    }
    with pytest.raises(SetupError, match="名称已存在"):
        configure_from_payload({**draft, "account_name": first["name"]})
    configure_from_payload({**draft, "base_url": url + "/a", "api_key": keys["c"]})
    status = configuration_status()
    assert status["configured"]
    assert status["defaultAccountId"] == b
    assert status["customOpenAIAccounts"] == [
        first,
        {"id": b, "name": "second", "model": "lab/second", "baseUrl": url + "/a"},
    ]
    assert get_effective_config().provider == b
    list_provider_models({"provider": CUSTOM, "account_id": CUSTOM})
    assert dispatch_models() == {"model_provider": b, "models": [MODEL, "lab/c"]}
    assert seen == [("a", "/a/models"), ("c", "/a/models")]
    configure_from_payload(
        {
            "provider": CUSTOM,
            "account_id": CUSTOM,
            "model": MODEL,
            "account_action": "apply",
        }
    )
    assert configuration_status()["defaultAccountId"] == CUSTOM
    assert accounts(load_config())[b].model == "lab/second"


def test_global_model_settings_only_change_when_explicitly_edited(endpoints):
    url, keys, _ = endpoints
    mapping = "solar-data:qwen-plus:dashscope:medium"
    configure_from_payload(
        {
            "provider": CUSTOM,
            "model": MODEL,
            "reasoning_effort": "low",
            "agent_model_overrides": mapping,
        }
    )
    b = add(url + "/b", keys["b"], "second")
    draft = {"provider": CUSTOM, "account_id": b, "model": MODEL}
    configure_from_payload({**draft, "account_action": "apply"})
    status = configuration_status()
    assert status["reasoningEffort"] == "low"
    assert status["agentModelOverrides"] == mapping
    with pytest.raises(SetupError, match="reasoning_effort"):
        configure_from_payload({**draft, "reasoning_effort": "invalid"})
    configure_from_payload(
        {**draft, "reasoning_effort": "medium", "agent_model_overrides": ""}
    )
    status = configuration_status()
    assert status["reasoningEffort"] == "medium"
    assert status["agentModelOverrides"] == ""


def test_environment_account_is_not_copied_or_overwritten(endpoints, monkeypatch):
    url, keys, _ = endpoints
    cfg = load_config()
    cfg.custom_openai_api_key = cfg.custom_openai_base_url = ""
    save_config(cfg)
    monkeypatch.setenv("CUSTOM_OPENAI_BASE_URL", url + "/a")
    monkeypatch.setenv("CUSTOM_OPENAI_API_KEY", keys["a"])
    b = add(url + "/b", keys["b"], "other")
    configure_from_payload(
        {
            "provider": CUSTOM,
            "model": MODEL,
            "account_id": CUSTOM,
            "account_name": "environment",
        }
    )
    assert keys["a"] not in get_config_path().read_text()
    assert (
        list_provider_models({"provider": CUSTOM, "account_id": b})["models"][-1]
        == "lab/b"
    )
    assert list_provider_models({"provider": CUSTOM})["models"][-1] == "lab/a"


@pytest.mark.asyncio
async def test_thread_switch_resume_and_dispatch(endpoints, tmp_path, monkeypatch):
    url, keys, _ = endpoints
    b = add(url + "/b", keys["b"], "second")
    config = get_effective_config()
    runtime = CodexRuntimeService(tmp_path / "runtime")
    runtime.process.account_revision = config.custom_openai_revision
    requests = []
    mismatch = False

    class Client:
        async def request(self, method, params, timeout):
            requests.append((method, params))
            if method == "turn/start":
                return {"turn": {"id": "turn"}}
            provider = params["modelProvider"]
            return {
                "modelProvider": "custom" if mismatch else provider,
                "thread": {"id": provider},
            }

    async def client():
        return Client()

    monkeypatch.setattr(runtime, "_ensure_client", client)
    monkeypatch.setattr(
        "jw.codex_runtime.service.ensure_workspace_git", lambda *_: None
    )
    cwd = str(tmp_path)
    (tmp_path / "inputs").mkdir()
    await asyncio.gather(
        runtime.ensure_thread("a", cwd, MODEL, CUSTOM),
        runtime.ensure_thread("b", cwd, MODEL, b),
    )
    assert {params["modelProvider"] for _, params in requests} == {"custom", b}
    permissions = requests[0][1]["config"]
    assert permissions["default_permissions"] == "jw-local"
    assert requests[1][1]["config"] == permissions
    runtime._loaded_codex_threads.clear()
    runtime.update_thread_metadata(
        "b", {"modelOverride": {"model": MODEL, "model_provider": b}}
    )
    adapter = RuntimeAdapter(tmp_path)
    monkeypatch.setattr(adapter, "_codex", lambda: runtime)
    await adapter._start_codex(
        {"thread_id": "b", "prompt": "test", "workspace": cwd, "new_thread": False}
    )
    assert requests[-2][0] == "thread/resume"
    assert requests[-2][1]["modelProvider"] == b
    assert requests[-2][1]["config"] == permissions
    assert requests[-1][0] == "turn/start"
    assert requests[-1][1]["threadId"] == b
    assert all(key not in json.dumps(runtime._threads) for key in keys.values())
    mismatch = True
    with pytest.raises(UnsupportedCodexModelError, match="未确认"):
        await runtime.start_turn("a", "test", cwd, MODEL, b)
    assert requests[-1][0] == "thread/fork"
    assert runtime._threads["a"]["provider"] == CUSTOM
    mismatch = False
    runtime.update_thread_metadata("a", {"reasoningEffort": "minimal"})
    await runtime.start_turn("a", "test", cwd, MODEL, b)
    assert requests[-2] == (
        "thread/fork",
        {
            "threadId": "custom",
            "cwd": cwd,
            "model": MODEL,
            "modelProvider": b,
            "config": permissions,
        },
    )
    assert requests[-1][0] == "turn/start"
    assert requests[-1][1]["threadId"] == b
    assert requests[-1][1]["effort"] == "minimal"
    assert requests[-1][1]["permissions"] == "jw-local"
    assert "sandboxPolicy" not in requests[-1][1]
    config.custom_openai_accounts.clear()
    save_config(config)
    count = len(requests)
    with pytest.raises(UnsupportedCodexModelError, match="不可用"):
        await runtime.start_turn("new", "test", cwd, MODEL, b)
    assert len(requests) == count
    if runtime._save_task:
        await runtime._save_task


@pytest.mark.skipif(
    not os.getenv("JW_CODEX_BINARY"), reason="Requires a local Codex app-server"
)
@pytest.mark.asyncio
async def test_same_model_real_responses_routing_after_restart(
    endpoints, tmp_path, monkeypatch, unused_tcp_port
):
    import httpx

    from jw.codex_runtime import process
    from jw.http_api import codex_api
    from jw.http_api.http import app

    url, keys, seen = endpoints
    monkeypatch.setenv("JW_CODEX_APPSERVER_PORT", str(unused_tcp_port))
    # Keep the real app-server and provider transport, without workspace hooks or tools.
    monkeypatch.setattr(process, "sync_jw_hooks", lambda *_: None)
    monkeypatch.setattr(process, "jw_mcp_config_overrides", lambda **_: [])
    # The per-thread menu and its refresh require the disabled MCP transport.
    monkeypatch.setattr("jw.codex_runtime.service.thread_tools", lambda **_: {})
    monkeypatch.setattr("jw.codex_runtime.service.progressive_enabled", lambda: False)
    monkeypatch.setattr(process, "sync_user_mcp_servers", lambda *_: None)
    monkeypatch.setattr(
        "jw.codex_runtime.service.ensure_workspace_git", lambda *_: None
    )
    monkeypatch.setattr(
        CodexRuntimeService, "_schedule_workspace_git_checkpoint", lambda *_: None
    )
    runtime = CodexRuntimeService(tmp_path / "runtime")
    monkeypatch.setattr(codex_api, "codex_runtime_service", lambda: runtime)
    monkeypatch.setattr(
        "jw.codex_runtime.service.codex_runtime_service", lambda: runtime
    )
    session = {"threadId": "sample", "cwd": str(tmp_path)}

    async def send(client):
        resp = await client.post("/api/codex/turns", json={**session, "text": "test"})
        assert resp.status_code == 200, resp.text
        async with asyncio.timeout(15):
            while runtime.has_active_turns():
                await asyncio.sleep(0.05)
        assert (
            runtime._turn_status(session["threadId"], resp.json()["turnId"])
            == "completed"
        )

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        try:
            await send(client)
            saved = await client.post(
                "/api/model-config",
                json={
                    "provider": CUSTOM,
                    "account_id": "new",
                    "account_name": "second",
                    "model": MODEL,
                    "base_url": url + "/b",
                    "api_key": keys["b"],
                },
            )
            assert saved.status_code == 200, saved.text
            runtime = CodexRuntimeService(tmp_path / "runtime")
            status = (await client.get("/api/model-config")).json()
            first, second = status["customOpenAIAccounts"]
            assert (first["name"], second["name"]) == ("主账号", "second")
            for account in (second, first):
                override = {"model": MODEL, "model_provider": account["id"]}
                patch = await client.patch(
                    "/api/codex/threads/sample/metadata",
                    json={"modelOverride": override},
                )
                assert patch.status_code == 200, patch.text
                await send(client)
                if account == second:
                    await runtime.restart_for_configuration()
                    runtime = CodexRuntimeService(tmp_path / "runtime")
                    await send(client)
            assert seen == [(label, f"/{label}/responses", MODEL) for label in "abba"]
            # Repoint B to the same endpoint as A and make it the default.
            edited = await client.post(
                "/api/model-config",
                json={
                    "provider": CUSTOM,
                    "account_id": second["id"],
                    "account_action": "apply",
                    "model": MODEL,
                    "base_url": url + "/a",
                    "api_key": keys["c"],
                },
            )
            assert edited.status_code == 200, edited.text
            await send(client)
            reset = await client.patch(
                "/api/codex/threads/sample/metadata", json={"modelOverride": None}
            )
            assert reset.status_code == 200, reset.text
            await send(client)
            assert seen[4:] == [
                ("a", "/a/responses", MODEL),
                ("c", "/a/responses", MODEL),
            ]
            # A draft choice becomes a per-chat override at creation, without a PATCH.
            session["threadId"] = "new-chat"
            created = await client.post(
                "/api/codex/threads",
                json={**session, "provider": first["id"], "model": MODEL},
            )
            assert created.status_code == 200, created.text
            await send(client)
            await runtime.restart_for_configuration()
            runtime = CodexRuntimeService(tmp_path / "runtime")
            await send(client)
            assert seen[6:] == [("a", "/a/responses", MODEL)] * 2
        finally:
            if runtime.client:
                await runtime.client.close()
            runtime.process.shutdown_owned_process()
