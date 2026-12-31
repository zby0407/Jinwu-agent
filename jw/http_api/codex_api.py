"""HTTP surface for the Codex app-server runtime adapter."""

from __future__ import annotations

import asyncio
import json
import secrets
from collections.abc import AsyncGenerator
from typing import Any

from starlette.requests import Request
from starlette.responses import JSONResponse, StreamingResponse
from starlette.routing import Route

from jw.config import get_effective_config
from jw.codex_runtime import agent_settings
from jw.codex_runtime.chatgpt import (
    CHATGPT,
    LOCAL_CHAT,
    UNAVAILABLE,
    SubscriptionError,
    require_local_chat,
)
from jw.codex_runtime.service import (
    CodexRuntimeError,
    UnsupportedCodexModelError,
    codex_runtime_service,
)


class LocalChatRoute(Route):
    async def handle(self, scope, receive, send):
        request = Request(scope)
        proof = request.headers.get("x-jw-chat-bridge", "")
        if (
            request.client
            and request.client.host in {"127.0.0.1", "::1"}
            and len(proof) == 64
            and proof.isascii()
        ):
            try:
                expected = (
                    codex_runtime_service().state_dir / "chat-bridge"
                ).read_text()
            except (OSError, UnicodeError):
                expected = ""
            if secrets.compare_digest(proof, expected):
                token = LOCAL_CHAT.set(asyncio.current_task())
                try:
                    return await super().handle(scope, receive, send)
                finally:
                    LOCAL_CHAT.reset(token)
        return await super().handle(scope, receive, send)


async def post_chatgpt_account(request: Request) -> JSONResponse:
    headers = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}
    try:
        require_local_chat()
    except SubscriptionError as exc:
        return _error(exc, 403)
    body = await _json_body(request)
    if isinstance(body, JSONResponse):
        return body
    action = body.get("action")
    if action not in ("status", "start", "cancel", "logout"):
        return _error(ValueError("未知的 ChatGPT 操作。"))
    try:
        result = await codex_runtime_service().chatgpt.manage(action)
        return JSONResponse(result, headers=headers)
    except SubscriptionError as exc:
        return _error(exc, 409)
    except Exception:
        return _error(SubscriptionError(UNAVAILABLE), 503)


def _error(exc: Exception, status: int = 400) -> JSONResponse:
    if isinstance(exc, SubscriptionError) and not LOCAL_CHAT.get():
        status = 403
    code = (
        "unsupported_model_provider"
        if isinstance(exc, UnsupportedCodexModelError)
        else "codex_runtime_error"
    )
    return JSONResponse(
        {"error": str(exc), "code": code},
        status_code=status,
        headers={"Cache-Control": "no-store"},
    )


async def _json_body(request: Request) -> dict[str, Any] | JSONResponse:
    try:
        body = await request.json()
    except json.JSONDecodeError:
        return JSONResponse(
            {"error": "request body must be valid JSON"}, status_code=400
        )
    if not isinstance(body, dict):
        return JSONResponse(
            {"error": "request body must be a JSON object"}, status_code=400
        )
    return body


def _string(body: dict[str, Any], name: str, required: bool = True) -> str | None:
    value = body.get(name)
    if isinstance(value, str) and value.strip():
        return value.strip()
    if required:
        raise CodexRuntimeError(f"{name} must be a non-empty string.")
    return None


async def _model_defaults(body: dict[str, Any]) -> tuple[str | None, str | None]:
    model = _string(body, "model", required=False)
    provider = _string(body, "provider", required=False)
    if body.get("provider") is not None and not provider:
        raise UnsupportedCodexModelError("模型账号标识无效。")
    if provider == CHATGPT:
        require_local_chat()
    if model and provider:
        return model, provider
    thread_id = _string(body, "threadId", required=False)
    if thread_id:
        record = codex_runtime_service()._threads.get(thread_id) or {}
        override = record.get("modelOverride") or {}
        if record.get("provider") == CHATGPT:
            require_local_chat()
            if provider and provider != CHATGPT:
                raise UnsupportedCodexModelError("请新建会话使用 API 账号。")
            return model or override.get("model") or record.get("model"), CHATGPT
        if not provider or provider == override.get("model_provider"):
            model = model or override.get("model")
            provider = provider or override.get("model_provider")
    cfg = await asyncio.to_thread(get_effective_config)
    if provider and provider != cfg.provider and not model:
        raise UnsupportedCodexModelError("请选择此账号的模型。")
    return model or cfg.model, provider or cfg.provider


