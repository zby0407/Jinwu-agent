"""REST surface for curated MCP connections.

Configuration writes stay server-side in the current user's ``mcp.yaml``; GET
responses return only credential field names and configured state, never the
secret values.  Writes are loopback-only unless explicitly opted in, matching
the literature-credential surface.
"""

from __future__ import annotations

import asyncio
import json
import os
import shutil
from typing import Any

from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from jw.mcp.client import (
    _load_user_config,
    add_mcp_server,
    edit_mcp_server,
    load_mcp_config,
    remove_mcp_server,
)
from jw.mcp_catalog import catalog_entries, catalog_entry

_NO_STORE = {"Cache-Control": "no-store"}
_TEST_TIMEOUT_SECONDS = 45


def _json(data: object, *, status_code: int = 200) -> JSONResponse:
    return JSONResponse(data, status_code=status_code, headers=_NO_STORE)


def _is_loopback(request: Request) -> bool:
    client = request.client
    host = client.host if client is not None else ""
    return host in {"127.0.0.1", "::1", "localhost", "testclient"} or host.startswith(
        "127."
    )


def _writes_allowed(request: Request) -> bool:
    if os.environ.get("JW_MCP_ALLOW_REMOTE", "").strip() in {"1", "true", "yes"}:
        return True
    return _is_loopback(request)


def _missing_commands(entry: dict[str, Any]) -> list[str]:
    return [
        command
        for command in entry.get("requiredCommands", [])
        if shutil.which(str(command)) is None
    ]


def _field_state(name: str, value: Any, fields: list[dict[str, Any]]) -> dict[str, Any]:
    spec = next((field for field in fields if field.get("name") == name), {})
    return {
        "name": name,
        "label": spec.get("label", name),
        "secret": bool(spec.get("secret", _looks_secret(name))),
        "required": bool(spec.get("required", False)),
        "configured": value not in {None, ""},
    }


def _looks_secret(name: str) -> bool:
    lowered = name.lower()
    return any(part in lowered for part in ("key", "token", "secret", "password"))


def _sanitize_server(
    name: str, entry: dict[str, Any], catalog: dict[str, Any] | None = None
) -> dict[str, Any]:
    fields = (catalog or {}).get("envFields", [])
    env = entry.get("env") or {}
    headers = entry.get("headers") or {}
    return {
        "name": name,
        "catalogId": (catalog or {}).get("id"),
        "transport": entry.get("transport", ""),
        "command": entry.get("command"),
        "args": entry.get("args") or [],
        "url": entry.get("url"),
        "enabled": entry.get("enabled") is not False,
        "tools": entry.get("tools") or [],
        "exposeTo": entry.get("expose_to") or ["main"],
        "env": [_field_state(key, value, fields) for key, value in sorted(env.items())],
        "headers": [
            {
                "name": key,
                "secret": True,
                "configured": value not in {None, ""},
            }
            for key, value in sorted(headers.items())
        ],
    }


def _catalog_with_state(raw_config: dict[str, Any]) -> list[dict[str, Any]]:
    items = []
    for entry in catalog_entries():
        server = raw_config.get(entry["id"])
        items.append(
            {
                **entry,
                "missingCommands": _missing_commands(entry),
                "installed": server is not None,
                "server": _sanitize_server(entry["id"], server, entry)
                if isinstance(server, dict)
                else None,
            }
        )
    return items


def _custom_servers(raw_config: dict[str, Any]) -> list[dict[str, Any]]:
    catalog_ids = {entry["id"] for entry in catalog_entries()}
    return [
        _sanitize_server(name, entry)
        for name, entry in sorted(raw_config.items())
        if name not in catalog_ids and isinstance(entry, dict)
    ]


def _payload(raw_config: dict[str, Any]) -> dict[str, Any]:
    return {
        "status": "ok",
        "catalog": _catalog_with_state(raw_config),
        "customServers": _custom_servers(raw_config),
    }


