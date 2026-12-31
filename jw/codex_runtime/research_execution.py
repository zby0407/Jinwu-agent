"""Observe native command lifetimes without copying commands, output or credentials."""

from __future__ import annotations

import json
import re
import time
from pathlib import Path

from . import research_jobs as jobs

LONG_MS = 30_000


def eligible(scope):
    return (
        scope.get("research")
        and scope.get("scope_id")
        and scope.get("mode") == "execute"
        and not scope.get("retired")
        and not scope.get("swarm_action")
        and not scope.get("bot")
        and not scope.get("flare_investigate")
        and not scope.get("thread_id", "").startswith("cronjob-")
    )


def launch_hint(root, workspace, scope, command, turn):
    """One bounded pre-flight intervention for likely batch launches per turn."""
    if (
        not eligible(scope)
        or not turn
        or not isinstance(command, str)
        or "track.py" in command
    ):
        return ""
    if not re.search(
        r"(?:^|[;&\s])(?:[\w./-]*/)?(?:python[\d.]*|Rscript|julia|torchrun)\s+(?:-\S+\s+)*\S*(?:train|experiment|study|simulate|benchmark|download|sweep|simulation)[\w.-]*\.(?:py|jl|r)\b",
        command,
        re.I,
    ):
        return ""
    if re.search(r"--(?:help|dry-run|smoke|pilot)\b", command):
        return ""
    with jobs._db(root) as db:
        if db.execute(
            "SELECT 1 FROM jobs WHERE workspace=? AND scope=? AND phase='pending' AND kind='experiment'",
            (str(workspace), scope["scope_id"]),
        ).fetchone():
            return ""
        db.execute(
            "CREATE TABLE IF NOT EXISTS launch_hints(scope TEXT,turn TEXT, PRIMARY KEY(scope,turn))"
        )
        if not db.execute(
            "INSERT OR IGNORE INTO launch_hints VALUES (?,?)", (scope["scope_id"], turn)
        ).rowcount:
            return ""
    return (
        "检测到可能耗时的实验，尚未启动。先调用 jw_experiment_watch 登记全新状态和结果路径，"
        "对照任务传 comparison，再在原沙箱用返回的 local_runner 后台运行一次，确认启动后结束本轮等待唤醒。"
        "若只是短时检查，可直接重试。"
    )


def observe(root, record, item, completed=False, now=None):
    if (
        item.get("type") != "commandExecution"
        or not item.get("id")
        or not item.get("turnId")
    ):
        return
    scope = record.get("researchScope") or {}
    if (
        not eligible(scope)
        or not record.get("cwd")
        or record.get("researchMode") == "rigorous"
    ):
        return
    workspace = Path(record["cwd"])
    if "track.py" in str(item.get("command", "")) and "work/" in str(
        item.get("command", "")
    ):
        return
    now = now or time.time()
    started = item.get("startedAtMs") or item.get("observedAtMs")
    # Ignore history replayed from older research grants.
    if item.get("observedScope") != scope["scope_id"]:
        return
    elapsed = item.get("durationMs") or (now * 1000 - started if started else 0)
    if elapsed < LONG_MS:
        return
    spec = dict(name="终端长任务", item=item["id"], turn=item["turnId"])
    key = jobs._register(
        root, workspace, scope, item["turnId"], "command", spec, now + 86400
    )["job_id"]
    result = dict(
        status="running", elapsed_seconds=int(elapsed / 1000), source="native_command"
    )
    if completed:
        code = item.get("exitCode")
        if item.get("status") in {"declined", "cancelled", "canceled", "interrupted"}:
            result.update(status="cancelled", error="终端已取消，未自动重试。")
        elif type(code) is int and code == 0 and item.get("status") == "completed":
            result.update(
                status="completed",
                exit_code=0,
                limitation="仅确认命令退出，尚需核验产物。",
            )
        else:
            shell_issue = "read-only variable: status" in str(
                item.get("aggregatedOutput", "")
            )
            reason = (
                "zsh 的 status 是只读变量。请使用 run_rc 等变量，检查主程序产物，勿将外层命令失败等同于计算失败。"
                if shell_issue
                else "核对日志后再决定是否重试。"
            )
            result.update(
                status="failed",
                exit_code=code,
                diagnosis="shell" if shell_issue else "unknown",
                error=f"终端未成功退出，退出码 {code}。" + reason,
            )
    with jobs._db(root) as db:
        db.execute(
            "UPDATE jobs SET result=?,phase=? WHERE id=? AND phase='pending'",
            (jobs._encode(result), "ready" if completed else "pending", key),
        )


def check_stop(root, workspace, scope, payload):
    from .research_delivery import delivery_check

    if (
        not scope.get("scope_id")
        or payload.get("stop_hook_active")
        or payload.get("agent_type")
        or scope.get("mode") not in {"execute", "followup"}
    ):
        return {}
    items = jobs.results(root, workspace, scope)
    if not items:
        # A short ad-hoc run can finish without any job or review. Only ask
        # for missing evidence when the answer actually claims a deliverable.
        message = str(payload.get("last_assistant_message", ""))
        if scope["mode"] != "execute" or not re.search(
            r"deliverables/[^\s]+\.(?:md|html|pdf|csv)", message, re.I
        ):
            return {}
        if not re.search(
            r"实验|研究|对照|实证|仿真|评估|experiment|benchmark|simulation",
            scope.get("goal", ""),
            re.I,
        ):
            return {}
        return {
            "decision": "block",
            "reason": "本轮交付尚未登记可核对的证据。若有可比的基线和候选结果，先用 jw_experiment_compare 归档，并在授权允许时提交 jw_evidence_review。材料不足时说明缺口，不补造基线。",
        }
    check = delivery_check(
        items, scope.get("goal", ""), str(payload.get("last_assistant_message", ""))
    )
    if check["status"] == "waiting":
        # An author can still add the standard comparison while static review
        # is pending. Once the turn ends, the automatic follow-up is read-only.
        if scope["mode"] != "execute" or any(
            i["kind"] != "review" and i["status"] in ("pending", "running")
            for i in items
        ):
            return {}
        complete = [i for i in items if i["status"] not in ("pending", "running")]
        check = delivery_check(complete, scope.get("goal", ""))
        check["issues"] = [v for v in check["issues"] if "标准对照" in v]
        if not check["issues"]:
            return {}
    with jobs._db(root) as db:
        unread = db.execute(
            "SELECT 1 FROM jobs WHERE scope=? AND phase IN ('ready','sent')",
            (scope["scope_id"],),
        ).fetchone()
        if unread:
            check["issues"].insert(
                0, "先用 jw_research_results 核对尚未读取的原件与意见。"
            )
        if not check["issues"]:
            return {}
        db.execute(
            "CREATE TABLE IF NOT EXISTS delivery_checks(scope TEXT,turn TEXT,audit TEXT,PRIMARY KEY(scope,turn))"
        )
        if not db.execute(
            "INSERT OR IGNORE INTO delivery_checks VALUES (?,?,?)",
            (
                scope["scope_id"],
                payload.get("turn_id") or scope["mode"],
                json.dumps(check, ensure_ascii=False),
            ),
        ).rowcount:
            return {}
    return {
        "decision": "block",
        "reason": "交付前核对。"
        + " ".join(check["issues"])
        + " 在本轮权限内补齐，后台只读跟进不得写文件或追加计算。无法补齐时逐项说明限制。负结果照常归档。",
    }