async def get_codex_status(_request: Request) -> JSONResponse:
    try:
        return JSONResponse(
            await codex_runtime_service().status(),
            headers={"Cache-Control": "no-store"},
        )
    except Exception as exc:
        return _error(exc, 503)


async def post_codex_thread(request: Request) -> JSONResponse:
    body = await _json_body(request)
    if isinstance(body, JSONResponse):
        return body
    try:
        model, provider = await _model_defaults(body)
        service = codex_runtime_service()
        thread_id = _string(body, "threadId") or ""
        record = await service.ensure_thread(
            thread_id=thread_id,
            cwd=_string(body, "cwd") or "",
            model=model,
            provider=provider,
            approval_mode=_string(body, "approvalMode", required=False) or "manual",
        )
        if body.get("model") and body.get("provider"):
            record = service.update_thread_metadata(
                thread_id,
                {"modelOverride": {"model": model, "model_provider": provider}},
            )
        return JSONResponse({"thread": record}, headers={"Cache-Control": "no-store"})
    except Exception as exc:
        return _error(exc)


async def get_codex_thread(request: Request) -> JSONResponse:
    thread_id = request.path_params["thread_id"]
    after = int(request.query_params.get("after", "0") or 0)
    return JSONResponse(
        codex_runtime_service().snapshot(thread_id, after),
        headers={"Cache-Control": "no-store"},
    )


async def get_codex_thread_metadata(request: Request) -> JSONResponse:
    try:
        metadata = codex_runtime_service().thread_title_metadata(
            request.path_params["thread_id"]
        )
        return JSONResponse(metadata, headers={"Cache-Control": "no-store"})
    except Exception as exc:
        return _error(exc, 404)


async def post_codex_turn(request: Request) -> JSONResponse:
    body = await _json_body(request)
    if isinstance(body, JSONResponse):
        return body
    try:
        model, provider = await _model_defaults(body)
        result = await codex_runtime_service().start_turn(
            thread_id=_string(body, "threadId") or "",
            text=_string(body, "text") or "",
            cwd=_string(body, "cwd") or "",
            model=model,
            provider=provider,
            approval_mode=_string(body, "approvalMode", required=False) or "manual",
            research_mode=_string(body, "researchMode", required=False),
            user_input=True,
        )
        return JSONResponse(result, headers={"Cache-Control": "no-store"})
    except Exception as exc:
        return _error(exc)