def _redact_secrets(text: str, entry: dict[str, Any]) -> str:
    values: list[str] = []
    for mapping_key in ("env", "headers"):
        mapping = entry.get(mapping_key) or {}
        if isinstance(mapping, dict):
            values.extend(str(value) for value in mapping.values())
    redacted = text
    for value in values:
        if len(value) >= 4:
            redacted = redacted.replace(value, "***")
    return redacted


def _validate_env_updates(
    catalog: dict[str, Any], updates: Any, existing: dict[str, str] | None = None
) -> tuple[dict[str, str] | None, str | None]:
    if updates is None:
        return None, None
    if not isinstance(updates, dict):
        return None, "env 必须是对象。"
    specs = {field["name"]: field for field in catalog.get("envFields", [])}
    unknown = sorted(str(key) for key in updates if key not in specs)
    if unknown:
        return None, f"未知环境变量：{', '.join(unknown)}"
    merged = dict(existing or {})
    for key, value in updates.items():
        if not isinstance(value, str):
            return None, f"环境变量 {key} 必须是字符串。"
        spec = specs[key]
        # Blank secret input means "keep the stored value" in edit forms.  For
        # non-secret fields, blank intentionally removes the override.
        if value == "" and spec.get("secret") and key in merged:
            continue
        if value == "":
            merged.pop(key, None)
        else:
            merged[key] = value
    for key, spec in specs.items():
        if spec.get("required") and not merged.get(key):
            return None, f"缺少必填环境变量 {key}。"
    defaults = {
        key: str(spec["default"])
        for key, spec in specs.items()
        if spec.get("default") is not None
    }
    return {**defaults, **merged}, None


def _validate_header_updates(
    catalog: dict[str, Any], updates: Any, existing: dict[str, str] | None = None
) -> tuple[dict[str, str] | None, str | None]:
    if updates is None:
        return None, None
    if not isinstance(updates, dict):
        return None, "headers 必须是对象。"
    specs = {field["name"]: field for field in catalog.get("headerFields", [])}
    unknown = sorted(str(key) for key in updates if key not in specs)
    if unknown:
        return None, f"未知请求头：{', '.join(unknown)}"
    merged = dict(existing or {})
    for key, value in updates.items():
        if not isinstance(value, str):
            return None, f"请求头 {key} 必须是字符串。"
        spec = specs[key]
        if value == "" and spec.get("secret") and key in merged:
            continue
        if value == "":
            merged.pop(key, None)
        else:
            template = str(spec.get("valueTemplate") or "{value}")
            merged[key] = template.replace("{value}", value)
    for key, spec in specs.items():
        if spec.get("required") and not merged.get(key):
            return None, f"缺少必填请求头 {spec.get('label') or key}。"
    return merged, None


def _string_list(value: Any, fallback: list[str] | None = None) -> list[str] | None:
    if value is None:
        return fallback
    if not isinstance(value, list) or not all(isinstance(item, str) for item in value):
        return None
    return [item.strip() for item in value if item.strip()]


async def _restart_codex_if_idle() -> tuple[bool, bool]:
    """Restart Codex when safe. Returns ``(restarted, restart_required)``."""
    if os.environ.get("JW_AGENT_RUNTIME", "codex") != "codex":
        return False, False
    from jw.codex_runtime.service import codex_runtime_service

    service = codex_runtime_service()
    if service.has_active_turns():
        return False, True
    await service.restart_for_configuration()
    return True, False


async def list_mcp_connections(_request: Request) -> JSONResponse:
    raw = await asyncio.to_thread(_load_user_config)
    return _json(_payload(raw))


