"""Project lifecycle events into the home inbox, independently of chat streaming."""

from datetime import UTC, datetime
from pathlib import Path

from jw.bot.service import bot_thread_id
from jw.workspaces import read_binding

_GOAL_BLOCKS = {
    "blocked": "目标受阻，请在会话中查看原因并补充信息。",
    "usageLimited": "已达用量上限，请检查可用额度。",
    "budgetLimited": "目标预算已用完，请调整预算后继续。",
}


def _approval_reason(approval):
    params = approval.get("params") or {}
    if approval.get("method") == "item/tool/requestUserInput":
        for question in params.get("questions") or []:
            if isinstance(question, dict) and question.get("question"):
                return str(question["question"])
        return "请在会话中回答 Agent 的问题。"
    return str(params.get("reason") or "操作需要授权，请在会话中确认。")


def record_event(inbox, record, event, items, active_turn):
    """Keep bounded transitions, not stream chunks or copies of tool payloads."""
    kind = event["type"]
    thread = event["threadId"]
    scope = record.get("researchScope") or {}
    if (
        record.get("kind") == "cron"
        or thread.startswith("cronjob-")
        or scope.get("mode") == "notification"
        or event.get("researchPending")
    ):
        return
    history = inbox.setdefault(thread, [])
    turn = event.get("turnId")
    if kind != "turn.completed":
        turn = turn or active_turn
    title = record.get("title") or (record.get("turnInputs") or {}).get(turn)
    title = title or record.get("pendingTurnInput") or f"研究会话 {thread[:8]}"
    status = "blocked"
    feedback = ""
    approval_id = None
    if kind == "research.settled":
        key = "research:" + event["batch"]
        if any(row["runId"] == f"agent:{thread}:{key}" for row in history):
            return
        title = scope.get("goal") or title
        feedback = event["feedback"]
        status = event["status"]
    elif kind == "approval.requested":
        approval = event["approval"]
        approval_id = approval["approvalId"]
        params = approval.get("params") or {}
        turn = params.get("turnId") or turn
        key = f"approval:{turn}:{params.get('itemId') or approval_id}"
        for row in history:
            if row["runId"] == f"agent:{thread}:{key}":
                row["approvalId"] = approval_id
                return
        feedback = _approval_reason(approval)
    elif scope.get("dispatch_id"):
        return
    elif kind.startswith("goal."):
        goal = event.get("goal") or {}
        state = goal.get("status")
        objective = goal.get("objective")
        identity = (objective, state)
        if tuple(record.get("lastInboxGoal", ())) == identity:
            return
        record["lastInboxGoal"] = list(identity)
        for row in history:
            if row["trigger"] == "goal" and row["status"] == "blocked":
                row["status"] = "resolved"
        if state == "complete":
            status = "completed"
        elif state in _GOAL_BLOCKS:
            feedback = goal.get("reason") or _GOAL_BLOCKS[state]
        else:
            return
        title = objective or title
        key = f"goal:{event['seq']}"
        if turn:
            history[:] = [
                row for row in history if row["runId"] != f"agent:{thread}:turn:{turn}"
            ]
    else:
        if not turn:
            return
        key = f"turn:{turn}"
        if any(row["runId"] == f"agent:{thread}:{key}" for row in history):
            return
        state = event.get("status")
        goal = record.get("goal") or {}
        if any(
            row.get("turnId") == turn and row["trigger"] == "goal" for row in history
        ):
            return
        if state == "completed" and not event.get("error"):
            if goal.get("status") in ("active", "paused", *_GOAL_BLOCKS):
                return
            status = "completed"
            feedback = next(
                (
                    item.get("text")
                    for item in reversed(items)
                    if item.get("turnId") == turn
                    and item.get("type") == "agentMessage"
                    and item.get("text")
                ),
                "",
            )
        elif state == "failed" or event.get("error"):
            status = "failed"
            feedback = "本轮运行失败，请查看会话中的错误详情后重试。"
        else:
            return
        for row in history:
            if row["trigger"] == "agent" and row["status"] == "failed":
                row["status"] = "resolved"
    timestamp = (
        datetime.fromtimestamp(event["time"], UTC).isoformat().replace("+00:00", "Z")
    )
    history.insert(
        0,
        {
            "runId": f"agent:{thread}:{key}",
            "threadId": thread,
            "turnId": turn,
            "jobName": str(title)[:120],
            "trigger": "goal" if kind.startswith("goal.") else "agent",
            "status": status,
            "feedback": str(feedback)[:500],
            "completedAt": timestamp,
            "approvalId": approval_id,
        },
    )
    del history[50:]


def agent_messages(base, snapshot, pending):
    bot = bot_thread_id(base)
    for thread, cwd, history in snapshot:
        if not history or not cwd or thread == bot:
            continue
        try:
            binding = read_binding(thread, base)
            if not binding or Path(binding.workspace) != Path(cwd).resolve():
                continue
        except (OSError, ValueError):
            continue
        for row in history:
            message = dict(row)
            approval = message.pop("approvalId")
            if approval and approval not in pending:
                message["status"] = "resolved"
            yield {
                **message,
                "jobId": None,
                "jobArchived": False,
                "startedAt": None,
                "deliverables": [],
            }