async def post_whiteboard_dispatch(request: Request) -> JSONResponse:
    """Start exactly one project turn for the selected, saved human comments."""
    import time
    import uuid
    from pathlib import Path

    from filelock import FileLock, Timeout

    from jw.http_api.projects_api import _collect_project_threads, _workspace_base
    from jw.project_whiteboard import Whiteboard, dispatch_message
    from jw.project_workspace import (
        ProjectWorkspaceError,
        resolve_project_from_workspace,
    )
    from jw.workspaces import ensure_thread_workspace

    body = await _json_body(request)
    if isinstance(body, JSONResponse):
        return body
    try:
        base = _workspace_base()
        project = _string(body, "projectId") or ""
        board = Whiteboard(base, project)
        selected = body.get("commentIds")
        destination = body.get("threadId")
        if destination is not None and (
            not isinstance(destination, str) or not destination.strip()
        ):
            raise ValueError("请选择有效的目标会话。")
        # Serialize sends across tabs, without holding the scene lock over a model call.
        with FileLock(str(board.dispatch_lock), timeout=0):
            scene = await asyncio.to_thread(board.read)
            if scene["revision"] != body.get("revision"):
                return _error(ValueError("白板已更新，请核对批注后再发送。"), 409)
            text = dispatch_message(scene, selected, body.get("instruction", ""))
            if destination:
                threads = await asyncio.to_thread(
                    _collect_project_threads, base, project
                )
                thread = next((t for t in threads if t["id"] == destination), None)
                if not thread or resolve_project_from_workspace(
                    Path(thread["cwd"])
                ) != (base, project):
                    raise ValueError("只能派发到本课题已有的会话。")
                if thread["status"] == "busy" or thread["needs_user_input"]:
                    return _error(
                        ValueError("会话正在处理任务，请稍后重试或选择其他会话。"), 409
                    )
                thread_id, cwd = destination, thread["cwd"]
            else:
                thread_id = str(uuid.uuid4())
                binding = await asyncio.to_thread(
                    ensure_thread_workspace,
                    thread_id,
                    base,
                    project_id=project,
                    shared=True,
                )
                cwd = binding.workspace
                if resolve_project_from_workspace(Path(cwd)) != (base, project):
                    raise ValueError("无法确定本课题的工作区。")
            model, provider = await _model_defaults({"threadId": thread_id})
            result = await codex_runtime_service().start_turn(
                thread_id=thread_id,
                cwd=cwd,
                text=text,
                model=model,
                provider=provider,
                approval_mode="auto",
                user_input=True,
            )
            if not result.get("turnId"):
                raise CodexRuntimeError("未收到会话确认，请在会话中核对。")
            receipt = dict(
                threadId=thread_id,
                turnId=result["turnId"],
                sentAt=int(time.time() * 1000),
            )
            await asyncio.to_thread(board.delivered, selected, receipt)
            return JSONResponse(receipt, headers={"Cache-Control": "no-store"})
    except Timeout:
        return _error(ValueError("已有一批批注正在发送，请稍后重试。"), 409)
    except ProjectWorkspaceError as exc:
        return _error(ValueError(exc.message), exc.status)
    except Exception as exc:
        return _error(exc)


async def post_codex_interrupt(request: Request) -> JSONResponse:
    body = await _json_body(request)
    if isinstance(body, JSONResponse):
        return body
    try:
        result = await codex_runtime_service().interrupt_turn(
            thread_id=_string(body, "threadId") or "",
            turn_id=_string(body, "turnId", required=False),
        )
        return JSONResponse(result, headers={"Cache-Control": "no-store"})
    except Exception as exc:
        return _error(exc)


async def post_codex_approval(request: Request) -> JSONResponse:
    body = await _json_body(request)
    if isinstance(body, JSONResponse):
        return body
    try:
        raw_answers = body.get("answers")
        result = await codex_runtime_service().decide_approval(
            approval_id=_string(body, "approvalId") or "",
            decision=_string(body, "decision") or "",
            answers=raw_answers if isinstance(raw_answers, dict) else None,
        )
        return JSONResponse(result, headers={"Cache-Control": "no-store"})
    except Exception as exc:
        return _error(exc)


async def post_codex_message_withdraw(request: Request) -> JSONResponse:
    body = await _json_body(request)
    if isinstance(body, JSONResponse):
        return body
    try:
        result = await codex_runtime_service().withdraw_message(
            thread_id=_string(body, "threadId") or "",
            message_id=_string(body, "messageId") or "",
        )
        return JSONResponse(result, headers={"Cache-Control": "no-store"})
    except Exception as exc:
        return _error(exc)


async def post_codex_message_edit(request: Request) -> JSONResponse:
    body = await _json_body(request)
    if isinstance(body, JSONResponse):
        return body
    try:
        model, provider = await _model_defaults(body)
        result = await codex_runtime_service().edit_message(
            thread_id=_string(body, "threadId") or "",
            message_id=_string(body, "messageId") or "",
            text=_string(body, "text") or "",
            cwd=_string(body, "cwd") or "",
            model=model,
            provider=provider,
            approval_mode=_string(body, "approvalMode", required=False) or "manual",
        )
        return JSONResponse(result, headers={"Cache-Control": "no-store"})
    except Exception as exc:
        return _error(exc)