async def install_mcp_connection(request: Request) -> JSONResponse:
    if not _writes_allowed(request):
        return _json(
            {
                "status": "error",
                "error": "MCP 连接只能从本机写入。请在运行后端的机器上打开连接页。",
            },
            status_code=403,
        )
    try:
        body = await request.json()
    except (json.JSONDecodeError, ValueError):
        return _json({"status": "error", "error": "请求体必须是 JSON"}, status_code=400)
    if not isinstance(body, dict):
        return _json(
            {"status": "error", "error": "请求体必须是 JSON 对象"}, status_code=400
        )
    catalog_id = str(body.get("catalogId") or body.get("catalog_id") or "")
    catalog = catalog_entry(catalog_id)
    if catalog is None:
        return _json(
            {"status": "error", "error": "未知的 MCP 目录项。"}, status_code=404
        )
    missing = _missing_commands(catalog)
    if missing:
        return _json(
            {
                "status": "error",
                "error": f"本机缺少启动器：{', '.join(missing)}。请先安装后再添加连接。",
                "missingCommands": missing,
            },
            status_code=400,
        )
    raw = await asyncio.to_thread(_load_user_config)
    if catalog_id in raw:
        return _json(
            {"status": "error", "error": "该连接已存在。请使用编辑或先移除。"},
            status_code=409,
        )
    env, error = _validate_env_updates(catalog, body.get("env", {}), {})
    if error:
        return _json({"status": "error", "error": error}, status_code=400)
    fixed_env = catalog.get("env") or {}
    if fixed_env:
        env = {**{str(k): str(v) for k, v in fixed_env.items()}, **(env or {})}
    headers, error = _validate_header_updates(catalog, body.get("headers", {}), {})
    if error:
        return _json({"status": "error", "error": error}, status_code=400)
    tools = _string_list(body.get("tools"), None)
    expose_to = _string_list(body.get("exposeTo", body.get("expose_to")), None)
    if body.get("tools") is not None and tools is None:
        return _json(
            {"status": "error", "error": "tools 必须是字符串数组。"}, status_code=400
        )
    if body.get("exposeTo") is not None and expose_to is None:
        return _json(
            {"status": "error", "error": "exposeTo 必须是字符串数组。"}, status_code=400
        )

    await asyncio.to_thread(
        add_mcp_server,
        catalog_id,
        str(catalog["transport"]),
        command=catalog.get("command"),
        args=list(catalog.get("args") or []),
        url=catalog.get("url"),
        headers=headers or None,
        env=env or None,
        tools=tools,
        expose_to=expose_to,
    )
    edit_mcp_server(catalog_id, enabled=True)
    restarted, restart_required = await _restart_codex_if_idle()
    raw = await asyncio.to_thread(_load_user_config)
    return _json(
        {
            "status": "ok",
            "server": _sanitize_server(catalog_id, raw[catalog_id], catalog),
            "restarted": restarted,
            "restartRequired": restart_required,
        },
        status_code=201,
    )


