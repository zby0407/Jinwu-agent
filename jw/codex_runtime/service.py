"""Runtime service that adapts Codex app-server threads to JW's web API."""

from __future__ import annotations

import asyncio
import json
import os
import sqlite3
import threading
import time
import tomllib
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any

from jw.data_objects import OBJECTS
from jw.file_mentions import resolve_file_mentions
from jw.model_accounts import (
    CUSTOM,
    AccountError,
    is_named,
    is_scoped_model,
    require_account,
)
from jw.workspace_git import checkpoint_workspace_git, ensure_workspace_git

from .chatgpt import CHATGPT, ChatGPTSession, require_local_chat
from .client import CodexAppServerClient, CodexRpcError
from .hook import _bot_instructions, _update_research_question
from .network import requested_network as _user_requested_network_access
from .object_mentions import prepare_datasets, resolve_mentions, split_mentions
from .reference_reader import missing_reads, new_access
from . import agent_settings, expert_dispatch
from .project_experts import collaboration, network_request
from .tool_menu import progressive_enabled, thread_tools
from .process import (
    MIN_CODEX_VERSION,
    RUNTIME_SIGNATURE,
    runtime_signature,
    CodexAppServerError,
    CodexAppServerProcess,
    default_runtime_state_dir,
    migrate_legacy_sessions,
)
from .inbox import record_event
from .research_control import save_scope, turn_scope


class CodexRuntimeError(RuntimeError):
    pass


class ReferenceReadError(CodexRuntimeError):
    """A selected conversation or project cannot supply original material."""


class DatasetReadError(CodexRuntimeError):
    """A selected dataset could not be verified before the model started."""


MIN_AUTO_COMPACT_TOKENS = 32_000
MAX_AUTO_COMPACT_TOKENS = 2_000_000
_COMPACT_LIMIT_KEY = "model_auto_compact_token_limit"


def _is_missing_codex_thread_error(error: Exception) -> bool:
    text = str(error).lower()
    return "no rollout found" in text or "thread not found" in text


class UnsupportedCodexModelError(CodexRuntimeError):
    pass


def _provider_id(provider: str | None) -> str:
    normalized = (provider or "").strip().lower()
    if normalized in {CUSTOM, "openai-compatible", "custom"}:
        return "custom"
    if normalized in {"openai", "codex"}:
        return "openai"
    if is_named(normalized):
        return normalized
    raise UnsupportedCodexModelError(
        f"Codex runtime does not support JW model provider '{provider}'. Select an OpenAI-compatible custom model or an OpenAI model."
    )


def map_jw_model(provider: str | None, model: str | None) -> tuple[str, str] | None:
    """Map a JW model selection to a Codex provider/model pair.

    JW's ``custom-openai`` deployments in this product use the local
    OpenAI-compatible gateway. Codex already exposes that gateway as its
    ``custom`` provider. Other providers are deliberately rejected instead of
    silently switching the user to a different model.
    """
    if not model:
        return None
    normalized = _provider_id(provider)
    if normalized != "openai":
        # OpenCode Go exposes OpenAI Responses models under unscoped upstream
        # ids (for example kimi-k3). JW keeps the account-scoped spelling
        # opencode-go/<model> in its own configuration so model selection stays
        # unambiguous, then strips that routing prefix before calling Codex.
        if model.startswith("opencode-go/"):
            return normalized, model.split("/", 1)[1]
        # This product's custom OpenAI-compatible gateway exposes provider-scoped
        # model ids (for example autoclaw-cn/zai_auto). Legacy short picker names
        # such as qwen3.7-plus are not valid upstream Responses API model ids;
        # rejecting them here prevents a long series of opaque stream retries.
        if not is_scoped_model(model):
            raise UnsupportedCodexModelError(
                f"Codex runtime requires a provider-scoped custom model id (provider/model), got '{model}'. Select a provider-scoped model such as autoclaw-cn/zai_auto."
            )
    return normalized, model


def _chat_model(record, provider, model):
    if record and (record.get("provider") == CHATGPT) != (provider == CHATGPT):
        raise UnsupportedCodexModelError(
            "ChatGPT 与 API 使用独立会话，请新建会话切换。"
        )
    if provider == CHATGPT:
        require_local_chat()
        if not model:
            raise UnsupportedCodexModelError("请选择 ChatGPT 的 Codex 模型。")
        return "openai", model
    return map_jw_model(provider, model)


def _model_params(mapped: tuple[str, str] | None) -> dict[str, str]:
    return {"modelProvider": mapped[0], "model": mapped[1]} if mapped else {}


def _check_response(response: dict, mapped: tuple[str, str] | None) -> None:
    if mapped and response.get("modelProvider") != mapped[0]:
        raise UnsupportedCodexModelError("执行服务未确认所选模型账号，已取消请求。")


def _workspace_permissions(cwd: str) -> dict[str, Any]:
    root = Path(cwd)
    if root.parent.name != "runs" and not (root / "inputs").is_dir():
        return {}
    filesystem: dict[str, Any] = {
        ":root": "read",
        ":workspace_roots": {".": "write", "inputs": "read", OBJECTS: "read"},
        ":tmpdir": "write",
        ":slash_tmp": "write",
    }
    if root.parent.name == "runs":
        filesystem[str((root.parent.parent / "shared/data").resolve())] = "read"
    return {
        "config": {
            "default_permissions": "jw-local",
            "permissions": {
                name: {"filesystem": filesystem, "network": {"enabled": online}}
                for name, online in (("jw-local", False), ("jw-online", True))
            },
        }
    }


def _text_from_user_content(content: Any) -> str:
    if not isinstance(content, list):
        return ""
    parts: list[str] = []
    for item in content:
        if (
            isinstance(item, dict)
            and item.get("type") == "text"
            and isinstance(item.get("text"), str)
        ):
            parts.append(item["text"])
    return "".join(parts)


def _item_message(item: dict[str, Any]) -> dict[str, Any] | None:
    item_type = item.get("type")
    item_id = str(item.get("id") or uuid.uuid4())
    if item_type == "userMessage":
        return {
            "type": "human",
            "id": item_id,
            "content": _text_from_user_content(item.get("content")),
        }
    if item_type == "agentMessage":
        return {"type": "ai", "id": item_id, "content": str(item.get("text") or "")}
    return None