async def post_codex_thread_fork(request: Request) -> JSONResponse:
    body = await _json_body(request)
    if isinstance(body, JSONResponse):
        return body
    try:
        result = await codex_runtime_service().fork_thread(
            thread_id=request.path_params["thread_id"],
            message_id=_string(body, "messageId") or "",
        )
        return JSONResponse(result, headers={"Cache-Control": "no-store"})
    except Exception as exc:
        return _error(exc)


async def get_codex_branches(request: Request) -> JSONResponse:
    try:
        result = codex_runtime_service().branches(
            request.query_params.get("threadId") or ""
        )
        return JSONResponse(result, headers={"Cache-Control": "no-store"})
    except Exception as exc:
        return _error(exc)


async def post_codex_branch_select(request: Request) -> JSONResponse:
    body = await _json_body(request)
    if isinstance(body, JSONResponse):
        return body
    try:
        result = codex_runtime_service().select_branch(
            _string(body, "threadId") or "", _string(body, "branchId") or ""
        )
        return JSONResponse(result, headers={"Cache-Control": "no-store"})
    except Exception as exc:
        return _error(exc)


async def post_codex_message_regenerate(request: Request) -> JSONResponse:
    body = await _json_body(request)
    if isinstance(body, JSONResponse):
        return body
    try:
        result = await codex_runtime_service().regenerate_message(
            thread_id=_string(body, "threadId") or "",
            message_id=_string(body, "messageId") or "",
        )
        return JSONResponse(result, headers={"Cache-Control": "no-store"})
    except Exception as exc:
        return _error(exc)


async def post_codex_regeneration_cleanup(request: Request) -> JSONResponse:
    body = await _json_body(request)
    if isinstance(body, JSONResponse):
        return body
    try:
        result = await codex_runtime_service().cleanup_regenerated_thread(
            thread_id=request.path_params["thread_id"],
            turn_id=_string(body, "turnId", required=False),
        )
        return JSONResponse(result, headers={"Cache-Control": "no-store"})
    except Exception as exc:
        return _error(exc)


async def post_codex_info(request: Request) -> JSONResponse:
    body = await _json_body(request)
    if isinstance(body, JSONResponse):
        return body
    try:
        result = await codex_runtime_service().read_info(
            kind=_string(body, "kind") or "",
            thread_id=_string(body, "threadId", required=False),
        )
        return JSONResponse(result, headers={"Cache-Control": "no-store"})
    except Exception as exc:
        return _error(exc)


async def post_codex_goal(request: Request) -> JSONResponse:
    body = await _json_body(request)
    if isinstance(body, JSONResponse):
        return body
    try:
        token_budget = body.get("tokenBudget")
        result = await codex_runtime_service().goal_command(
            thread_id=_string(body, "threadId") or "",
            action=_string(body, "action") or "get",
            objective=_string(body, "objective", required=False),
            token_budget=token_budget if isinstance(token_budget, int) else None,
        )
        return JSONResponse(result, headers={"Cache-Control": "no-store"})
    except Exception as exc:
        return _error(exc)


async def post_codex_compact(request: Request) -> JSONResponse:
    body = await _json_body(request)
    if isinstance(body, JSONResponse):
        return body
    try:
        result = await codex_runtime_service().compact_thread(
            _string(body, "threadId") or ""
        )
        return JSONResponse(result, headers={"Cache-Control": "no-store"})
    except Exception as exc:
        return _error(exc)


async def get_auto_compact(_request: Request) -> JSONResponse:
    try:
        settings = await codex_runtime_service().auto_compact_settings()
    except Exception:
        return _error(CodexRuntimeError("无法读取自动压缩设置。"), 503)
    return JSONResponse(settings, headers={"Cache-Control": "no-store"})