async def update_mcp_connection(request: Request) -> JSONResponse:
    if not _writes_allowed(request):
        return _json(
            {"status": "error", "error": "MCP 连接只能从本机写入。"}, status_code=403
        )
    name = str(request.path_params["name"])
    try:
        body = await request.json()
    except (json.JSONDecodeError, ValueError):
        return _json({"status": "error", "error": "请求体必须是 JSON"}, status_code=400)
    if not isinstance(body, dict):
        return _json(
            {"status": "error", "error": "请求体必须是 JSON 对象"}, status_code=400
        )
    raw = await asyncio.to_thread(_load_user_config)
    existing = raw.get(name)
    if not isinstance(existing, dict):
        return _json({"status": "error", "error": "连接不存在。"}, status_code=404)
    catalog = catalog_entry(name)
    fields: dict[str, Any] = {}
    if "enabled" in body:
        if not isinstance(body["enabled"], bool):
            return _json(
                {"status": "error", "error": "enabled 必须是布尔值。"}, status_code=400
            )
        fields["enabled"] = body["enabled"]
    if catalog is not None and "env" in body:
        env, error = _validate_env_updates(
            catalog, body.get("env"), dict(existing.get("env") or {})
        )
        if error:
            return _json({"status": "error", "error": error}, status_code=400)
        fixed_env = catalog.get("env") or {}
        if fixed_env and env:
            env = {**{str(k): str(v) for k, v in fixed_env.items()}, **env}
        fields["env"] = env or None
    if catalog is not None and "headers" in body:
        headers, error = _validate_header_updates(
            catalog, body.get("headers"), dict(existing.get("headers") or {})
        )
        if error:
            return _json({"status": "error", "error": error}, status_code=400)
        fields["headers"] = headers or None
    if "tools" in body:
        tools = _string_list(body.get("tools"), [])
        if tools is None:
            return _json(
                {"status": "error", "error": "tools 必须是字符串数组。"},
                status_code=400,
            )
        fields["tools"] = tools or None
    if "exposeTo" in body or "expose_to" in body:
        expose_to = _string_list(body.get("exposeTo", body.get("expose_to")), [])
        if expose_to is None:
            return _json(
                {"status": "error", "error": "exposeTo 必须是字符串数组。"},
                status_code=400,
            )
        fields["expose_to"] = expose_to or None
    if fields:
        await asyncio.to_thread(edit_mcp_server, name, **fields)
    restarted, restart_required = await _restart_codex_if_idle()
    raw = await asyncio.to_thread(_load_user_config)
    return _json(
        {
            "status": "ok",
            "server": _sanitize_server(name, raw[name], catalog),
            "restarted": restarted,
            "restartRequired": restart_required,
        }
    )


async def delete_mcp_connection(request: Request) -> JSONResponse:
    if not _writes_allowed(request):
        return _json(
            {"status": "error", "error": "MCP 连接只能从本机写入。"}, status_code=403
        )
    name = str(request.path_params["name"])
    removed = await asyncio.to_thread(remove_mcp_server, name)
    if not removed:
        return _json({"status": "error", "error": "连接不存在。"}, status_code=404)
    restarted, restart_required = await _restart_codex_if_idle()
    return _json(
        {
            "status": "ok",
            "removed": name,
            "restarted": restarted,
            "restartRequired": restart_required,
        }
    )


async def test_mcp_connection(request: Request) -> JSONResponse:
    name = str(request.path_params["name"])
    config = await asyncio.to_thread(load_mcp_config)
    entry = config.get(name)
    if not isinstance(entry, dict):
        return _json({"status": "error", "error": "连接不存在。"}, status_code=404)
    if entry.get("enabled") is False:
        return _json({"status": "error", "error": "连接已停用。"}, status_code=409)
    try:
        from jw.mcp.client import _load_tools

        result = await asyncio.wait_for(
            _load_tools({name: entry}), timeout=_TEST_TIMEOUT_SECONDS
        )
    except TimeoutError:
        return _json(
            {
                "status": "error",
                "error": f"连接测试超过 {_TEST_TIMEOUT_SECONDS} 秒。首次安装依赖时可能较慢，请稍后重试。",
            },
            status_code=504,
        )
    except Exception as exc:
        return _json(
            {
                "status": "error",
                "error": _redact_secrets(f"{type(exc).__name__}: {exc}", entry),
            },
            status_code=502,
        )
    tools = result.get(name, [])
    return _json(
        {
            "status": "ok",
            "server": name,
            "toolCount": len(tools),
            "tools": [getattr(tool, "name", str(tool)) for tool in tools],
        }
    )


MCP_CONNECTION_ROUTES = [
    Route("/api/mcp/connections", list_mcp_connections, methods=["GET"]),
    Route("/api/mcp/connections", install_mcp_connection, methods=["POST"]),
    Route("/api/mcp/connections/{name}", update_mcp_connection, methods=["PUT"]),
    Route("/api/mcp/connections/{name}", delete_mcp_connection, methods=["DELETE"]),
    Route("/api/mcp/connections/{name}/test", test_mcp_connection, methods=["POST"]),
]