class CodexRuntimeService:
    """Owns the app-server connection, thread mapping, event log and approvals."""

    def __init__(self, state_dir: Path | None = None):
        # ``JW_CODEX_RUNTIME_STATE_DIR`` isolates a whole deployment's runtime
        # state (mappings, events, capability token) from the default config
        # root. The MCP bridge already honours the same variable; the service
        # must too, or an "isolated" server silently shares — and rewrites —
        # the default runtime-state.json.
        if state_dir is None:
            env_dir = os.environ.get("JW_CODEX_RUNTIME_STATE_DIR", "").strip()
            state_dir = Path(env_dir).expanduser() if env_dir else None
        self.state_dir = state_dir or default_runtime_state_dir()
        self.state_path = self.state_dir / "runtime-state.json"
        self.process = CodexAppServerProcess(state_dir=self.state_dir)
        self.chatgpt = ChatGPTSession(self)
        self.client: CodexAppServerClient | None = None
        self._lock = asyncio.Lock()
        self._threads: dict[str, dict[str, Any]] = {}
        self._events: dict[str, list[dict[str, Any]]] = {}
        self._inbox: dict[str, list[dict[str, Any]]] = {}
        self._messages: dict[str, list[dict[str, Any]]] = {}
        self._items: dict[str, list[dict[str, Any]]] = {}
        self._subscribers: dict[str, set[asyncio.Queue[dict[str, Any]]]] = {}
        self._active_turns: dict[str, str] = {}
        self._starting_turns: set[str] = set()
        self._reference_checks: dict[str, dict] = {}
        self.configuring = False
        self._opening_threads: set[str] = set()
        self._turn_completion_waiters: dict[tuple[str, str], asyncio.Event] = {}
        self._token_usage: dict[str, dict[str, Any]] = {}
        self._pending_approvals: dict[str, dict[str, Any]] = {}
        self._approval_waiters: dict[str, asyncio.Future[dict[str, Any]]] = {}
        self._loaded_codex_threads: set[str] = set()
        self._collab_hydration_tasks: set[asyncio.Task[None]] = set()
        self._collab_hydration_keys: set[tuple[str, str]] = set()
        self._collab_hydrated_terminal: set[tuple[str, str]] = set()
        self._workspace_git_checkpoint_tasks: set[asyncio.Task[None]] = set()
        self._message_scrubbers: dict[tuple[str, str], Any] = {}
        self._last_save = 0.0
        self._save_dirty = False
        self._save_task: asyncio.Task[None] | None = None
        self._save_lock = threading.Lock()
        self._seq = 0
        self._load_state()

    def _load_state(self) -> None:
        try:
            raw = json.loads(self.state_path.read_text(encoding="utf-8"))
        except Exception:
            return
        for key in ("threads", "events", "messages", "items", "token_usage", "inbox"):
            value = raw.get(key)
            if isinstance(value, dict):
                setattr(self, f"_{key}", value)
        if isinstance(raw.get("seq"), int):
            self._seq = raw["seq"]
        # Early web builds implemented recall as a presentation-only `withdrawn`
        # flag. Recall now uses Codex thread/revert, so those legacy flags must
        # not keep user messages hidden after upgrade.
        for items in self._items.values():
            for item in items:
                if isinstance(item, dict):
                    item.pop("withdrawn", None)
        for messages in self._messages.values():
            for message in messages:
                if isinstance(message, dict):
                    message.pop("withdrawn", None)
        for thread_id in self._threads:
            relation = self._branch_relation(thread_id)
            if relation:
                relation.setdefault("rootThreadId", self._branch_path(thread_id)[-1])

    def _build_state_payload(self) -> dict[str, Any]:
        return {
            "threads": dict(self._threads),
            "events": {k: list(v[-300:]) for k, v in self._events.items()},
            "inbox": {k: list(v) for k, v in self._inbox.items()},
            "messages": {k: list(v) for k, v in self._messages.items()},
            "items": {k: list(v) for k, v in self._items.items()},
            "token_usage": dict(self._token_usage),
            "seq": self._seq,
            # Advisory only: the MCP bridge reads the persisted active turn to
            # attribute 金乌 bot tool calls to their waking batch. The service
            # itself never restores this map; live turns are runtime truth.
            "active_turns": dict(self._active_turns),
        }

    def _write_state_payload(self, payload: dict[str, Any]) -> None:
        with self._save_lock:
            self.state_dir.mkdir(parents=True, exist_ok=True)
            serialized = json.dumps(payload, ensure_ascii=False)
            tmp = self.state_path.with_name(
                f".runtime-state.{os.getpid()}.{time.monotonic_ns()}.tmp"
            )
            try:
                tmp.write_text(serialized, encoding="utf-8")
                tmp.replace(self.state_path)
            finally:
                if tmp.exists():
                    try:
                        tmp.unlink()
                    except OSError:
                        pass

    async def _flush_state_loop(self) -> None:
        try:
            while self._save_dirty:
                self._save_dirty = False
                await asyncio.sleep(2.0)
                payload = self._build_state_payload()
                await asyncio.to_thread(self._write_state_payload, payload)
                self._last_save = time.time()
        except asyncio.CancelledError:
            raise
        finally:
            self._save_task = None
            if self._save_dirty:
                try:
                    self._save_task = asyncio.create_task(self._flush_state_loop())
                except RuntimeError:
                    pass

    def _save_state(self) -> None:
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            self._write_state_payload(self._build_state_payload())
            self._last_save = time.time()
            return
        try:
            large_state = (
                self.state_path.exists() and self.state_path.stat().st_size > 512 * 1024
            )
        except OSError:
            large_state = False
        if not large_state:
            self._write_state_payload(self._build_state_payload())
            self._last_save = time.time()
            return
        self._save_dirty = True
        if self._save_task is None or self._save_task.done():
            self._save_task = asyncio.create_task(self._flush_state_loop())

    async def ensure_ready(self) -> bool:
        try:
            if await asyncio.to_thread(runtime_signature) != RUNTIME_SIGNATURE:
                return False
            await self._ensure_client()
            return True
        except Exception:
            return False

    def has_active_turns(self) -> bool:
        return bool(self._active_turns or self._starting_turns or self._opening_threads)

    async def restart_for_configuration(self) -> None:
        """Restart the owned app-server so newly saved provider credentials apply."""
        if self.has_active_turns():
            raise CodexRuntimeError(
                "有正在运行的会话轮次，请完成或停止后再保存模型配置。"
            )
        async with self._lock:
            if self.client is not None:
                await self.client.close()
                self.client = None
            self._unload_threads(subscription=False)
            await asyncio.to_thread(self.process.shutdown_owned_process)

    async def update_subagents(self, body: dict) -> dict:
        if self.configuring or self.has_active_turns():
            raise CodexRuntimeError("请等运行中的会话或配置更新结束后再保存。")
        self.configuring = True
        try:
            data = await asyncio.to_thread(
                agent_settings.prepare_change, self.state_dir, body
            )
            result = await asyncio.to_thread(agent_settings.catalog, data)
            if await self.process.healthy():
                try:
                    await self.process.confirm_idle()
                except CodexAppServerError as exc:
                    raise CodexRuntimeError("请等运行中的会话结束后再保存。") from exc
            # Both clients read their native role definitions at startup.
            await self.restart_for_configuration()
            await self.chatgpt.close()
            await asyncio.to_thread(
                agent_settings.commit_change, self.state_dir, body["revision"], data
            )
            return result
        finally:
            self.configuring = False

    async def auto_compact_settings(self) -> dict[str, Any]:
        client = await self._ensure_client()
        response = await client.request("config/read", {"includeLayers": False})
        config = response["config"]
        return {
            "tokenLimit": config.get(_COMPACT_LIMIT_KEY),
            "bodyOnly": config.get("model_auto_compact_token_limit_scope")
            == "body_after_prefix",
            "minTokens": MIN_AUTO_COMPACT_TOKENS,
            "maxTokens": MAX_AUTO_COMPACT_TOKENS,
        }

    async def set_auto_compact_limit(self, limit: int | None) -> None:
        if limit is not None and (
            type(limit) is not int
            or not MIN_AUTO_COMPACT_TOKENS <= limit <= MAX_AUTO_COMPACT_TOKENS
        ):
            raise ValueError(
                f"压缩上限须为 {MIN_AUTO_COMPACT_TOKENS:,} 至 {MAX_AUTO_COMPACT_TOKENS:,} 之间的整数。"
            )
        if self.configuring or self.has_active_turns():
            raise CodexRuntimeError("请等运行中的会话或配置更新结束后再保存。")
        client = await self._ensure_client()
        if self.configuring or self.has_active_turns():
            raise CodexRuntimeError("请等运行中的会话或配置更新结束后再保存。")
        self.configuring = True
        try:
            try:
                await self.process.confirm_idle()
            except CodexAppServerError as exc:
                raise CodexRuntimeError("请等运行中的会话结束后再保存。") from exc
            result = await client.request(
                "config/value/write",
                {
                    "keyPath": _COMPACT_LIMIT_KEY,
                    "value": limit,
                    "mergeStrategy": "replace",
                },
            )
            if result.get("status") != "ok":
                raise CodexRuntimeError(
                    "压缩上限未生效，请检查是否有更高优先级的配置。"
                )
            await self.restart_for_configuration()
        finally:
            self.configuring = False

    async def status(self) -> dict[str, Any]:
        healthy = await self.process.healthy()
        changed = await asyncio.to_thread(runtime_signature) != RUNTIME_SIGNATURE
        info = self.process.runtime_info()
        initialize = self.client.initialize_result if self.client is not None else None
        return {
            "runtime": "codex",
            "appServer": {
                "url": self.process.ws_url,
                "healthy": healthy,
                **info,
                "backendReloadRequired": changed,
            },
            "protocol": {
                "minimumCodexVersion": ".".join(
                    str(part) for part in MIN_CODEX_VERSION
                ),
                "initialize": initialize,
            },
            "ready": healthy
            and not changed
            and info.get("runtimeSignature") == RUNTIME_SIGNATURE,
            "activeTurns": dict(self._active_turns),
        }

    def _unload_threads(self, subscription: bool):
        subscription_ids = {
            row["codexThreadId"]
            for row in self._threads.values()
            if row.get("provider") == CHATGPT and row.get("codexThreadId")
        }
        if subscription:
            self._loaded_codex_threads.difference_update(subscription_ids)
        else:
            self._loaded_codex_threads.intersection_update(subscription_ids)

    async def _thread_client(self, thread_id: str | None) -> CodexAppServerClient:
        if self._threads.get(thread_id, {}).get("provider") == CHATGPT:
            return await self.chatgpt.for_chat()
        return await self._ensure_client()

    async def _ensure_client(self) -> CodexAppServerClient:
        from jw.http_api import runtime

        async with self._lock:
            if runtime.maintenance or self.configuring:
                raise CodexRuntimeError("模型配置正在更新，请稍后重试。")
            await asyncio.to_thread(
                migrate_legacy_sessions,
                self.process.codex_home,
                Path.home() / ".codex",
                [
                    str(record.get("codexThreadId") or "")
                    for record in self._threads.values()
                    if record.get("provider") != CHATGPT
                ],
            )
            url, token, restarted = await self.process.ensure_started()
            if self.client is not None and not restarted:
                return self.client
            if self.client is not None:
                await self.client.close()
                self.client = None
                self._unload_threads(subscription=False)
            client = CodexAppServerClient(url, token)
            client.on_notification(self._handle_notification)
            client.on_server_request(self._handle_server_request)
            client.on_close(self._handle_connection_closed)
            await client.connect()
            initialize_home = ""
            if isinstance(client.initialize_result, dict):
                initialize_home = str(client.initialize_result.get("codexHome") or "")
            if (
                initialize_home
                and Path(initialize_home).resolve() != self.process.codex_home
            ):
                await client.close()
                raise CodexRuntimeError(
                    f"Codex app-server is using unexpected CODEX_HOME '{initialize_home}', expected '{self.process.codex_home}'."
                )
            self.client = client
            return client

    def _jw_thread_for_codex(self, codex_thread_id: str | None) -> str | None:
        if not codex_thread_id:
            return None
        for jw_id, record in self._threads.items():
            if record.get("codexThreadId") == codex_thread_id:
                return jw_id
        return None

    def inbox_snapshot(self):
        return [
            (thread, self._threads[thread].get("cwd"), list(history))
            for thread, history in self._inbox.items()
            if thread in self._threads and self._threads[thread].get("kind") != "cron"
        ], set(self._pending_approvals)

    def _append_event(self, jw_thread_id: str, event: dict[str, Any]) -> None:
        self._seq += 1
        event = {
            "seq": self._seq,
            "threadId": jw_thread_id,
            "time": time.time(),
            **event,
        }
        self._events.setdefault(jw_thread_id, []).append(event)
        self._events[jw_thread_id] = self._events[jw_thread_id][-300:]
        if jw_thread_id in self._threads:
            self._threads[jw_thread_id]["updatedAt"] = event["time"]
            if event.get("type") in {
                "turn.completed",
                "goal.updated",
                "goal.cleared",
                "approval.requested",
                "research.settled",
            }:
                record_event(
                    self._inbox,
                    self._threads[jw_thread_id],
                    event,
                    self._items.get(jw_thread_id, []),
                    self._active_turns.get(jw_thread_id),
                )
        for queue in list(self._subscribers.get(jw_thread_id, set())):
            try:
                queue.put_nowait(event)
            except asyncio.QueueFull:
                try:
                    queue.get_nowait()
                except asyncio.QueueEmpty:
                    pass
                try:
                    queue.put_nowait(event)
                except asyncio.QueueFull:
                    pass
        now = time.time()
        if (
            not str(event.get("type") or "").endswith(".delta")
            or now - self._last_save > 1.0
        ):
            self._save_state()
            self._last_save = now

    def _upsert_item(self, jw_thread_id: str, item: dict[str, Any]) -> None:
        items = self._items.setdefault(jw_thread_id, [])
        item_id = item.get("id")
        for index, existing in enumerate(items):
            if existing.get("id") == item_id:
                merged = {**existing, **item}
                items[index] = merged
                return
        items.append(dict(item))

    def _upsert_message(self, jw_thread_id: str, message: dict[str, Any]) -> None:
        messages = self._messages.setdefault(jw_thread_id, [])
        for index, existing in enumerate(messages):
            if existing.get("id") == message.get("id"):
                messages[index] = message
                return
        messages.append(message)

    def _turn_status(self, thread_id: str, turn_id: str) -> str | None:
        record = self._threads.get(thread_id) or {}
        completed = record.get("completedTurns")
        if isinstance(completed, dict) and isinstance(completed.get(turn_id), str):
            return completed[turn_id]
        for event in reversed(self._events.get(thread_id, [])):
            if (
                event.get("type") == "turn.completed"
                and event.get("turnId") == turn_id
                and isinstance(event.get("status"), str)
            ):
                return str(event["status"])
        return None

    async def ensure_thread(
        self,
        thread_id: str,
        cwd: str,
        model: str | None,
        provider: str | None,
        approval_mode: str = "manual",
        *,
        resume_only: bool = False,
    ) -> dict[str, Any]:
        if self.configuring or thread_id in self._opening_threads:
            raise CodexRuntimeError("配置或会话正在更新，请稍后重试。")
        self._opening_threads.add(thread_id)
        try:
            return await self._open_thread(
                thread_id, cwd, model, provider, approval_mode, resume_only=resume_only
            )
        finally:
            self._opening_threads.discard(thread_id)

    async def _open_thread(
        self,
        thread_id: str,
        cwd: str,
        model: str | None,
        provider: str | None,
        approval_mode: str = "manual",
        *,
        resume_only: bool = False,
    ) -> dict[str, Any]:
        from jw.config import get_effective_config

        record = self._threads.get(thread_id)
        if record:
            provider = provider or record.get("provider")
            model = model or record.get("model")
        mapped = _chat_model(record, provider, model)
        if provider and not mapped:
            raise UnsupportedCodexModelError("请选择此账号的模型。")
        client = (
            await self.chatgpt.for_chat(model, cwd)
            if provider == CHATGPT
            else await self._ensure_client()
        )
        if mapped and (mapped[0] == "custom" or is_named(mapped[0])):
            config = await asyncio.to_thread(get_effective_config)
            try:
                require_account(config, CUSTOM if mapped[0] == "custom" else mapped[0])
            except AccountError as exc:
                raise UnsupportedCodexModelError(str(exc)) from None
            if self.process.account_revision != config.custom_openai_revision:
                raise UnsupportedCodexModelError(
                    "执行服务尚未加载最新模型账号，请重启模型服务后重试。"
                )
        try:
            # Native git is part of the task workspace contract.  It must never
            # block chat on machines without git or with a damaged repository.
            await asyncio.to_thread(
                ensure_workspace_git, Path(cwd).expanduser().resolve()
            )
        except Exception:
            pass
        # Codex binds the provider at thread creation. A loaded thread ignores
        # a different provider on resume, and turn/start only accepts the model.
        # Fork the history on an account switch, keeping the JW conversation ID.
        switching = bool(
            record
            and provider != CHATGPT
            and mapped
            and (
                not record.get("provider")
                or _provider_id(record["provider"]) != mapped[0]
            )
        )
        role = await asyncio.to_thread(
            _bot_instructions, Path(cwd).resolve(), thread_id
        )
        permissions = _workspace_permissions(cwd)
        can_refresh = callable(getattr(client, "refresh_tool_menu", None))
        role_params: dict[str, Any] = {
            "config": {
                **permissions.get("config", {}),
                **thread_tools(
                    bot=bool(role),
                    subscription=provider == CHATGPT,
                    thread_id=thread_id if can_refresh else "",
                    workspace=cwd,
                ),
            },
        }
        if role:
            role_params["developerInstructions"] = role
        missing = False
        if record and not switching:
            codex_thread_id = str(record["codexThreadId"])
            if codex_thread_id not in self._loaded_codex_threads:
                try:
                    response = await client.request(
                        "thread/resume",
                        {
                            "threadId": codex_thread_id,
                            "cwd": cwd,
                            **_model_params(mapped),
                            **role_params,
                        },
                        timeout=20,
                    )
                    _check_response(response, mapped)
                    self._loaded_codex_threads.add(codex_thread_id)
                except CodexRpcError as exc:
                    if provider == CHATGPT:
                        raise CodexRuntimeError(str(exc)) from None
                    if _is_missing_codex_thread_error(exc):
                        missing = True
                    elif mapped or (
                        "already" not in str(exc).lower()
                        and "loaded" not in str(exc).lower()
                    ):
                        raise CodexRuntimeError(
                            f"Unable to resume Codex thread: {exc}"
                        ) from exc
                    else:
                        self._loaded_codex_threads.add(codex_thread_id)
            if not missing:
                record.update({"cwd": cwd, "model": model, "provider": provider})
                self._save_state()
                return record

        if resume_only:
            raise CodexRuntimeError("无法恢复原会话，已取消压缩。")
        method = "thread/start"
        params: dict[str, Any] = {
            "cwd": cwd,
            **_model_params(mapped),
            **role_params,
        }
        if switching:
            if thread_id in self._active_turns or record.get("pendingTurnInput"):
                raise CodexRuntimeError("请等当前回复结束后再切换账号。")
            method = "thread/fork"
            params["threadId"] = record["codexThreadId"]
        else:
            if not permissions:
                params["sandbox"] = "workspace-write"
            params.update(
                approvalPolicy="never" if approval_mode == "auto" else "on-request",
                ephemeral=False,
                serviceName="jw",
            )
        try:
            response = await client.request(method, params, timeout=30)
        except CodexRpcError as exc:
            raise CodexRuntimeError(f"Codex {method} failed: {exc}") from exc
        _check_response(response, mapped)
        thread = response.get("thread") if isinstance(response, dict) else None
        codex_id = thread.get("id") if isinstance(thread, dict) else None
        if not isinstance(codex_id, str) or not codex_id:
            raise CodexRuntimeError(f"Codex {method} did not return a thread id.")
        if record:
            previous = record["codexThreadId"]
            record.setdefault("previousCodexThreadIds", []).append(previous)
            self._loaded_codex_threads.discard(previous)
        else:
            record = {"threadId": thread_id, "createdAt": time.time()}
        record.update(codexThreadId=codex_id, cwd=cwd, model=model, provider=provider)
        if provider == CHATGPT:
            record["modelOverride"] = {"model": model, "model_provider": CHATGPT}
        self._loaded_codex_threads.add(codex_id)
        self._threads[thread_id] = record
        self._save_state()
        if self._save_task is not None:
            await asyncio.shield(self._save_task)
        return record

    async def start_turn(
        self,
        thread_id: str,
        text: str,
        cwd: str,
        model: str | None,
        provider: str | None,
        approval_mode: str = "manual",
        research_mode: str | None = None,
        *,
        user_input: bool = False,
        research_followup: tuple[str, str, bool] | None = None,
    ) -> dict[str, Any]:
        if self.configuring:
            raise CodexRuntimeError("模型配置正在更新，请稍后重试。")
        if thread_id in self._starting_turns or thread_id in self._active_turns:
            raise CodexRuntimeError("This thread already has an active turn.")
        self._starting_turns.add(thread_id)
        try:
            return await self._start_turn(
                thread_id,
                text,
                cwd,
                model,
                provider,
                approval_mode,
                research_mode,
                user_input,
                research_followup,
            )
        finally:
            self._starting_turns.discard(thread_id)

    async def _start_turn(
        self,
        thread_id: str,
        text: str,
        cwd: str,
        model: str | None,
        provider: str | None,
        approval_mode: str = "manual",
        research_mode: str | None = None,
        user_input: bool = False,
        research_followup: tuple[str, str, bool] | None = None,
    ) -> dict[str, Any]:
        from jw.bot.research import swarm_command

        if not text.strip():
            raise CodexRuntimeError("Message text is required.")
        if await asyncio.to_thread(runtime_signature) != RUNTIME_SIGNATURE:
            raise CodexRuntimeError(
                "金乌运行代码已更新，请先重启后端以加载最新研究指令。"
            )
        workspace = Path(cwd).expanduser().resolve()
        # Keep the compact selection for display/replay. Scope and consent must
        # depend on the question alone, never a title or a previous conversation.
        display_text = text
        current = self._threads.get(thread_id, {})
        # An edit or a regenerated answer replays a user message as the first
        # turn of its fork. Scheduled tasks and agent wakeups cannot attach chats.
        replay = not current.get("turnInputs") and (
            (current.get("branch") or {}).get("kind") == "edit"
            or current.get("regeneration")
        )
        mentions = []
        if user_input or (replay and not research_followup):
            text, mentions = split_mentions(text)
        previous = current.get("researchScope", {})
        try:
            command = swarm_command(text) if user_input else None
            if research_followup:
                from .research_control import stale

                scope_id, batch, allow_review = research_followup
                if (
                    previous.get("scope_id") != scope_id
                    or previous.get("thread_id") != thread_id
                    or not previous.get("research")
                    or previous.get("mode") not in {"execute", "followup"}
                    or previous.get("retired")
                    or user_input
                    or await asyncio.to_thread(stale, previous, workspace)
                ):
                    raise CodexRuntimeError("原研究授权已变化，取消自动跟进。")
                scope = {
                    **previous,
                    "mode": "followup",
                    "allow_review": allow_review,
                    "wake_batch": batch,
                }
            else:
                scope = await asyncio.to_thread(
                    turn_scope,
                    workspace,
                    thread_id,
                    text,
                    previous,
                    command=command,
                    user_input=user_input,
                )
            if scope.get("flare_swarm"):
                if not model or not provider:
                    raise ValueError("并行研究需要显式选择模型")
                scope["flare_planner"] = [provider, model]
            if scope.get("flare_reuse"):
                from .flare_replay import selected, selected_study

                baseline = selected(self.state_dir, workspace.parent.parent)
                scope["flare_baseline"] = baseline.name if baseline else None
                if scope.get("flare_investigate") and baseline:
                    study = selected_study(baseline)
                    scope["flare_study"] = study.name if study else None
        except (ValueError, OSError, sqlite3.Error) as exc:
            raise CodexRuntimeError(f"无法确认当前任务授权：{exc}") from exc
        versions = {} if research_followup else scope.get("dataset_versions") or {}
        if versions:
            # Only a validated task dispatch can supply these version pins.
            mentions = [
                {"kind": "dataset", "id": key, "title": key} for key in versions
            ]
        sources = {} if research_followup else scope.get("reference_sources") or {}
        for source in sources:
            kind, _, key = source.partition(":")
            mentions.append({"kind": kind, "id": key, "title": key})
        datasets = {}
        references = None
        if mentions:
            try:
                datasets = await asyncio.to_thread(
                    prepare_datasets, mentions, text, versions
                )
            except (ValueError, OSError) as exc:
                raise DatasetReadError(str(exc)) from exc
            if any(r["kind"] != "dataset" for r in mentions):
                from .research_control import tool_denial

                if scope.get("retired") or tool_denial(
                    scope, workspace, "jw_reference_read"
                ):
                    raise ReferenceReadError(
                        "当前任务模式不允许读取会话或项目资料，请在普通对话中引用。"
                    )
                references = new_access(text)
            try:
                evidence, warnings = await asyncio.to_thread(
                    resolve_mentions,
                    mentions,
                    thread_id,
                    dict(self._threads),
                    dict(self._items),
                    datasets=datasets,
                    access=references,
                    question=scope.get("goal", text) if sources else text,
                )
            except (ValueError, OSError, sqlite3.Error) as exc:
                raise ReferenceReadError(str(exc)) from exc
            if references and sources:
                for source, required in sources.items():
                    targets = references["required"][source]
                    references["required"][source] = list(
                        dict.fromkeys([*required, *targets])
                    )
        if thread_id in self._active_turns:
            raise CodexRuntimeError("This thread already has an active turn.")
        record = await self.ensure_thread(
            thread_id,
            cwd,
            model,
            provider,
            approval_mode,
            **({"resume_only": True} if research_followup else {}),
        )
        client = (
            await self.chatgpt.for_chat()
            if record.get("provider") == CHATGPT
            else await self._ensure_client()
        )
        mode = research_mode or record.get("researchMode") or "explore"
        if mode not in {"explore", "rigorous"}:
            raise CodexRuntimeError("researchMode must be explore or rigorous.")
        from jw.research_mode import write_review

        settings = agent_settings.read_settings(self.state_dir)
        if mode == "rigorous" and "critic-agent" not in agent_settings.enabled_ids(
            settings
        ):
            raise CodexRuntimeError(
                "严谨模式需要独审，请在设置的子 Agent 页启用独审，或切换为探索模式。"
            )
        record["researchMode"] = mode
        if record.get("provider") == CHATGPT:
            provider, model = CHATGPT, record["model"]
        mapped = _chat_model(record, provider, model)
        home = (
            self.state_dir / "chatgpt-home"
            if provider == CHATGPT
            else self.process.codex_home
        )
        critic_config = home / "agents" / "critic-agent.toml"
        critic_route = (
            tomllib.loads(critic_config.read_text()) if critic_config.is_file() else {}
        )
        parent_model = mapped[1] if mapped else record.get("model")
        critic_model = critic_route.get("model") or parent_model
        review = {
            "mode": mode,
            "review_id": uuid.uuid4().hex,
            "thread_id": thread_id,
            "session_id": record["codexThreadId"],
            "question": text,
            "status": "pending",
            "producer_model": parent_model,
            "critic_model": critic_model,
            "heterogeneous": bool(
                parent_model and critic_model and parent_model != critic_model
            ),
        }
        write_review(cwd, review)
        experts = (
            collaboration(workspace, thread_id, text, scope, settings, review)
            if user_input
            else None
        )
        names = experts["names"] if experts else []
        _, prompt_text, mention_warnings = resolve_file_mentions(
            text, cwd, **({"experts": names} if names else {})
        )
        if mentions:
            prompt_text += evidence
            mention_warnings.extend(warnings)
        request = network_request(text, experts["roles"]) if names else command or text
        try:
            # UserPromptSubmit performs the full runtime/memory/Wiki context
            # injection inside Codex. This service-side metadata write is a
            # deterministic fallback and is intentionally not duplicated here.
            _update_research_question(Path(cwd).expanduser().resolve(), text)
        except Exception:
            pass
        approval_policy = "never"
        online = (
            scope.get("mode", "execute") == "execute"
            and not scope.get("retired")
            and _user_requested_network_access(request)
        )
        # Codex retains effort across turns. Explicitly restore the configured
        # default when a conversation stops overriding it.
        effort = record.get("reasoningEffort")
        if not effort:
            from jw.config import get_effective_config

            config = await asyncio.to_thread(get_effective_config)
            effort = config.reasoning_effort or "high"
        params: dict[str, Any] = {
            "threadId": record["codexThreadId"],
            "input": [{"type": "text", "text": prompt_text}],
            "effort": effort,
            "approvalPolicy": approval_policy,
        }
        if scope.get("mode") in {
            "review",
            "clarify",
            "schedule",
            "followup",
        } or scope.get("flare_investigate"):
            params["sandboxPolicy"] = {"type": "readOnly", "networkAccess": False}
        elif "config" in _workspace_permissions(cwd):
            params["permissions"] = "jw-online" if online else "jw-local"
        else:
            params["sandboxPolicy"] = {
                "type": "workspaceWrite",
                "writableRoots": [cwd],
                "networkAccess": online,
            }
        if mapped:
            params["model"] = mapped[1]
            if provider != CHATGPT:
                params["modelProvider"] = mapped[0]

        def bind_turn():
            from jw.tasks.inputs import uploaded_paths

            save_scope(
                self.state_dir,
                workspace,
                scope,
                session_id=params["threadId"],
                thread_id=thread_id,
                network=params.get("permissions") == "jw-online"
                or bool(params.get("sandboxPolicy", {}).get("networkAccess")),
                question=scope.get("goal") or text,
                request=command or text,
                uploads=scope.get("inputs") or uploaded_paths(text),
                references=references,
                dataset_files={
                    key: row["raw_data"]
                    for key, row in datasets.items()
                    if "raw_data" in row
                },
                experts=experts,
            )

        async def start_bound_turn():
            refresh = getattr(client, "refresh_tool_menu", None)
            if cwd and progressive_enabled() and callable(refresh):
                try:
                    await refresh(params["threadId"])
                except TimeoutError as exc:
                    raise CodexRuntimeError("加载本轮工具目录超时，请重试。") from exc
            return await client.request("turn/start", params, timeout=30)

        await asyncio.to_thread(bind_turn)
        self._reference_checks.pop(thread_id, None)
        if references and references["required"]:
            self._reference_checks[thread_id] = references
        if (scope or previous) and not (
            scope.get("swarm_action") and scope.get("mode") == "notification"
        ):
            record["researchScope"] = scope
            if not research_followup:
                record.pop("evidenceReview", None)
                record.pop("researchWake", None)
        record["pendingTurnInput"] = display_text
        try:
            try:
                response = await start_bound_turn()
            except CodexRpcError as exc:
                if research_followup or not _is_missing_codex_thread_error(exc):
                    raise
                self._loaded_codex_threads.discard(str(record["codexThreadId"]))
                record = await self.ensure_thread(
                    thread_id, cwd, model, provider, approval_mode
                )
                params["threadId"] = record["codexThreadId"]
                if review["session_id"] != params["threadId"]:
                    write_review(cwd, {**review, "status": "failed", "error": str(exc)})
                    review["session_id"] = params["threadId"]
                    write_review(cwd, review)
                    await asyncio.to_thread(bind_turn)
                response = await start_bound_turn()
        except (CodexRpcError, CodexRuntimeError) as exc:
            record.pop("pendingTurnInput", None)
            self._reference_checks.pop(thread_id, None)
            write_review(
                cwd,
                {
                    "mode": mode,
                    "thread_id": thread_id,
                    "session_id": record["codexThreadId"],
                    "status": "failed",
                    "level": "证据不足",
                    "error": str(exc),
                },
            )
            raise CodexRuntimeError(f"Unable to start Codex turn: {exc}") from exc
        turn = response.get("turn") if isinstance(response, dict) else None
        turn_id = turn.get("id") if isinstance(turn, dict) else None
        if not isinstance(turn_id, str) or not turn_id:
            raise CodexRuntimeError("Codex turn/start did not return a turn id.")
        if research_followup:
            record["researchWake"] = scope["wake_batch"]
        self._active_turns[thread_id] = turn_id
        # turn/completed may already have been processed while the turn/start
        # RPC was still in flight (fast-failing turns). The completion handler
        # could not clear the entry because registration had not happened yet;
        # without this check the zombie registration would block every future
        # turn on this thread and wedge anyone waiting on activeTurnId.
        for event in reversed(self._events.get(thread_id, [])[-50:]):
            if event.get("type") != "turn.completed":
                continue
            if event.get("turnId") == turn_id:
                self._active_turns.pop(thread_id, None)
            break
        turn_inputs = record.setdefault("turnInputs", {})
        if isinstance(turn_inputs, dict):
            turn_inputs[turn_id] = display_text
            while len(turn_inputs) > 80:
                turn_inputs.pop(next(iter(turn_inputs)))
        record.pop("pendingTurnInput", None)
        self._append_event(thread_id, {"type": "turn.started", "turnId": turn_id})
        self._save_state()
        if (references or scope.get("mode") == "schedule") and self._save_dirty:
            await asyncio.to_thread(
                self._write_state_payload, self._build_state_payload()
            )
        return {
            "threadId": thread_id,
            "turnId": turn_id,
            "codexThreadId": record["codexThreadId"],
            "mentionWarnings": mention_warnings,
        }

    async def interrupt_turn(
        self, thread_id: str, turn_id: str | None = None
    ) -> dict[str, Any]:
        client = await self._thread_client(thread_id)
        record = self._threads.get(thread_id)
        if not record:
            raise CodexRuntimeError("Unknown Codex thread.")
        active = turn_id or self._active_turns.get(thread_id)
        if not active:
            return {"threadId": thread_id, "interrupted": False}
        try:
            await client.request(
                "turn/interrupt",
                {"threadId": record["codexThreadId"], "turnId": active},
                timeout=15,
            )
        except CodexRpcError as exc:
            raise CodexRuntimeError(f"Unable to interrupt Codex turn: {exc}") from exc
        return {"threadId": thread_id, "turnId": active, "interrupted": True}

    def _thread_status(self, thread_id: str) -> str:
        if thread_id in self._active_turns or thread_id in self._starting_turns:
            return "busy"
        if any(
            value.get("jwThreadId") == thread_id
            for value in self._pending_approvals.values()
        ):
            return "interrupted"
        for event in reversed(self._events.get(thread_id, [])):
            if event.get("type") == "turn.completed":
                if event.get("status") == "interrupted":
                    return "interrupted"
                if event.get("error"):
                    return "error"
                return "idle"
        return "idle"

    def list_threads(
        self, limit: int = 20, offset: int = 0, status: str | None = None
    ) -> list[dict[str, Any]]:
        rows: list[dict[str, Any]] = []
        for thread_id, record in self._threads.items():
            if record.get("kind") == "cron":
                continue
            messages = self._messages.get(thread_id, [])
            first_human = next((m for m in messages if m.get("type") == "human"), None)
            first_ai = next(
                (
                    m
                    for m in messages
                    if m.get("type") == "ai" and str(m.get("content") or "").strip()
                ),
                None,
            )
            row_status = self._thread_status(thread_id)
            rows.append(
                {
                    "id": thread_id,
                    "codexThreadId": record.get("codexThreadId"),
                    "updatedAt": record.get("updatedAt")
                    or record.get("createdAt")
                    or 0,
                    "status": row_status,
                    "kind": record.get("kind") or "chat",
                    "title": record.get("title")
                    or str((first_human or {}).get("content") or "")[:80]
                    or f"任务 {thread_id[:8]}",
                    "description": str((first_ai or {}).get("content") or "")[:160],
                    "pinned": record.get("pinned") is True,
                    "needsUserInput": any(
                        request.get("jwThreadId") == thread_id
                        for request in self._pending_approvals.values()
                    ),
                    "titleSource": record.get("titleSource"),
                    "titleGenerationStatus": record.get("titleGenerationStatus"),
                    "modelOverride": record.get("modelOverride"),
                    "cwd": record.get("cwd"),
                }
            )
        if status:
            rows = [row for row in rows if row["status"] == status]
        rows.sort(key=lambda row: float(row.get("updatedAt") or 0), reverse=True)
        return rows[offset : offset + limit]

    def update_thread_metadata(
        self, thread_id: str, patch: dict[str, Any]
    ) -> dict[str, Any]:
        record, _ = self.update_thread_metadata_with_result(thread_id, patch)
        return record

    def update_thread_metadata_with_result(
        self, thread_id: str, patch: dict[str, Any]
    ) -> tuple[dict[str, Any], bool]:
        record = self._threads.get(thread_id)
        if record is None:
            raise CodexRuntimeError("Unknown Codex thread.")
        override = patch.get("modelOverride")
        if (
            "modelOverride" in patch
            and record.get("provider") == CHATGPT
            and override is None
        ):
            raise UnsupportedCodexModelError("请新建会话使用默认 API 账号。")
        if override is not None:
            if not isinstance(override, dict) or not isinstance(
                override.get("model"), str
            ):
                raise CodexRuntimeError("模型选择无效。")
            provider = override.get("model_provider", record.get("provider"))
            if not isinstance(provider, str) or not override["model"].strip():
                raise CodexRuntimeError("模型选择无效。")
            _chat_model(record, provider, override["model"])
            patch = {
                **patch,
                "modelOverride": {
                    "model": override["model"],
                    "model_provider": provider,
                },
            }
        expected_operation_id = patch.get("expectedTitleOperationId")
        protect_user_title = patch.get("protectUserTitle") is True
        if expected_operation_id is not None and (
            record.get("titleOperationId") != expected_operation_id
            or (protect_user_title and record.get("titleSource") == "user")
        ):
            return dict(record), False
        if patch.get("claimTitleGeneration") is True:
            source = record.get("titleSource")
            title = record.get("title")
            status = record.get("titleGenerationStatus")
            if (
                source == "user"
                or (
                    isinstance(title, str)
                    and title.strip()
                    and source not in {"preview", "generated"}
                )
                or status in {"pending", "generated", "failed"}
            ):
                return dict(record), False

        if "researchMode" in patch and patch["researchMode"] not in (
            "explore",
            "rigorous",
        ):
            raise CodexRuntimeError("researchMode must be explore or rigorous.")
        if patch.get("reasoningEffort") not in (
            None,
            "none",
            "minimal",
            "low",
            "medium",
            "high",
            "xhigh",
        ):
            raise CodexRuntimeError("Invalid reasoningEffort.")
        for key in (
            "title",
            "pinned",
            "modelOverride",
            "researchMode",
            "reasoningEffort",
            "kind",
            "titleSource",
            "titleGenerationStatus",
            "titleOperationId",
        ):
            if key in patch:
                record[key] = patch[key]
        # Metadata edits (title, pin, model override) do not represent thread
        # activity; only Codex events advance updatedAt and sidebar ordering.
        self._save_state()
        return dict(record), True

    def thread_title_metadata(self, thread_id: str) -> dict[str, Any]:
        record = self._threads.get(thread_id)
        if record is None:
            raise CodexRuntimeError("Unknown Codex thread.")
        return {
            key: record[key]
            for key in (
                "title",
                "titleSource",
                "titleGenerationStatus",
                "titleOperationId",
                "pinned",
                "modelOverride",
                "researchMode",
                "reasoningEffort",
                "model",
                "provider",
            )
            if key in record
        }

    async def revert_message(self, thread_id: str, message_id: str) -> dict[str, Any]:
        """Revert durable conversation history to just before the user message's turn.

        Codex ``thread/revert`` rewrites the provider-visible conversation history;
        it does not restore files changed by the reverted turn. Local JW state is
        truncated to the same prefix so refresh and restart show one consistent
        history.
        """
        if thread_id in self._active_turns:
            raise CodexRuntimeError(
                "Cannot revert while this thread has an active turn."
            )
        record = self._threads.get(thread_id)
        if not record:
            raise CodexRuntimeError("Unknown Codex thread.")
        items = self._items.get(thread_id, [])
        target_index = next(
            (
                index
                for index, item in enumerate(items)
                if item.get("id") == message_id and item.get("type") == "userMessage"
            ),
            None,
        )
        if target_index is None:
            raise CodexRuntimeError("Unknown user message.")
        target = items[target_index]
        turn_id = target.get("turnId")
        if not isinstance(turn_id, str) or not turn_id:
            raise CodexRuntimeError(
                "This message predates turn tracking and cannot be reverted safely."
            )
        original_text = _text_from_user_content(target.get("content"))

        client = await self._thread_client(thread_id)
        await self.ensure_thread(
            thread_id,
            str(record.get("cwd") or ""),
            record.get("model") if isinstance(record.get("model"), str) else None,
            record.get("provider") if isinstance(record.get("provider"), str) else None,
        )
        try:
            response = await client.request(
                "thread/revert",
                {"threadId": record["codexThreadId"], "beforeTurnId": turn_id},
                timeout=30,
            )
        except CodexRpcError as exc:
            raise CodexRuntimeError(f"Unable to revert Codex thread: {exc}") from exc

        turn_indexes = [
            index for index, item in enumerate(items) if item.get("turnId") == turn_id
        ]
        cutoff = min(turn_indexes) if turn_indexes else target_index
        removed_items = items[cutoff:]
        removed_turn_ids = {
            str(item.get("turnId"))
            for item in removed_items
            if isinstance(item.get("turnId"), str)
        }
        self._items[thread_id] = items[:cutoff]
        rebuilt_messages: list[dict[str, Any]] = []
        for item in self._items[thread_id]:
            message = _item_message(item)
            if message is not None:
                rebuilt_messages.append(message)
        self._messages[thread_id] = rebuilt_messages
        turn_inputs = record.get("turnInputs")
        if isinstance(turn_inputs, dict):
            for removed_turn_id in removed_turn_ids:
                turn_inputs.pop(removed_turn_id, None)
        self._append_event(
            thread_id,
            {
                "type": "thread.reverted",
                "messageId": message_id,
                "turnId": turn_id,
                "text": original_text,
            },
        )
        self._save_state()
        return {
            "threadId": thread_id,
            "messageId": message_id,
            "turnId": turn_id,
            "text": original_text,
            "reverted": True,
            "response": response,
        }

    async def withdraw_message(self, thread_id: str, message_id: str) -> dict[str, Any]:
        return await self.revert_message(thread_id, message_id)

    async def edit_message(
        self,
        thread_id: str,
        message_id: str,
        text: str,
        cwd: str,
        model: str | None,
        provider: str | None,
        approval_mode: str = "manual",
    ) -> dict[str, Any]:
        if not text.strip():
            raise CodexRuntimeError("Message text is required.")
        _chat_model(self._threads.get(thread_id), provider, model)
        if thread_id in self._active_turns or thread_id in self._starting_turns:
            raise CodexRuntimeError("Cannot edit while this thread has an active turn.")
        record = self._threads.get(thread_id)
        if record is None:
            raise CodexRuntimeError("Unknown Codex thread.")
        if (
            Path(cwd).expanduser().resolve()
            != Path(record["cwd"]).expanduser().resolve()
        ):
            raise CodexRuntimeError("The edit workspace differs from this thread.")
        items = self._items.get(thread_id, [])
        index = next(
            (
                i
                for i, item in enumerate(items)
                if item.get("id") == message_id and item.get("type") == "userMessage"
            ),
            None,
        )
        if index is None:
            raise CodexRuntimeError("Unknown user message.")
        turn_id = items[index].get("turnId")
        if not isinstance(turn_id, str) or not turn_id:
            raise CodexRuntimeError("This message has no safe Codex turn checkpoint.")
        cutoff = next(
            i for i, item in enumerate(items) if item.get("turnId") == turn_id
        )
        previous_turn = next(
            (
                item["turnId"]
                for item in reversed(items[:cutoff])
                if isinstance(item.get("turnId"), str)
            ),
            None,
        )
        child = await self._create_fork_record(thread_id, previous_turn, items[:cutoff])
        child["branch"] = {
            "sourceThreadId": thread_id,
            "rootThreadId": self._branch_path(thread_id)[-1],
            "messageId": message_id,
            "sourceTurnId": turn_id,
            "kind": "edit",
        }
        self._save_state()
        try:
            started = await self.start_turn(
                child["threadId"], text, cwd, model, provider, approval_mode
            )
        except Exception as exc:
            child["branch"]["startError"] = type(exc).__name__
            self._save_state()
            raise
        return {
            "threadId": child["threadId"],
            **started,
            "revertedTurnId": turn_id,
            "editedMessageId": message_id,
        }

    def _branch_relation(self, thread_id: str) -> dict[str, Any]:
        record = self._threads.get(thread_id) or {}
        branch = record.get("branch") or record.get("regeneration")
        return branch if isinstance(branch, dict) else {}

    def _branch_path(self, thread_id: str) -> list[str]:
        path = [thread_id]
        while parent := self._branch_relation(path[-1]).get("sourceThreadId"):
            if not isinstance(parent, str) or parent in path:
                break
            path.append(parent)
        root = self._branch_relation(thread_id).get("rootThreadId")
        if isinstance(root, str) and root not in path:
            path.append(root)
        return path

    def branches(self, thread_id: str) -> dict[str, Any]:
        if thread_id not in self._threads:
            raise CodexRuntimeError("Unknown Codex thread.")
        active_path = self._branch_path(thread_id)
        root = active_path[-1]
        rows = []
        groups: dict[tuple[str, str], list[str]] = {}
        for candidate, record in self._threads.items():
            if self._branch_path(candidate)[-1] != root:
                continue
            relation = self._branch_relation(candidate)
            parent = relation.get("sourceThreadId")
            message_id = relation.get("messageId")
            rows.append(
                {
                    "branchId": candidate,
                    "threadId": candidate,
                    "parentThreadId": parent,
                    "messageId": message_id,
                    "kind": relation.get("kind", "regenerate")
                    if parent
                    else "original",
                    "createdAt": record.get("createdAt"),
                }
            )
            if parent in self._threads and isinstance(message_id, str):
                groups.setdefault((parent, message_id), [parent]).append(candidate)
        metadata: dict[str, dict[str, Any]] = {}
        current_items = self._items.get(thread_id, [])
        checkpoints: dict[tuple[Any, ...], tuple[str, str, list[str]]] = {}
        for (parent, source_id), options in groups.items():
            source_items = self._items.get(parent, [])
            source_index = next(
                (
                    i
                    for i, item in enumerate(source_items)
                    if item.get("id") == source_id
                ),
                None,
            )
            if source_index is None:
                continue
            source_item = source_items[source_index]
            cutoff = next(
                i
                for i, item in enumerate(source_items)
                if item.get("turnId") == source_item.get("turnId")
            )
            prompt = ""
            if source_item.get("type") == "agentMessage":
                prompt = next(
                    (
                        _text_from_user_content(item.get("content"))
                        for item in source_items[cutoff:]
                        if item.get("turnId") == source_item.get("turnId")
                        and item.get("type") == "userMessage"
                    ),
                    "",
                )
            signature = (
                tuple(item.get("id") for item in source_items[:cutoff]),
                source_item.get("type"),
                prompt,
            )
            existing = checkpoints.get(signature)
            if existing:
                existing[2].extend(
                    value for value in options if value not in existing[2]
                )
            else:
                checkpoints[signature] = (parent, source_id, list(options))
        for signature, (parent, source_id, options) in checkpoints.items():
            branch = next((value for value in active_path if value in options), None)
            if branch is None:
                continue
            source_items = self._items[parent]
            source_item = next(
                item for item in source_items if item.get("id") == source_id
            )
            cutoff = next(
                i
                for i, item in enumerate(source_items)
                if item.get("turnId") == source_item.get("turnId")
            )
            if [item.get("id") for item in current_items[:cutoff]] != [
                item.get("id") for item in source_items[:cutoff]
            ] or len(current_items) <= cutoff:
                continue
            current_turn = current_items[cutoff].get("turnId")
            if source_item.get("type") == "agentMessage":
                current_prompt = next(
                    (
                        _text_from_user_content(item.get("content"))
                        for item in current_items[cutoff:]
                        if item.get("turnId") == current_turn
                        and item.get("type") == "userMessage"
                    ),
                    "",
                )
                if current_prompt != signature[2]:
                    continue
            candidates = [
                item
                for item in current_items[cutoff:]
                if item.get("turnId") == current_turn
                and item.get("type") == source_item.get("type")
            ]
            if not candidates:
                continue
            selected = candidates[-1]
            if branch == parent and selected.get("id") != source_id:
                continue
            versions = metadata.setdefault(
                selected["id"],
                {"messageId": selected["id"], "branchOptions": []},
            )
            versions["branchOptions"] = list(
                dict.fromkeys(versions["branchOptions"] + options)
            )
            versions["branch"] = next(
                value for value in active_path if value in versions["branchOptions"]
            )
        return {
            "threadId": thread_id,
            "rootThreadId": root,
            "branches": rows,
            "messageBranches": list(metadata.values()),
        }

    def select_branch(self, thread_id: str, branch_id: str) -> dict[str, Any]:
        family = self.branches(thread_id)
        if branch_id not in {row["branchId"] for row in family["branches"]}:
            raise CodexRuntimeError("Unknown branch in this conversation.")
        if thread_id in self._active_turns or thread_id in self._starting_turns:
            raise CodexRuntimeError(
                "Cannot switch branches while this thread has an active turn."
            )
        return {"threadId": branch_id, "snapshot": self.snapshot(branch_id)}

    async def _create_fork_record(
        self,
        source_thread_id: str,
        last_turn_id: str | None,
        prefix_items: list[dict[str, Any]],
        regeneration: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        source = self._threads.get(source_thread_id)
        if source is None:
            raise CodexRuntimeError("Unknown Codex thread.")
        if (
            source_thread_id in self._active_turns
            or source_thread_id in self._starting_turns
        ):
            raise CodexRuntimeError("Cannot fork while this thread has an active turn.")

        cwd = str(source.get("cwd") or "")
        model = source.get("model") if isinstance(source.get("model"), str) else None
        provider = (
            source.get("provider") if isinstance(source.get("provider"), str) else None
        )
        child_thread_id = str(uuid.uuid4())

        if last_turn_id:
            client = await self._thread_client(source_thread_id)
            await self.ensure_thread(source_thread_id, cwd, model, provider)
            # A fork without an explicit provider uses the app-server default.
            mapped = _chat_model(source, provider, model)
            permissions = _workspace_permissions(cwd)
            can_refresh = callable(getattr(client, "refresh_tool_menu", None))
            if permissions or can_refresh:
                permissions.setdefault("config", {}).update(
                    thread_tools(
                        bot=False,
                        subscription=provider == CHATGPT,
                        thread_id=child_thread_id if can_refresh else "",
                        workspace=cwd,
                    )
                )
            try:
                response = await client.request(
                    "thread/fork",
                    {
                        "threadId": str(source["codexThreadId"]),
                        "lastTurnId": last_turn_id,
                        **_model_params(mapped),
                        **permissions,
                    },
                    timeout=30,
                )
            except CodexRpcError as exc:
                raise CodexRuntimeError(f"Unable to fork Codex thread: {exc}") from exc
            _check_response(response, mapped)
            thread = response.get("thread") if isinstance(response, dict) else None
            codex_thread_id = thread.get("id") if isinstance(thread, dict) else None
            if not isinstance(codex_thread_id, str) or not codex_thread_id:
                raise CodexRuntimeError("Codex thread/fork did not return a thread id.")
            self._loaded_codex_threads.add(codex_thread_id)
        else:
            record = await self.ensure_thread(child_thread_id, cwd, model, provider)
            codex_thread_id = str(record.get("codexThreadId") or "")
            if not codex_thread_id:
                raise CodexRuntimeError(
                    "Codex thread/start did not return a thread id."
                )

        child: dict[str, Any] = {
            "threadId": child_thread_id,
            "codexThreadId": codex_thread_id,
            "cwd": cwd,
            "model": model,
            "provider": provider,
            "researchMode": source.get("researchMode", "explore"),
            "reasoningEffort": source.get("reasoningEffort"),
            "createdAt": time.time(),
        }
        included_turn_ids = {
            str(item["turnId"])
            for item in prefix_items
            if isinstance(item.get("turnId"), str)
        }
        completed_turns = {
            turn_id: status
            for turn_id in included_turn_ids
            if (status := self._turn_status(source_thread_id, turn_id))
        }
        if completed_turns:
            child["completedTurns"] = completed_turns
        if regeneration is not None:
            child["regeneration"] = dict(regeneration)
        override = source.get("modelOverride")
        if isinstance(override, dict) and isinstance(override.get("model"), str):
            child["modelOverride"] = {
                "model": override["model"],
                **(
                    {"model_provider": override["model_provider"]}
                    if isinstance(override.get("model_provider"), str)
                    else {}
                ),
            }

        self._threads[child_thread_id] = child
        self._items[child_thread_id] = [dict(item) for item in prefix_items]
        self._messages[child_thread_id] = [
            message
            for item in self._items[child_thread_id]
            if (message := _item_message(item)) is not None
        ]
        self._events[child_thread_id] = []
        self._save_state()
        return child

    async def fork_thread(self, thread_id: str, message_id: str) -> dict[str, Any]:
        if thread_id in self._active_turns:
            raise CodexRuntimeError("Cannot fork while this thread has an active turn.")
        if thread_id not in self._threads:
            raise CodexRuntimeError("Unknown Codex thread.")

        items = self._items.get(thread_id, [])
        target_index = next(
            (
                index
                for index, item in enumerate(items)
                if item.get("id") == message_id and item.get("type") == "agentMessage"
            ),
            None,
        )
        if target_index is None:
            raise CodexRuntimeError("Unknown assistant reply.")
        target = items[target_index]
        turn_id = target.get("turnId")
        if not isinstance(turn_id, str) or not turn_id:
            raise CodexRuntimeError("This reply has no safe Codex turn checkpoint.")
        if self._turn_status(thread_id, turn_id) != "completed":
            raise CodexRuntimeError(
                "This reply does not have a verified successful turn checkpoint."
            )
        phase = target.get("phase")
        if isinstance(phase, str) and phase.lower() not in {
            "final_answer",
            "final",
        }:
            raise CodexRuntimeError(
                "Only a completed final assistant reply can be forked."
            )
        later_turn_answers = [
            item
            for item in items[target_index + 1 :]
            if item.get("turnId") == turn_id and item.get("type") == "agentMessage"
        ]
        if later_turn_answers:
            raise CodexRuntimeError(
                "This Codex reply is not the last assistant answer in its turn."
            )
        if not str(target.get("text") or "").strip():
            raise CodexRuntimeError("The selected assistant reply is empty.")

        child = await self._create_fork_record(
            thread_id, turn_id, items[: target_index + 1]
        )
        return {"threadId": child["threadId"]}

    async def regenerate_message(
        self, thread_id: str, message_id: str
    ) -> dict[str, Any]:
        if thread_id in self._active_turns:
            raise CodexRuntimeError(
                "Cannot regenerate while this thread has an active turn."
            )
        if thread_id not in self._threads:
            raise CodexRuntimeError("Unknown Codex thread.")

        items = self._items.get(thread_id, [])
        target_index = next(
            (
                index
                for index, item in enumerate(items)
                if item.get("id") == message_id and item.get("type") == "agentMessage"
            ),
            None,
        )
        if target_index is None:
            raise CodexRuntimeError("Unknown assistant reply.")
        target = items[target_index]
        turn_id = target.get("turnId")
        if not isinstance(turn_id, str) or not turn_id:
            raise CodexRuntimeError("This reply has no safe Codex turn checkpoint.")
        if self._turn_status(thread_id, turn_id) != "completed":
            raise CodexRuntimeError(
                "This reply does not have a verified successful turn checkpoint."
            )
        phase = target.get("phase")
        if isinstance(phase, str) and phase.lower() not in {
            "final_answer",
            "final",
        }:
            raise CodexRuntimeError(
                "Only a completed final assistant reply can be regenerated."
            )

        turn_rows = [
            (index, item)
            for index, item in enumerate(items)
            if item.get("turnId") == turn_id
        ]
        allowed_types = {
            "userMessage",
            "agentMessage",
            "reasoning",
            "contextCompaction",
        }
        if any(item.get("type") not in allowed_types for _, item in turn_rows):
            raise CodexRuntimeError(
                "This turn already ran a tool or action; regenerating it could repeat side effects."
            )
        if (
            max(
                (
                    index
                    for index, item in turn_rows
                    if item.get("type") == "agentMessage"
                ),
                default=-1,
            )
            != target_index
        ):
            raise CodexRuntimeError(
                "Only the final assistant reply in a turn can be regenerated."
            )

        user_rows = [
            (index, item)
            for index, item in turn_rows
            if item.get("type") == "userMessage"
        ]
        if len(user_rows) != 1:
            raise CodexRuntimeError(
                "The original user message for this reply is unavailable."
            )
        user_index, user_item = user_rows[0]
        content = user_item.get("content")
        if (
            not isinstance(content, list)
            or not content
            or any(
                not isinstance(part, dict) or part.get("type") != "text"
                for part in content
            )
        ):
            raise CodexRuntimeError(
                "This turn contains non-text input and cannot be safely replayed."
            )
        prompt = _text_from_user_content(content)
        if not prompt.strip():
            raise CodexRuntimeError("The original user message is empty.")

        previous_turn_id = next(
            (
                item.get("turnId")
                for item in reversed(items[:user_index])
                if isinstance(item.get("turnId"), str) and item.get("turnId") != turn_id
            ),
            None,
        )
        child = await self._create_fork_record(
            thread_id,
            previous_turn_id,
            items[:user_index],
            regeneration={
                "sourceThreadId": thread_id,
                "rootThreadId": self._branch_path(thread_id)[-1],
                "messageId": message_id,
                "sourceTurnId": turn_id,
            },
        )
        override = child.get("modelOverride")
        model = child.get("model")
        provider = child.get("provider")
        if isinstance(override, dict) and isinstance(override.get("model"), str):
            model = override["model"]
            if isinstance(override.get("model_provider"), str):
                provider = override["model_provider"]
        try:
            started = await self.start_turn(
                child["threadId"],
                prompt,
                child["cwd"],
                model if isinstance(model, str) else None,
                provider if isinstance(provider, str) else None,
            )
        except Exception:
            await self.delete_thread(child["threadId"])
            raise
        regeneration_record = child.get("regeneration")
        if isinstance(regeneration_record, dict):
            regeneration_record["turnId"] = started["turnId"]
            self._save_state()
        return {"threadId": child["threadId"], **started}

    async def cleanup_regenerated_thread(
        self, thread_id: str, turn_id: str | None = None
    ) -> dict[str, Any]:
        record = self._threads.get(thread_id)
        if record is None:
            raise CodexRuntimeError(
                "Regeneration cleanup could not find its temporary thread."
            )
        regeneration = record.get("regeneration")
        if not isinstance(regeneration, dict):
            raise CodexRuntimeError(
                "Refusing to delete a thread that is not this regeneration."
            )
        stored_turn_id = regeneration.get("turnId")
        if not isinstance(stored_turn_id, str) or not stored_turn_id:
            raise CodexRuntimeError(
                "The regenerated turn identity is missing; cleanup is incomplete."
            )
        if turn_id and stored_turn_id != turn_id:
            raise CodexRuntimeError(
                "The regeneration turn identity did not match; cleanup was not attempted."
            )
        turn_id = stored_turn_id

        active_turn = self._active_turns.get(thread_id)
        interrupted = active_turn == turn_id
        if active_turn and active_turn != turn_id:
            raise CodexRuntimeError(
                "A different Codex turn is active; regeneration cleanup was not attempted."
            )

        if interrupted:
            try:
                await self.interrupt_turn(thread_id, turn_id)
            except Exception as exc:
                raise CodexRuntimeError(
                    "Regeneration cancellation was not confirmed; its temporary "
                    "thread may still be running."
                ) from exc

        if interrupted or self._turn_status(thread_id, turn_id) is None:
            key = (thread_id, turn_id)
            waiter = asyncio.Event()
            self._turn_completion_waiters[key] = waiter
            status = self._turn_status(thread_id, turn_id)
            if status is None:
                try:
                    await asyncio.wait_for(waiter.wait(), timeout=30)
                except TimeoutError as exc:
                    raise CodexRuntimeError(
                        "Regeneration cancellation was acknowledged, but the "
                        "turn did not reach a confirmed terminal state; its "
                        "temporary thread may still be running."
                    ) from exc
                finally:
                    if self._turn_completion_waiters.get(key) is waiter:
                        self._turn_completion_waiters.pop(key, None)
            status = self._turn_status(thread_id, turn_id)
        else:
            status = self._turn_status(thread_id, turn_id)

        if status not in {"completed", "failed", "interrupted", "cancelled"}:
            raise CodexRuntimeError(
                "The regeneration turn has no confirmed terminal state; its "
                "temporary thread may still be running."
            )
        if self._active_turns.get(thread_id) == turn_id:
            raise CodexRuntimeError(
                "The regeneration turn is still active; cleanup was not attempted."
            )

        client = await self._thread_client(thread_id)
        codex_thread_id = str(record.get("codexThreadId") or "")
        if not codex_thread_id:
            raise CodexRuntimeError(
                "The temporary Codex thread has no server identity; cleanup is incomplete."
            )
        try:
            await client.request(
                "thread/delete", {"threadId": codex_thread_id}, timeout=20
            )
        except Exception as exc:
            raise CodexRuntimeError(
                "The regeneration turn stopped, but Codex thread deletion was "
                "not confirmed; an orphan conversation remains."
            ) from exc

        self._threads.pop(thread_id, None)
        self._inbox.pop(thread_id, None)
        self._messages.pop(thread_id, None)
        self._items.pop(thread_id, None)
        self._events.pop(thread_id, None)
        self._active_turns.pop(thread_id, None)
        self._token_usage.pop(thread_id, None)
        self._loaded_codex_threads.discard(codex_thread_id)
        for approval_id, approval in list(self._pending_approvals.items()):
            if approval.get("jwThreadId") != thread_id:
                continue
            self._pending_approvals.pop(approval_id, None)
            approval_waiter = self._approval_waiters.pop(approval_id, None)
            if approval_waiter and not approval_waiter.done():
                approval_waiter.set_result({"decision": "cancel", "answers": {}})
        self._save_state()
        return {
            "threadId": thread_id,
            "turnId": turn_id,
            "interrupted": interrupted,
            "deleted": True,
            "cleanupConfirmed": True,
        }

    def _flush_pre_compaction_memory(
        self, thread_id: str, record: dict[str, Any]
    ) -> bool:
        """Flush unsaved recent turn context to the memory worker before compaction."""
        try:
            from jw.codex_runtime.memory_worker_runner import (
                _digest,
                _parse_codex_transcript_with_offset,
                _read_cursor,
                _resolve_memories_dir,
                _resolve_memory_source_type,
                strip_injected_context_blocks,
            )
            from jw.memory.project import resolve_project_id
            from jw.memory.runtime import enqueue_worker
            from jw.memory.source_context import MemorySourceContext

            workspace_str = str(record.get("cwd") or "").strip()
            if not workspace_str:
                return False
            workspace_path = Path(workspace_str).expanduser().resolve()
            codex_id = str(record.get("codexThreadId") or "")
            is_bot = record.get("kind") == "bot"
            trajectory: list[dict[str, Any]] = []

            if codex_id:
                sessions_root = self.state_dir / "codex-home" / "sessions"
                try:
                    paths = sorted(
                        sessions_root.rglob(f"*{codex_id}.jsonl"),
                        key=lambda p: p.stat().st_mtime,
                        reverse=True,
                    )
                except OSError:
                    paths = []
                if paths:
                    transcript = str(paths[0])
                    start_line = _read_cursor("turn", codex_id, transcript)
                    trajectory, _ = _parse_codex_transcript_with_offset(
                        transcript,
                        source_type="pre_compress",
                        start_line=start_line,
                        latest_turn_only=False,
                    )

            if not trajectory:
                raw_msgs = self._messages.get(thread_id, [])[-12:]
                for msg in raw_msgs:
                    if not isinstance(msg, dict):
                        continue
                    role = msg.get("type")
                    if role not in {"human", "ai"}:
                        continue
                    cleaned = strip_injected_context_blocks(
                        str(msg.get("content") or "")
                    )
                    if cleaned:
                        trajectory.append({"role": role, "content": cleaned[:6000]})

            if not trajectory:
                return False

            context = MemorySourceContext(
                source_type=_resolve_memory_source_type("pre_compress"),
                memory_dir=_resolve_memories_dir(),
                workspace_dir=workspace_path,
                project_id=resolve_project_id(workspace_path),
                source_agent="jinwu-bot" if is_bot else "JW",
                session_id=thread_id,
                trajectory=trajectory,
                trajectory_digest=_digest(trajectory),
            )
            enqueue_worker(
                context,
                agent_context="pre_compress",
                bot_id="jinwu" if is_bot else None,
                raw_source_type="pre_compress",
            )
            return True
        except Exception:
            return False

    async def compact_thread(self, thread_id: str) -> dict[str, Any]:
        client = await self._thread_client(thread_id)
        record = self._threads.get(thread_id)
        if not record:
            raise CodexRuntimeError("Unknown Codex thread.")
        if record["codexThreadId"] not in self._loaded_codex_threads:
            record = await self.ensure_thread(
                thread_id,
                str(record.get("cwd") or ""),
                record.get("model"),
                record.get("provider"),
                resume_only=True,
            )
        memory_flushed = await asyncio.to_thread(
            self._flush_pre_compaction_memory, thread_id, record
        )
        try:
            response = await client.request(
                "thread/compact/start",
                {"threadId": record["codexThreadId"]},
                timeout=30,
            )
        except CodexRpcError as exc:
            raise CodexRuntimeError(f"Unable to compact Codex thread: {exc}") from exc
        return {
            "threadId": thread_id,
            "started": True,
            "memoryFlushed": memory_flushed,
            "response": response,
        }

    @staticmethod
    def _format_usage_info(rate_limits: dict[str, Any], usage: dict[str, Any]) -> str:
        lines: list[str] = []
        rate = (
            rate_limits.get("rateLimits")
            if isinstance(rate_limits.get("rateLimits"), dict)
            else {}
        )
        primary = rate.get("primary") if isinstance(rate.get("primary"), dict) else {}
        if primary:
            percent = primary.get("usedPercent")
            window = primary.get("windowDurationMins")
            resets = primary.get("resetsAt")
            reset_text = ""
            if isinstance(resets, (int, float)):
                reset_text = f"，重置时间 {datetime.fromtimestamp(resets).strftime('%Y-%m-%d %H:%M')}"
            lines.append(
                f"速率限制：当前窗口已用 {percent}%（窗口 {window} 分钟{reset_text}）"
            )
            lines.append(f"账户类型：{rate.get('planType') or 'unknown'}")
        summary = usage.get("summary") if isinstance(usage.get("summary"), dict) else {}
        if summary:
            lines.extend(
                [
                    f"累计 tokens：{int(summary.get('lifetimeTokens') or 0):,}",
                    f"单日峰值 tokens：{int(summary.get('peakDailyTokens') or 0):,}",
                    f"当前连续使用：{int(summary.get('currentStreakDays') or 0)} 天；最长连续：{int(summary.get('longestStreakDays') or 0)} 天",
                ]
            )
        buckets = (
            usage.get("dailyUsageBuckets")
            if isinstance(usage.get("dailyUsageBuckets"), list)
            else []
        )
        if buckets:
            recent = buckets[-7:]
            lines.append("\n最近 token 使用：")
            lines.extend(
                f"  {item.get('startDate')}: {int(item.get('tokens') or 0):,}"
                for item in recent
                if isinstance(item, dict)
            )
        return "\n".join(lines) or "暂无用量数据。"

    @staticmethod
    def _format_mcp_info(payload: dict[str, Any]) -> str:
        data = payload.get("data") if isinstance(payload.get("data"), list) else []
        if not data:
            return "没有已配置的 MCP 服务器。"
        lines = [f"共 {len(data)} 个 MCP 服务器："]
        for entry in data:
            if not isinstance(entry, dict):
                continue
            name = entry.get("name") or "(unnamed)"
            auth = entry.get("authStatus") or "unknown"
            tools = entry.get("tools")
            tool_count = len(tools) if isinstance(tools, (dict, list)) else 0
            resources = entry.get("resources")
            resource_count = len(resources) if isinstance(resources, list) else 0
            status = entry.get("runtimeStatus") or entry.get("httpOrigin") or "local"
            lines.append(
                f"  {name} — auth: {auth}; tools: {tool_count}; resources: {resource_count}; {status}"
            )
            if entry.get("toolsError"):
                lines.append(f"    error: {entry['toolsError']}")
        return "\n".join(lines)

    @staticmethod
    def _format_memory_info(
        cwd: str, codex_status: dict[str, Any] | None = None
    ) -> str:
        from jw.codex_runtime.memory_worker_runner import _resolve_memories_dir
        from jw.memory.project import resolve_project_id
        from jw.memory.runtime import get_queue_stats

        memory_dir = _resolve_memories_dir()
        project_id = resolve_project_id(cwd)
        lines = [f"金乌三层记忆系统（目录：{memory_dir}）"]

        stats: dict[str, Any] | None = None
        try:
            from jw.memory.observations import store as obs_store

            getter = getattr(obs_store, "get_memory_stats", None)
            if getter is not None:
                stats = getter(
                    memory_dir=memory_dir,
                    project_id=project_id,
                    bot_id="jinwu",
                )
        except Exception:
            stats = None

        if isinstance(stats, dict) and stats:
            by_scope = (
                stats.get("by_scope")
                if isinstance(stats.get("by_scope"), dict)
                else stats
            )
            bot_s = by_scope.get("bot") if isinstance(by_scope.get("bot"), dict) else {}
            proj_s = (
                by_scope.get("project")
                if isinstance(by_scope.get("project"), dict)
                else {}
            )
            glob_s = (
                by_scope.get("global")
                if isinstance(by_scope.get("global"), dict)
                else {}
            )
            cur_bot = (
                stats.get("current_bot")
                if isinstance(stats.get("current_bot"), dict)
                else {}
            )
            cur_proj = (
                stats.get("current_project")
                if isinstance(stats.get("current_project"), dict)
                else {}
            )
            hindsight = (
                stats.get("hindsight_rules")
                if isinstance(stats.get("hindsight_rules"), dict)
                else {}
            )
            lines.extend(
                [
                    f"  Layer 1 · Bot 记忆 (jinwu): 活跃 {cur_bot.get('active', bot_s.get('active', 0))} / 已失效 {cur_bot.get('invalidated', bot_s.get('invalidated', 0))} / 反思规则 {bot_s.get('hindsight_rules', 0)}",
                    f"  Layer 2 · 项目记忆 ({project_id}): 当前项目活跃 {cur_proj.get('active', 0)} / 已失效 {cur_proj.get('invalidated', 0)}（全项目活跃 {proj_s.get('active', 0)} / 反思规则 {proj_s.get('hindsight_rules', 0)}）",
                    f"  Layer 3 · 全局记忆 (global): 活跃 {glob_s.get('active', 0)} / 已失效 {glob_s.get('invalidated', 0)} / 反思规则 {glob_s.get('hindsight_rules', 0)}",
                    f"  总计：活跃 {stats.get('total_active', 0)}，已失效 {stats.get('total_invalidated', 0)}，活跃反思规则 {hindsight.get('active', 0)}（已退役 {hindsight.get('retired', 0)}），审计日志 {stats.get('history_count', 0)} 条",
                ]
            )
        else:

            def _count_md(folder: Path) -> int:
                return sum(1 for _ in folder.glob("*.md")) if folder.is_dir() else 0

            bot_cnt = _count_md(memory_dir / "observations" / "bots" / "jinwu")
            proj_cnt = _count_md(memory_dir / "observations" / "projects" / project_id)
            glob_cnt = _count_md(memory_dir / "observations" / "global")
            lines.extend(
                [
                    f"  Layer 1 · Bot 记忆 (jinwu): {bot_cnt} 条观察",
                    f"  Layer 2 · 项目记忆 ({project_id}): {proj_cnt} 条观察",
                    f"  Layer 3 · 全局记忆 (global): {glob_cnt} 条观察",
                ]
            )

        queue = get_queue_stats()
        lines.append(
            f"维护队列：待处理 {queue.get('pending', 0)} / 运行中 {queue.get('running', 0)} / "
            f"重试中 {queue.get('error', 0)} / 失败 {queue.get('failed', 0)} / 已完成 {queue.get('ok', 0)}"
        )
        if isinstance(codex_status, dict):
            lines.append(
                f"Codex 运行时记忆：v2Ready={codex_status.get('v2Ready')}，"
                f"已合并线程数={codex_status.get('v2ConsolidatedThreads')}"
            )
        return "\n".join(lines)

    @staticmethod
    def _format_skills_info(payload: dict[str, Any]) -> str:
        data = payload.get("data") if isinstance(payload.get("data"), list) else []
        rows: list[tuple[str, str, bool]] = []
        for group in data:
            if not isinstance(group, dict):
                continue
            for skill in group.get("skills") or []:
                if isinstance(skill, dict):
                    rows.append(
                        (
                            str(skill.get("name") or ""),
                            str(skill.get("scope") or ""),
                            skill.get("enabled") is True,
                        )
                    )
        unique: dict[str, tuple[str, str, bool]] = {}
        for row in rows:
            unique.setdefault(row[0], row)
        if not unique:
            return "当前工作区没有可用技能。"
        lines = [f"共 {len(unique)} 个技能："]
        for _name, (skill_name, scope, enabled) in sorted(unique.items())[:100]:
            lines.append(
                f"  {skill_name} — {scope}{'；已启用' if enabled else '；未启用'}"
            )
        if len(unique) > 100:
            lines.append(f"  … 另有 {len(unique) - 100} 个")
        return "\n".join(lines)

    async def read_usage_snapshot(self) -> dict[str, Any]:
        """Read Codex account quota/token payloads without formatting them.

        The slash command needs human-readable text while the WebUI quota
        endpoint needs structured data; both share the same two app-server RPCs.
        """
        client = await self._ensure_client()
        rate_limits = await client.request("account/rateLimits/read", {}, timeout=20)
        usage = await client.request("account/usage/read", {}, timeout=20)
        return {"rateLimits": rate_limits, "usage": usage}

    async def read_info(
        self, kind: str, thread_id: str | None = None
    ) -> dict[str, Any]:
        client = await self._thread_client(thread_id)
        try:
            if kind == "usage":
                if self._threads.get(thread_id, {}).get("provider") == CHATGPT:
                    return {
                        "kind": kind,
                        "title": "ChatGPT",
                        "text": "请在模型与 API 中查看套餐内 Codex 额度。",
                    }
                snapshot = await self.read_usage_snapshot()
                return {
                    "kind": kind,
                    "title": "账户用量",
                    "text": self._format_usage_info(
                        snapshot["rateLimits"], snapshot["usage"]
                    ),
                }
            if kind == "mcp":
                payload = await client.request("mcpServerStatus/list", {}, timeout=20)
                return {
                    "kind": kind,
                    "title": "MCP 服务器",
                    "text": self._format_mcp_info(payload),
                }
            if kind == "skills":
                record = self._threads.get(thread_id or "")
                cwd = (
                    str(record.get("cwd"))
                    if record and record.get("cwd")
                    else os.getcwd()
                )
                payload = await client.request(
                    "skills/list", {"cwds": [cwd], "forceReload": False}, timeout=20
                )
                return {
                    "kind": kind,
                    "title": "可用技能",
                    "text": self._format_skills_info(payload),
                }
            if kind == "memory":
                record = self._threads.get(thread_id or "")
                cwd = (
                    str(record.get("cwd"))
                    if record and record.get("cwd")
                    else os.getcwd()
                )
                codex_status: dict[str, Any] | None = None
                try:
                    codex_status = await client.request("memory/status", {}, timeout=10)
                except Exception:
                    codex_status = None
                text = await asyncio.to_thread(
                    self._format_memory_info, cwd, codex_status
                )
                return {"kind": kind, "title": "记忆状态", "text": text}
        except CodexRpcError as exc:
            raise CodexRuntimeError(f"Unable to read Codex {kind} info: {exc}") from exc
        raise CodexRuntimeError("info kind must be usage, mcp, skills, or memory.")

    async def goal_command(
        self,
        thread_id: str,
        action: str,
        objective: str | None = None,
        token_budget: int | None = None,
    ) -> dict[str, Any]:
        """Get or mutate the Codex goal attached to a thread.

        The goal is Codex-native durable thread state. JW only forwards explicit
        user lifecycle actions; it does not infer or complete goals locally.
        """
        record = self._threads.get(thread_id)
        if not record:
            raise CodexRuntimeError("Unknown Codex thread.")
        client = await self._thread_client(thread_id)
        await self.ensure_thread(
            thread_id,
            str(record.get("cwd") or ""),
            record.get("model") if isinstance(record.get("model"), str) else None,
            record.get("provider") if isinstance(record.get("provider"), str) else None,
        )
        codex_thread_id = str(record["codexThreadId"])
        try:
            if action == "get":
                response = await client.request(
                    "thread/goal/get", {"threadId": codex_thread_id}, timeout=15
                )
                goal = response.get("goal") if isinstance(response, dict) else None
                if isinstance(goal, dict):
                    record["goal"] = goal
                else:
                    record.pop("goal", None)
                self._save_state()
                return {"threadId": thread_id, "goal": goal}
            if action == "set":
                if not objective or not objective.strip():
                    raise CodexRuntimeError("Goal objective is required.")
                params: dict[str, Any] = {
                    "threadId": codex_thread_id,
                    "objective": objective.strip(),
                    "status": "active",
                    "origin": "user",
                }
                if token_budget is not None:
                    params["tokenBudget"] = token_budget
                response = await client.request("thread/goal/set", params, timeout=15)
                goal = response.get("goal") if isinstance(response, dict) else None
                if isinstance(goal, dict):
                    record["goal"] = goal
                self._append_event(thread_id, {"type": "goal.updated", "goal": goal})
                self._save_state()
                return {"threadId": thread_id, "goal": goal, "action": action}
            if action in {"pause", "resume"}:
                status = "paused" if action == "pause" else "active"
                response = await client.request(
                    "thread/goal/set",
                    {"threadId": codex_thread_id, "status": status, "origin": "user"},
                    timeout=15,
                )
                goal = response.get("goal") if isinstance(response, dict) else None
                if isinstance(goal, dict):
                    record["goal"] = goal
                self._append_event(thread_id, {"type": "goal.updated", "goal": goal})
                self._save_state()
                return {"threadId": thread_id, "goal": goal, "action": action}
            if action == "clear":
                response = await client.request(
                    "thread/goal/clear",
                    {"threadId": codex_thread_id, "origin": "user"},
                    timeout=15,
                )
                record.pop("goal", None)
                self._append_event(thread_id, {"type": "goal.cleared"})
                self._save_state()
                return {
                    "threadId": thread_id,
                    "cleared": bool(response.get("cleared", True)),
                    "action": action,
                }
        except CodexRpcError as exc:
            raise CodexRuntimeError(f"Unable to update Codex goal: {exc}") from exc
        raise CodexRuntimeError(
            "goal action must be get, set, pause, resume, or clear."
        )

    async def delete_thread(self, thread_id: str) -> dict[str, Any]:
        subscription = self._threads.get(thread_id, {}).get("provider") == CHATGPT
        if subscription:
            require_local_chat()
        record = self._threads.pop(thread_id, None)
        self._inbox.pop(thread_id, None)
        self._messages.pop(thread_id, None)
        self._items.pop(thread_id, None)
        self._events.pop(thread_id, None)
        self._active_turns.pop(thread_id, None)
        self._token_usage.pop(thread_id, None)
        self._save_state()
        if record and record.get("codexThreadId"):
            for codex_id in [
                record["codexThreadId"],
                *record.get("previousCodexThreadIds", []),
            ]:
                self._loaded_codex_threads.discard(codex_id)
                try:
                    client = (
                        await self.chatgpt.for_chat()
                        if subscription
                        else await self._ensure_client()
                    )
                    await client.request(
                        "thread/delete", {"threadId": codex_id}, timeout=10
                    )
                except Exception:
                    # The JW registry row is already gone; Codex rollout deletion is
                    # best-effort because the app-server may already have removed it.
                    pass
        return {"deleted": True, "threadId": thread_id}

    @staticmethod
    def _normalize_collab_item(item: dict[str, Any]) -> dict[str, Any]:
        stored = dict(item)
        if stored.get("type") == "CollabAgentToolCall":
            stored["type"] = "collabAgentToolCall"
        aliases = {
            "sender_thread_id": "senderThreadId",
            "receiver_thread_ids": "receiverThreadIds",
            "receiver_agents": "receiverAgents",
            "agents_states": "agentsStates",
        }
        for snake, camel in aliases.items():
            if snake in stored and camel not in stored:
                stored[camel] = stored[snake]
        return stored

    def _ingest_rollout_collab_items(self, thread_id: str) -> None:
        record = self._threads.get(thread_id) or {}
        codex_id = str(record.get("codexThreadId") or "")
        if not codex_id:
            return
        root = (
            self.state_dir
            / ("chatgpt-home" if record.get("provider") == CHATGPT else "codex-home")
            / "sessions"
        )
        try:
            paths = sorted(
                root.rglob(f"*{codex_id}.jsonl"),
                key=lambda path: path.stat().st_mtime,
                reverse=True,
            )
        except OSError:
            return
        if not paths:
            return
        try:
            lines = paths[0].read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            return
        for line in lines:
            if "CollabAgentToolCall" not in line and "collabAgentToolCall" not in line:
                continue
            try:
                row = json.loads(line)
                payload = row.get("payload") if isinstance(row, dict) else None
                item = payload.get("item") if isinstance(payload, dict) else None
            except (json.JSONDecodeError, AttributeError):
                continue
            if isinstance(item, dict) and item.get("type") in {
                "CollabAgentToolCall",
                "collabAgentToolCall",
            }:
                stored = self._normalize_collab_item(item)
                before = len(self._items.get(thread_id, []))
                self._upsert_item(thread_id, stored)
                if (
                    len(self._items.get(thread_id, [])) != before
                    or stored.get("type") == "collabAgentToolCall"
                ):
                    self._schedule_collab_child_hydration(thread_id, stored)

    def snapshot(self, thread_id: str, after: int = 0) -> dict[str, Any]:
        record = self._threads.get(thread_id)
        from jw.research_mode import read_review

        review = (
            read_review(record["cwd"], record["codexThreadId"])
            if record and record.get("cwd")
            else {}
        )
        if record and (record.get("evidenceReview") or {}).get("pending"):
            from .evidence import review_status

            record["evidenceReview"] = review_status(
                self.state_dir, Path(record["cwd"]), record["researchScope"]
            )
        jobs = []
        scope = (record or {}).get("researchScope") or {}
        if scope.get("research") and scope.get("scope_id") and record.get("cwd"):
            from .research_jobs import results

            from .research_history import summaries

            jobs = results(self.state_dir, Path(record["cwd"]), scope)
            jobs.extend(
                i
                for i in summaries(self.state_dir, Path(record["cwd"]), thread_id)
                if i["status"] != "indexed"
            )
        # Hydrate persisted native collab items after a backend restart as well as
        # newly completed ones. Scheduling is keyed per child thread, so repeated
        # snapshot reads do not duplicate in-flight hydration work.
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            pass
        else:
            self._ingest_rollout_collab_items(thread_id)
            for item in self._items.get(thread_id, []):
                if isinstance(item, dict):
                    self._schedule_collab_child_hydration(thread_id, item)
        turn_statuses = dict((record or {}).get("completedTurns") or {})
        for event in self._events.get(thread_id, []):
            if (
                event.get("type") == "turn.completed"
                and isinstance(event.get("turnId"), str)
                and isinstance(event.get("status"), str)
            ):
                turn_statuses[event["turnId"]] = event["status"]
        return {
            "threadId": thread_id,
            "codexThreadId": record.get("codexThreadId") if record else None,
            "thread": dict(record) if record else None,
            "researchJobs": jobs,
            "researchReview": review
            if review.get("mode") == "rigorous" and review.get("thread_id") == thread_id
            else None,
            "messages": self._messages.get(thread_id, []),
            "items": self._items.get(thread_id, []),
            "events": [
                event
                for event in self._events.get(thread_id, [])
                if int(event.get("seq", 0)) > after
            ],
            "turnStatuses": turn_statuses,
            "activeTurnId": self._active_turns.get(thread_id),
            "tokenUsage": self._token_usage.get(thread_id),
            "goal": record.get("goal") if record else None,
            "pendingApprovals": [
                value
                for value in self._pending_approvals.values()
                if value.get("jwThreadId") == thread_id
            ],
            **(
                self.branches(thread_id)
                if record
                else {"branches": [], "messageBranches": []}
            ),
        }

    async def events(self, thread_id: str, after: int = 0):
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=10000)
        self._subscribers.setdefault(thread_id, set()).add(queue)
        last_seq = after
        try:
            # Subscribe before replaying history so events appended while the
            # client drains the replay are buffered instead of being lost.
            for event in self.snapshot(thread_id, after)["events"]:
                seq = event.get("seq")
                if isinstance(seq, int):
                    last_seq = max(last_seq, seq)
                yield event
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=15)
                except TimeoutError:
                    yield {
                        "type": "heartbeat",
                        "threadId": thread_id,
                        "time": time.time(),
                    }
                    continue
                seq = event.get("seq")
                if isinstance(seq, int):
                    if seq <= last_seq:
                        continue
                    last_seq = seq
                yield event
        finally:
            self._subscribers.get(thread_id, set()).discard(queue)

    async def decide_approval(
        self,
        approval_id: str,
        decision: str,
        answers: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        waiter = self._approval_waiters.get(approval_id)
        approval = self._pending_approvals.get(approval_id)
        if waiter is None or approval is None:
            raise CodexRuntimeError("Unknown or already-resolved approval request.")
        if self._threads.get(approval.get("jwThreadId"), {}).get("provider") == CHATGPT:
            require_local_chat()
        if decision not in {"accept", "decline", "cancel"}:
            raise CodexRuntimeError("decision must be accept, decline, or cancel.")
        if not waiter.done():
            waiter.set_result({"decision": decision, "answers": answers or {}})
        return {"approvalId": approval_id, "decision": decision}

    @staticmethod
    def _native_agent_name(prompt: str) -> str:
        first = prompt.split("\n", 1)[0].strip() if prompt else ""
        if not first.startswith("JINWU_SPECIALIST:"):
            return ""
        return first.removeprefix("JINWU_SPECIALIST:").split(None, 1)[0].strip()

    def _jw_agent_model_call_limit(
        self, agent_name: str, *, subscription: bool = False
    ) -> int | None:
        if not agent_name:
            return None
        try:
            home = (
                self.state_dir / "chatgpt-home"
                if subscription
                else self.process.codex_home
            )
            payload = json.loads((home / "jw-agents.json").read_text(encoding="utf-8"))
            owner = agent_settings.OWNER.get(agent_name, agent_name)
            roles = payload.get("roles", {})
            role = roles.get(owner, {})
            profile = role.get("profiles", {}).get(
                agent_name, roles.get(agent_name, role)
            )
            value = profile.get("modelCallLimit")
            return value if isinstance(value, int) and value > 0 else None
        except Exception:
            return None

    @staticmethod
    def _count_rollout_model_calls(path: str) -> int:
        if not path:
            return 0
        try:
            count = 0
            with Path(path).open("r", encoding="utf-8", errors="replace") as handle:
                for line in handle:
                    if (
                        '"type":"token_usage_record"' in line
                        or '"type": "token_usage_record"' in line
                    ):
                        count += 1
            return count
        except OSError:
            return 0

    @staticmethod
    def _child_items_signature(
        items: list[dict[str, Any]],
    ) -> tuple[tuple[str, str, str, int], ...]:
        signature: list[tuple[str, str, str, int]] = []
        for item in items:
            text = str(
                item.get("text")
                or item.get("output")
                or item.get("aggregatedOutput")
                or ""
            )
            signature.append(
                (
                    str(item.get("id") or ""),
                    str(item.get("type") or ""),
                    str(item.get("status") or ""),
                    len(text),
                )
            )
        return tuple(signature)

    async def _read_collab_child_items(
        self, client: CodexAppServerClient, child_thread_id: str
    ) -> tuple[list[dict[str, Any]], bool]:
        response = await client.request(
            "thread/items/list",
            {
                "threadId": child_thread_id,
                "limit": 100,
                "includeOutputs": True,
                "maxOutputCharsPerItem": 1200,
            },
            timeout=20,
        )
        rows = response.get("data") if isinstance(response, dict) else []
        child_items: list[dict[str, Any]] = []
        if isinstance(rows, list):
            for row in rows:
                if not isinstance(row, dict) or not isinstance(row.get("item"), dict):
                    continue
                item = dict(row["item"])
                if isinstance(row.get("turnId"), str):
                    item.setdefault("turnId", row["turnId"])
                child_items.append(item)
        terminal = any(
            item.get("type") == "agentMessage" and item.get("phase") == "final_answer"
            for item in child_items
        )
        if not terminal:
            try:
                turns = await client.request(
                    "thread/turns/list",
                    {"threadId": child_thread_id, "limit": 5},
                    timeout=15,
                )
                rows = turns.get("data") if isinstance(turns, dict) else []
                terminal = (
                    any(
                        isinstance(row, dict)
                        and row.get("status")
                        in {"completed", "failed", "interrupted", "cancelled"}
                        for row in rows
                    )
                    if isinstance(rows, list)
                    else False
                )
            except CodexRpcError:
                terminal = False
        return child_items, terminal

    def _publish_collab_child_items(
        self,
        jw_thread_id: str,
        parent_item_id: str,
        child_thread_id: str,
        child_items: list[dict[str, Any]],
    ) -> bool:
        items = self._items.setdefault(jw_thread_id, [])
        parents = [
            item
            for item in items
            if item.get("type") == "collabAgentToolCall"
            and isinstance(item.get("receiverThreadIds"), list)
            and child_thread_id in item["receiverThreadIds"]
        ]
        if not parents:
            return False
        changed = False
        signature = self._child_items_signature(child_items)
        for parent in parents:
            existing_by_thread = parent.get("childItemsByThreadId")
            existing_items = None
            if isinstance(existing_by_thread, dict) and isinstance(
                existing_by_thread.get(child_thread_id), list
            ):
                existing_items = existing_by_thread[child_thread_id]
            elif isinstance(parent.get("childItems"), list):
                existing_items = parent["childItems"]
            if self._child_items_signature(existing_items or []) == signature:
                continue
            parent["childThreadId"] = child_thread_id
            by_thread = parent.setdefault("childItemsByThreadId", {})
            if isinstance(by_thread, dict):
                by_thread[child_thread_id] = child_items
            receivers = parent.get("receiverThreadIds")
            if isinstance(receivers, list) and len(receivers) == 1:
                parent["childItems"] = child_items
            changed = True
            self._append_event(
                jw_thread_id,
                {
                    "type": "item.childUpdated",
                    "itemId": parent.get("id") or parent_item_id,
                    "childThreadId": child_thread_id,
                    "childItems": child_items,
                },
            )
        if changed:
            self._save_state()
        return True

    async def _hydrate_collab_child(
        self, jw_thread_id: str, parent_item_id: str, child_thread_id: str
    ) -> None:
        """Poll a native subagent child thread and attach its live item timeline to parent collab items."""
        try:
            if self._threads.get(jw_thread_id, {}).get("provider") == CHATGPT:
                client = self.chatgpt.client
                if not client:
                    return
            else:
                client = await self._ensure_client()
            try:
                await client.request(
                    "thread/resume", {"threadId": child_thread_id}, timeout=15
                )
            except CodexRpcError:
                # Spawned children are often already loaded while running, and a
                # close may race rehydration. thread/items/list is still the
                # authoritative read path in both cases.
                pass
            role = ""
            parent = next(
                (
                    entry
                    for entry in self._items.get(jw_thread_id, [])
                    if entry.get("id") == parent_item_id
                ),
                None,
            )
            if parent and isinstance(parent.get("prompt"), str):
                role = self._native_agent_name(parent["prompt"])
            rollout_path = ""
            try:
                metadata = await client.request(
                    "thread/read",
                    {"threadId": child_thread_id, "includeTurns": False},
                    timeout=15,
                )
                thread = metadata.get("thread") if isinstance(metadata, dict) else None
                if isinstance(thread, dict):
                    rollout_path = str(thread.get("path") or "")
                    source = thread.get("source")
                    if not role and isinstance(source, dict):
                        subagent = source.get("subAgent") or source.get("subagent")
                        if isinstance(subagent, dict):
                            spawn = subagent.get("thread_spawn")
                            if isinstance(spawn, dict):
                                role = str(spawn.get("agent_role") or "")
            except CodexRpcError:
                pass
            record = self._threads.get(jw_thread_id, {})
            assignment = expert_dispatch.bound_profile(
                self.state_dir, record, child_thread_id
            )
            model_call_limit = self._jw_agent_model_call_limit(
                assignment or role,
                subscription=self._threads.get(jw_thread_id, {}).get("provider")
                == CHATGPT,
            )
            limit_grace_observed = False
            limit_interrupt_attempted = False
            for _attempt in range(150):
                child_items, terminal = await self._read_collab_child_items(
                    client, child_thread_id
                )
                # The collab item may arrive before PostToolUse stores its receipt.
                if not assignment and _attempt < 5 and not terminal:
                    assignment = expert_dispatch.bound_profile(
                        self.state_dir, record, child_thread_id
                    )
                    if assignment and assignment != role:
                        model_call_limit = self._jw_agent_model_call_limit(
                            assignment, subscription=record.get("provider") == CHATGPT
                        )
                if not self._publish_collab_child_items(
                    jw_thread_id, parent_item_id, child_thread_id, child_items
                ):
                    return
                if not terminal and model_call_limit and rollout_path:
                    model_calls = self._count_rollout_model_calls(rollout_path)
                    if (
                        model_calls >= model_call_limit
                        and not limit_interrupt_attempted
                    ):
                        if limit_grace_observed:
                            turn_id = ""
                            try:
                                turns = await client.request(
                                    "thread/turns/list",
                                    {"threadId": child_thread_id, "limit": 5},
                                    timeout=15,
                                )
                                rows = (
                                    turns.get("data") if isinstance(turns, dict) else []
                                )
                                if isinstance(rows, list):
                                    active = next(
                                        (
                                            row
                                            for row in rows
                                            if isinstance(row, dict)
                                            and row.get("status")
                                            not in {
                                                "completed",
                                                "failed",
                                                "interrupted",
                                                "cancelled",
                                            }
                                        ),
                                        None,
                                    )
                                    if isinstance(active, dict):
                                        turn_id = str(active.get("id") or "")
                            except CodexRpcError:
                                pass
                            self._append_event(
                                jw_thread_id,
                                {
                                    "type": "item.childModelCallLimit",
                                    "itemId": parent_item_id,
                                    "childThreadId": child_thread_id,
                                    "agent": role,
                                    "modelCalls": model_calls,
                                    "modelCallLimit": model_call_limit,
                                },
                            )
                            if turn_id:
                                try:
                                    await client.request(
                                        "turn/interrupt",
                                        {
                                            "threadId": child_thread_id,
                                            "turnId": turn_id,
                                        },
                                        timeout=15,
                                    )
                                except CodexRpcError:
                                    pass
                            limit_grace_observed = False
                            limit_interrupt_attempted = True
                        else:
                            limit_grace_observed = True
                    else:
                        limit_grace_observed = False
                if terminal:
                    child_items, _ = await self._read_collab_child_items(
                        client, child_thread_id
                    )
                    self._publish_collab_child_items(
                        jw_thread_id, parent_item_id, child_thread_id, child_items
                    )
                    self._collab_hydrated_terminal.add((jw_thread_id, child_thread_id))
                    return
                await asyncio.sleep(2.0)
        except Exception as exc:
            self._append_event(
                jw_thread_id,
                {
                    "type": "item.childUpdateFailed",
                    "itemId": parent_item_id,
                    "childThreadId": child_thread_id,
                    "error": f"{type(exc).__name__}: {exc}",
                },
            )

    async def _hydrate_collab_child_once(
        self, jw_thread_id: str, parent_item_id: str, child_thread_id: str
    ) -> None:
        key = (jw_thread_id, child_thread_id)
        try:
            await self._hydrate_collab_child(
                jw_thread_id, parent_item_id, child_thread_id
            )
        finally:
            self._collab_hydration_keys.discard(key)

    def _schedule_collab_child_hydration(
        self, jw_thread_id: str, item: dict[str, Any]
    ) -> None:
        if item.get("type") != "collabAgentToolCall":
            return
        parent_item_id = str(item.get("id") or "")
        receivers = item.get("receiverThreadIds")
        if not parent_item_id or not isinstance(receivers, list):
            return
        for receiver in receivers:
            if not isinstance(receiver, str) or not receiver:
                continue
            key = (jw_thread_id, receiver)
            if (
                key in self._collab_hydration_keys
                or key in self._collab_hydrated_terminal
            ):
                continue
            self._collab_hydration_keys.add(key)
            task = asyncio.create_task(
                self._hydrate_collab_child_once(jw_thread_id, parent_item_id, receiver)
            )
            self._collab_hydration_tasks.add(task)
            task.add_done_callback(self._collab_hydration_tasks.discard)

    def _schedule_workspace_git_checkpoint(
        self, jw_thread_id: str, turn_id: str, status: str
    ) -> None:
        record = self._threads.get(jw_thread_id)
        cwd = str(record.get("cwd") or "") if isinstance(record, dict) else ""
        if not cwd:
            return
        workspace = Path(cwd).expanduser().resolve()
        # Tests and non-JW direct Codex threads do not necessarily carry the
        # task binding metadata.  Only real task workspaces are checkpointed.
        if not (workspace / "task.json").is_file():
            return

        async def run_checkpoint() -> None:
            # Let final file writes and child-agent cleanup settle first.  The
            # checkpoint is deliberately best-effort and never affects the turn.
            await asyncio.sleep(0.2)
            short_turn = turn_id[:10] if turn_id else "unknown"
            await asyncio.to_thread(
                checkpoint_workspace_git,
                workspace,
                f"Checkpoint after turn {short_turn} ({status or 'completed'})",
            )

        task = asyncio.create_task(run_checkpoint())
        self._workspace_git_checkpoint_tasks.add(task)
        task.add_done_callback(self._workspace_git_checkpoint_tasks.discard)

    def _handle_connection_closed(self, subscription: bool = False) -> None:
        """Fail every in-flight turn when the app-server connection drops.

        Completion notifications are fire-and-forget over the websocket, so a
        dropped connection permanently loses the outcome of any running turn.
        Without reconciliation those turns would occupy `_active_turns` (and
        any watcher polling them) forever.
        """
        import logging

        logging.getLogger(__name__).warning(
            "Codex connection close handler: %d active turns",
            len(self._active_turns),
        )
        if subscription:
            self._unload_threads(subscription=True)
        for jw_thread_id, active_turn in list(self._active_turns.items()):
            if (
                self._threads.get(jw_thread_id, {}).get("provider") == CHATGPT
            ) != subscription:
                continue
            self._active_turns.pop(jw_thread_id, None)
            self._append_event(
                jw_thread_id,
                {
                    "type": "turn.completed",
                    "turnId": active_turn,
                    "status": "interrupted",
                    "error": {
                        "message": "Codex app-server 连接中断，本轮运行结果丢失。"
                    },
                },
            )

    def _pending_references(self, thread_id: str) -> list[str]:
        access = self._reference_checks.get(thread_id)
        if not access:
            return []
        pending = missing_reads(self.state_dir, thread_id, access)
        if not pending:
            self._reference_checks.pop(thread_id, None)
        return pending

    async def _handle_notification(self, method: str, params: dict[str, Any]) -> None:
        codex_thread_id = params.get("threadId")
        if not isinstance(codex_thread_id, str):
            return
        jw_thread_id = self._jw_thread_for_codex(codex_thread_id)
        if jw_thread_id is None:
            return
        turn_id = (
            params.get("turnId") if isinstance(params.get("turnId"), str) else None
        )

        # Stop hooks run after the model has already streamed its answer. Keep
        # unverified text out of the live chat, replay log and future references.
        if jw_thread_id in self._reference_checks and (
            method == "item/agentMessage/delta"
            or (
                method in {"item/started", "item/completed"}
                and isinstance(params.get("item"), dict)
                and params["item"].get("type") == "agentMessage"
            )
        ):
            if method == "item/agentMessage/delta":
                return
            if self._pending_references(jw_thread_id):
                return

        if method in {"item/started", "item/completed"}:
            item = params.get("item")
            if isinstance(item, dict):
                stored = self._normalize_collab_item(dict(item))
                if method == "item/completed" and stored.get("type") == "agentMessage":
                    item_key = (jw_thread_id, str(stored.get("id") or ""))
                    scrubber = self._message_scrubbers.pop(item_key, None)
                    if scrubber is not None:
                        flushed = scrubber.flush()
                        if flushed:
                            self._append_event(
                                jw_thread_id,
                                {
                                    "type": "message.delta",
                                    "turnId": turn_id,
                                    "itemId": item_key[1],
                                    "delta": flushed,
                                },
                            )
                    if isinstance(stored.get("text"), str):
                        from jw.memory.scrubber import strip_injected_memory_tags

                        stored["text"] = strip_injected_memory_tags(stored["text"])
                if turn_id:
                    stored["turnId"] = turn_id
                    record = self._threads.get(jw_thread_id) or {}
                    turn_inputs = record.get("turnInputs")
                    display_text = (
                        turn_inputs.get(turn_id)
                        if isinstance(turn_inputs, dict)
                        else None
                    )
                    if display_text is None:
                        display_text = record.get("pendingTurnInput")
                    if stored.get("type") == "userMessage" and isinstance(
                        display_text, str
                    ):
                        stored["content"] = [{"type": "text", "text": display_text}]
                if (
                    turn_id
                    and stored.get("type") == "commandExecution"
                    and record.get("researchScope")
                ):
                    from .research_execution import observe
                    import time as clock

                    if method == "item/started":
                        stored.update(
                            observedScope=record["researchScope"].get("scope_id"),
                            observedAtMs=int(clock.time() * 1000),
                        )
                    else:
                        old = next(
                            (
                                i
                                for i in reversed(self._items.get(jw_thread_id, []))
                                if i.get("id") == stored.get("id")
                                and i.get("turnId") == turn_id
                            ),
                            {},
                        )
                        stored.update(
                            observedScope=old.get("observedScope"),
                            observedAtMs=old.get("observedAtMs"),
                        )
                        await asyncio.to_thread(
                            observe, self.state_dir, record, stored, True
                        )
                self._upsert_item(jw_thread_id, stored)
                message = _item_message(stored)
                if message is not None and method == "item/completed":
                    self._upsert_message(jw_thread_id, message)
                self._append_event(
                    jw_thread_id,
                    {
                        "type": "item.started"
                        if method == "item/started"
                        else "item.completed",
                        "turnId": turn_id,
                        "item": stored,
                    },
                )
                if method == "item/completed":
                    self._schedule_collab_child_hydration(jw_thread_id, stored)
            return
        if method == "item/agentMessage/delta":
            item_id = params.get("itemId")
            delta = params.get("delta")
            if isinstance(item_id, str) and isinstance(delta, str):
                from jw.memory.scrubber import StreamingContextScrubber

                scrubber_key = (jw_thread_id, item_id)
                scrubber = self._message_scrubbers.get(scrubber_key)
                if scrubber is None:
                    scrubber = StreamingContextScrubber()
                    self._message_scrubbers[scrubber_key] = scrubber
                clean_delta = scrubber.feed(delta)
                if not clean_delta:
                    return
                messages = self._messages.setdefault(jw_thread_id, [])
                for index, message in enumerate(messages):
                    if message.get("id") == item_id:
                        messages[index] = {
                            **message,
                            "content": str(message.get("content") or "") + clean_delta,
                        }
                        break
                else:
                    messages.append(
                        {"type": "ai", "id": item_id, "content": clean_delta}
                    )
                self._append_event(
                    jw_thread_id,
                    {
                        "type": "message.delta",
                        "turnId": turn_id,
                        "itemId": item_id,
                        "delta": clean_delta,
                    },
                )
            return
        if method == "item/commandExecution/outputDelta":
            item_id = params.get("itemId")
            delta = params.get("delta")
            if isinstance(item_id, str) and isinstance(delta, str):
                items = self._items.setdefault(jw_thread_id, [])
                for item in items:
                    if item.get("id") == item_id:
                        item["aggregatedOutput"] = (
                            str(item.get("aggregatedOutput") or "") + delta
                        )
                        break
                else:
                    items.append(
                        {
                            "type": "commandExecution",
                            "id": item_id,
                            "aggregatedOutput": delta,
                        }
                    )
                self._append_event(
                    jw_thread_id,
                    {
                        "type": "item.outputDelta",
                        "turnId": turn_id,
                        "itemId": item_id,
                        "delta": delta,
                    },
                )
            return
        if method in {
            "item/reasoning/summaryTextDelta",
            "item/reasoning/textDelta",
            "item/reasoning/summaryPartAdded",
            "item/plan/delta",
        }:
            item_id = params.get("itemId")
            if isinstance(item_id, str):
                items = self._items.setdefault(jw_thread_id, [])
                item = next(
                    (entry for entry in items if entry.get("id") == item_id), None
                )
                if item is None:
                    item = {
                        "type": "plan" if method == "item/plan/delta" else "reasoning",
                        "id": item_id,
                    }
                    items.append(item)
                event_type = "item.reasoningDelta"
                field = "summary"
                index = 0
                delta = ""
                if method == "item/reasoning/summaryPartAdded":
                    field = "summary"
                    index = int(params.get("summaryIndex") or 0)
                    event_type = "item.reasoningPartAdded"
                elif method == "item/reasoning/textDelta":
                    field = "content"
                    index = int(params.get("contentIndex") or 0)
                    delta = str(params.get("delta") or "")
                elif method == "item/plan/delta":
                    field = "text"
                    delta = str(params.get("delta") or "")
                    event_type = "item.planDelta"
                    item["text"] = str(item.get("text") or "") + delta
                else:
                    index = int(params.get("summaryIndex") or 0)
                    delta = str(params.get("delta") or "")
                if field in {"summary", "content"}:
                    values = item.setdefault(field, [])
                    if not isinstance(values, list):
                        values = []
                        item[field] = values
                    while len(values) <= index:
                        values.append("")
                    values[index] = str(values[index] or "") + delta
                self._append_event(
                    jw_thread_id,
                    {
                        "type": event_type,
                        "turnId": turn_id,
                        "itemId": item_id,
                        "field": field,
                        "index": index,
                        "delta": delta,
                    },
                )
            return
        if method == "item/fileChange/patchUpdated":
            item_id = params.get("itemId")
            changes = params.get("changes")
            if isinstance(item_id, str) and isinstance(changes, list):
                items = self._items.setdefault(jw_thread_id, [])
                for item in items:
                    if item.get("id") == item_id:
                        item["changes"] = changes
                        break
                else:
                    items.append(
                        {"type": "fileChange", "id": item_id, "changes": changes}
                    )
                self._append_event(
                    jw_thread_id,
                    {
                        "type": "item.patchUpdated",
                        "turnId": turn_id,
                        "itemId": item_id,
                        "changes": changes,
                    },
                )
            return
        if method == "item/mcpToolCall/progress":
            item_id = params.get("itemId")
            message = params.get("message")
            if isinstance(item_id, str) and isinstance(message, str):
                items = self._items.setdefault(jw_thread_id, [])
                for item in items:
                    if item.get("id") == item_id:
                        progress = item.setdefault("progress", [])
                        if isinstance(progress, list):
                            progress.append(message)
                        break
                self._append_event(
                    jw_thread_id,
                    {
                        "type": "item.progress",
                        "turnId": turn_id,
                        "itemId": item_id,
                        "message": message,
                    },
                )
            return
        if method == "turn/started":
            turn = params.get("turn") if isinstance(params.get("turn"), dict) else {}
            started_turn = str(turn.get("id") or "")
            if started_turn and self._turn_status(jw_thread_id, started_turn) is None:
                already_tracked = self._active_turns.get(jw_thread_id) == started_turn
                self._active_turns[jw_thread_id] = started_turn
                if not already_tracked:
                    self._append_event(
                        jw_thread_id, {"type": "turn.started", "turnId": started_turn}
                    )
            return
        if method == "thread/goal/updated":
            goal = params.get("goal")
            if isinstance(goal, dict):
                record = self._threads.get(jw_thread_id)
                if record is not None:
                    record["goal"] = goal
                self._append_event(
                    jw_thread_id,
                    {"type": "goal.updated", "turnId": turn_id, "goal": goal},
                )
            return
        if method == "thread/goal/cleared":
            record = self._threads.get(jw_thread_id)
            if record is not None:
                record.pop("goal", None)
            self._append_event(
                jw_thread_id, {"type": "goal.cleared", "turnId": turn_id}
            )
            return
        if method == "turn/completed":
            for scrubber_key in [
                key for key in self._message_scrubbers if key[0] == jw_thread_id
            ]:
                scrubber = self._message_scrubbers.pop(scrubber_key, None)
                if scrubber is not None:
                    flushed = scrubber.flush()
                    if flushed:
                        self._append_event(
                            jw_thread_id,
                            {
                                "type": "message.delta",
                                "turnId": turn_id,
                                "itemId": scrubber_key[1],
                                "delta": flushed,
                            },
                        )
            turn = params.get("turn") if isinstance(params.get("turn"), dict) else {}
            completed_turn = str(turn.get("id") or turn_id or "")
            if turn.get("status") == "completed" and (
                missing := self._pending_references(jw_thread_id)
            ):
                turn = {
                    **turn,
                    "status": "failed",
                    "error": {
                        "message": "未能读取所需原文或原始文件，已停止作答。请检查"
                        + "、".join(missing)
                        + "。"
                    },
                }
            self._reference_checks.pop(jw_thread_id, None)
            if self._active_turns.get(jw_thread_id) == completed_turn:
                self._active_turns.pop(jw_thread_id, None)
            record = self._threads.get(jw_thread_id)
            if record is not None and completed_turn:
                from jw.research_mode import read_review, write_review

                if record.get("cwd"):
                    review = read_review(record["cwd"], record["codexThreadId"])
                    if (
                        review.get("mode") == "rigorous"
                        and review.get("status") in ("pending", "reviewing")
                        and review.get("turn_id") in (None, completed_turn)
                    ):
                        review.update(
                            {
                                "status": "failed",
                                "level": "证据不足",
                                "error": "本轮结束时独立复核未完成",
                                "turn_status": turn.get("status"),
                            }
                        )
                        write_review(record["cwd"], review)
                statuses = record.setdefault("completedTurns", {})
                if isinstance(statuses, dict):
                    statuses[completed_turn] = str(turn.get("status") or "unknown")
                    while len(statuses) > 300:
                        statuses.pop(next(iter(statuses)))
            scope = (record or {}).get("researchScope") or {}
            waiting = False
            if scope.get("research") and turn.get("status") == "completed":
                from .research_jobs import outstanding, record_response, INPUT_ERRORS

                try:
                    if (
                        scope.get("mode") in {"followup", "execute"}
                        and scope.get("scope_id")
                        and record.get("cwd")
                    ):
                        reply = next(
                            (
                                i.get("text", "")
                                for i in reversed(self._items.get(jw_thread_id, []))
                                if i.get("type") == "agentMessage"
                                and i.get("turnId") == completed_turn
                                and i.get("phase") in (None, "final_answer")
                            ),
                            "",
                        )
                        await asyncio.to_thread(
                            record_response,
                            self.state_dir,
                            Path(record["cwd"]),
                            scope,
                            reply,
                        )
                except (*INPUT_ERRORS, sqlite3.Error):
                    import logging

                    logging.getLogger(__name__).exception(
                        "Could not bind author response to review"
                    )
                try:
                    waiting = await asyncio.to_thread(
                        outstanding, self.state_dir, scope
                    )
                except sqlite3.Error:
                    waiting = True
            self._append_event(
                jw_thread_id,
                {
                    **({"researchPending": True} if waiting else {}),
                    "type": "turn.completed",
                    "turnId": completed_turn or None,
                    "status": turn.get("status"),
                    "error": turn.get("error"),
                },
            )
            completion_waiter = self._turn_completion_waiters.get(
                (jw_thread_id, completed_turn)
            )
            if completion_waiter is not None:
                completion_waiter.set()
            scope = (record or {}).get("researchScope") or {}
            if record and scope.get("research") and scope.get("mode") != "clarify":
                from .evidence import review_status

                record["evidenceReview"] = await asyncio.to_thread(
                    review_status, self.state_dir, Path(record["cwd"]), scope
                )
                self._save_state()
            if scope.get("mode") in {"clarify", "review"}:
                return
            self._schedule_workspace_git_checkpoint(
                jw_thread_id,
                completed_turn,
                str(turn.get("status") or "completed"),
            )
            return
        if method in {"error", "warning"}:
            self._append_event(
                jw_thread_id,
                {
                    "type": "runtime.error" if method == "error" else "runtime.warning",
                    "turnId": turn_id,
                    "payload": params,
                },
            )
            return
        if method == "thread/tokenUsage/updated":
            token_usage = params.get("tokenUsage")
            if isinstance(token_usage, dict):
                self._token_usage[jw_thread_id] = token_usage
                self._append_event(
                    jw_thread_id,
                    {
                        "type": "thread.tokenUsage",
                        "turnId": turn_id,
                        "tokenUsage": token_usage,
                    },
                )
            return
        if method == "thread/status/changed":
            self._append_event(
                jw_thread_id,
                {"type": "thread.status", "status": params.get("status")},
            )

    async def _handle_server_request(
        self, request_id: Any, method: str, params: dict[str, Any]
    ) -> dict[str, Any]:
        codex_thread_id = params.get("threadId")
        jw_thread_id = self._jw_thread_for_codex(
            codex_thread_id if isinstance(codex_thread_id, str) else None
        )
        approval_id = str(uuid.uuid4())
        approval = {
            "approvalId": approval_id,
            "method": method,
            "params": params,
            "jwThreadId": jw_thread_id,
            "createdAt": time.time(),
        }
        if jw_thread_id is not None:
            loop = asyncio.get_running_loop()
            waiter: asyncio.Future[dict[str, Any]] = loop.create_future()
            self._pending_approvals[approval_id] = approval
            self._approval_waiters[approval_id] = waiter
            self._append_event(
                jw_thread_id, {"type": "approval.requested", "approval": approval}
            )
            try:
                try:
                    result = await asyncio.wait_for(waiter, timeout=15 * 60)
                except TimeoutError:
                    approval["reason"] = "timeout"
                    result = {"decision": "decline"}
                decision = str(result.get("decision") or "decline")
                approval["decision"] = decision
                self._append_event(
                    jw_thread_id, {"type": "approval.resolved", "approval": approval}
                )
                if method in {"execCommandApproval", "applyPatchApproval"}:
                    return {"decision": "approved" if decision == "accept" else "abort"}
                if method == "item/tool/requestUserInput":
                    # the CLI expects the answers map verbatim; decline/cancel
                    # or a failed UI round-trip degrades to an empty map, which
                    # core reads as "every question skipped".
                    answers = result.get("answers")
                    return {"answers": answers if isinstance(answers, dict) else {}}
                return {"decision": decision}
            finally:
                self._pending_approvals.pop(approval_id, None)
                self._approval_waiters.pop(approval_id, None)
        return {"decision": "decline"}


_service: CodexRuntimeService | None = None


async def close_chatgpt_session() -> None:
    if _service is not None:
        await _service.chatgpt.close()


def codex_runtime_service() -> CodexRuntimeService:
    global _service
    if _service is None:
        _service = CodexRuntimeService()
    return _service


def runtime_thread_rows(state_dir: Path | None = None) -> list[dict[str, Any]]:
    """Thread rows read from persisted state only.

    The MCP bridge runs outside the server process; it must never spin up a
    CodexRuntimeService (and with it an app-server client) just to list
    candidate conversations. Status is approximated from the persisted active
    turn and the last turn.completed event.
    """

    import os

    directory = state_dir or Path(
        os.environ.get("JW_CODEX_RUNTIME_STATE_DIR") or default_runtime_state_dir()
    )
    try:
        raw = json.loads((directory / "runtime-state.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    threads = raw.get("threads") if isinstance(raw.get("threads"), dict) else {}
    events = raw.get("events") if isinstance(raw.get("events"), dict) else {}
    active = (
        raw.get("active_turns") if isinstance(raw.get("active_turns"), dict) else {}
    )
    rows = []
    for thread_id, record in threads.items():
        if not isinstance(record, dict) or record.get("kind") == "cron":
            continue
        status = "busy" if thread_id in active else "idle"
        for event in reversed((events.get(thread_id) or [])[-20:]):
            if event.get("type") != "turn.completed":
                continue
            if thread_id not in active:
                if event.get("status") == "interrupted":
                    status = "interrupted"
                elif event.get("error"):
                    status = "error"
            break
        rows.append(
            {
                "id": thread_id,
                "codexThreadId": record.get("codexThreadId"),
                "updatedAt": record.get("updatedAt") or record.get("createdAt") or 0,
                "status": status,
                "kind": record.get("kind") or "chat",
                "title": record.get("title"),
                "modelOverride": record.get("modelOverride"),
                "cwd": record.get("cwd"),
            }
        )
    rows.sort(key=lambda row: float(row.get("updatedAt") or 0), reverse=True)
    return rows