async def patch_auto_compact(request: Request) -> JSONResponse:
    body = await _json_body(request)
    if isinstance(body, JSONResponse):
        return body
    if "tokenLimit" not in body:
        return _error(CodexRuntimeError("请指定压缩上限，或传入 null 恢复自动模式。"))
    try:
        await codex_runtime_service().set_auto_compact_limit(body["tokenLimit"])
    except ValueError as exc:
        return _error(exc)
    except CodexRuntimeError as exc:
        return _error(exc, 409)
    except Exception:
        return _error(
            CodexRuntimeError("无法保存自动压缩设置，请重新读取后重试。"), 503
        )
    return JSONResponse(
        {"tokenLimit": body["tokenLimit"]}, headers={"Cache-Control": "no-store"}
    )


async def get_codex_events(request: Request) -> StreamingResponse:
    thread_id = request.path_params["thread_id"]
    after = int(request.query_params.get("after", "0") or 0)

    async def sse() -> AsyncGenerator[str, None]:
        async for event in codex_runtime_service().events(thread_id, after):
            seq = event.get("seq")
            event_id = f"id: {seq}\n" if isinstance(seq, int) else ""
            yield event_id + "data: " + json.dumps(event, ensure_ascii=False) + "\n\n"
            if await asyncio.sleep(0):
                pass

    return StreamingResponse(
        sse(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )


async def get_codex_thread_list(request: Request) -> JSONResponse:
    try:
        limit = max(1, min(100, int(request.query_params.get("limit", "20") or 20)))
        offset = max(0, int(request.query_params.get("offset", "0") or 0))
    except ValueError:
        return JSONResponse(
            {"error": "limit and offset must be integers"}, status_code=400
        )
    status = request.query_params.get("status") or None
    return JSONResponse(
        {"threads": codex_runtime_service().list_threads(limit, offset, status)},
        headers={"Cache-Control": "no-store"},
    )


async def patch_codex_thread_metadata(request: Request) -> JSONResponse:
    body = await _json_body(request)
    if isinstance(body, JSONResponse):
        return body
    title_limits = {
        "title": 100,
        "titleOperationId": 128,
        "expectedTitleOperationId": 128,
    }
    for field, limit in title_limits.items():
        if field not in body:
            continue
        value = body[field]
        if value is None and field in {"title", "titleOperationId"}:
            continue
        if not isinstance(value, str) or len(value) > limit:
            return JSONResponse(
                {"error": f"{field} must be a string of at most {limit} characters."},
                status_code=400,
            )
    allowed_title_sources = {"preview", "user", "generated"}
    if "titleSource" in body and body["titleSource"] not in allowed_title_sources:
        return JSONResponse({"error": "titleSource is invalid."}, status_code=400)
    allowed_title_statuses = {"pending", "generated", "failed", "idle"}
    if (
        "titleGenerationStatus" in body
        and body["titleGenerationStatus"] not in allowed_title_statuses
    ):
        return JSONResponse(
            {"error": "titleGenerationStatus is invalid."}, status_code=400
        )
    for field in (
        "claimTitleGeneration",
        "protectUserTitle",
    ):
        if field in body and not isinstance(body[field], bool):
            return JSONResponse(
                {"error": f"{field} must be a boolean."}, status_code=400
            )
    try:
        record, applied = codex_runtime_service().update_thread_metadata_with_result(
            request.path_params["thread_id"], body
        )
        return JSONResponse(
            {"thread": record, "applied": applied},
            headers={"Cache-Control": "no-store"},
        )
    except Exception as exc:
        return _error(exc)


async def post_codex_thread_delete(request: Request) -> JSONResponse:
    try:
        result = await codex_runtime_service().delete_thread(
            request.path_params["thread_id"]
        )
        return JSONResponse(result, headers={"Cache-Control": "no-store"})
    except Exception as exc:
        return _error(exc)


async def subagents(request: Request) -> JSONResponse:
    service = codex_runtime_service()
    try:
        if request.method == "POST":
            if (
                request.headers.get("content-type", "").split(";")[0].strip().lower()
                != "application/json"
            ):
                return _error(ValueError("需要 JSON 格式的配置。"), 415)
            body = await _json_body(request)
            if isinstance(body, JSONResponse):
                return body
            result = await service.update_subagents(body)
        else:
            data = await asyncio.to_thread(
                agent_settings.read_settings, service.state_dir
            )
            if request.url.path.endswith("/mentions"):
                result = {"mentions": agent_settings.roster(data)}
            else:
                result = await asyncio.to_thread(agent_settings.catalog, data)
        return JSONResponse(result, headers={"Cache-Control": "no-store"})
    except (agent_settings.Conflict, CodexRuntimeError) as exc:
        return _error(exc, 409)
    except ValueError as exc:
        return _error(exc)
    except (OSError, TimeoutError) as exc:
        return _error(exc, 503)


CODEX_ROUTES = [
    Route("/api/codex/subagents/mentions", subagents, methods=["GET"]),
    LocalChatRoute("/api/codex/subagents", subagents, methods=["GET", "POST"]),
    LocalChatRoute("/api/codex/chatgpt", post_chatgpt_account, methods=["POST"]),
    Route("/api/codex/status", get_codex_status, methods=["GET"]),
    Route("/api/codex/branches", get_codex_branches, methods=["GET"]),
    LocalChatRoute(
        "/api/codex/branches/select", post_codex_branch_select, methods=["POST"]
    ),
    LocalChatRoute("/api/codex/threads", post_codex_thread, methods=["POST"]),
    Route("/api/codex/threads/list", get_codex_thread_list, methods=["GET"]),
    Route("/api/codex/threads/{thread_id}", get_codex_thread, methods=["GET"]),
    Route(
        "/api/codex/threads/{thread_id}/metadata",
        get_codex_thread_metadata,
        methods=["GET"],
    ),
    Route("/api/codex/threads/{thread_id}/events", get_codex_events, methods=["GET"]),
    LocalChatRoute(
        "/api/codex/threads/{thread_id}/fork",
        post_codex_thread_fork,
        methods=["POST"],
    ),
    LocalChatRoute(
        "/api/codex/threads/{thread_id}/regeneration-cleanup",
        post_codex_regeneration_cleanup,
        methods=["POST"],
    ),
    LocalChatRoute("/api/codex/turns", post_codex_turn, methods=["POST"]),
    LocalChatRoute(
        "/api/codex/whiteboard/dispatch", post_whiteboard_dispatch, methods=["POST"]
    ),
    LocalChatRoute("/api/codex/interrupt", post_codex_interrupt, methods=["POST"]),
    LocalChatRoute(
        "/api/codex/messages/withdraw", post_codex_message_withdraw, methods=["POST"]
    ),
    LocalChatRoute(
        "/api/codex/messages/edit", post_codex_message_edit, methods=["POST"]
    ),
    LocalChatRoute(
        "/api/codex/messages/regenerate",
        post_codex_message_regenerate,
        methods=["POST"],
    ),
    LocalChatRoute("/api/codex/compact", post_codex_compact, methods=["POST"]),
    Route("/api/codex/auto-compact", get_auto_compact, methods=["GET"]),
    LocalChatRoute("/api/codex/auto-compact", patch_auto_compact, methods=["PATCH"]),
    LocalChatRoute("/api/codex/goal", post_codex_goal, methods=["POST"]),
    LocalChatRoute("/api/codex/info", post_codex_info, methods=["POST"]),
    LocalChatRoute("/api/codex/approvals", post_codex_approval, methods=["POST"]),
    LocalChatRoute(
        "/api/codex/threads/{thread_id}/metadata",
        patch_codex_thread_metadata,
        methods=["PATCH"],
    ),
    LocalChatRoute(
        "/api/codex/threads/{thread_id}/delete",
        post_codex_thread_delete,
        methods=["POST"],
    ),
]
