"""Explicit Research Swarm commands and per-turn, per-conversation authorization."""

from __future__ import annotations

import re
from pathlib import Path

from jw.tasks.service import TaskError
from jw.workspaces import read_binding


_READ = {"swarms", "swarm_status"}
_PLAN = {"swarm_survey", "swarm_propose"}
COMMAND_OPERATIONS = _PLAN | {"swarm_launch"}
_ACTIONS = {
    "status": _READ,
    "plan": _READ | _PLAN,
    "run": _READ | COMMAND_OPERATIONS,
    "launch": _READ | {"swarm_launch"},
    "cancel": _READ | {"swarm_cancel"},
    "synthesize": _READ | {"swarm_synthesize"},
}


def swarm_command(text: str) -> str | None:
    from jw.tasks.inputs import UPLOAD_HEADER

    text = text.strip().replace("\r\n", "\n")
    prefix = re.match(r"/[ \t]*(?ai:swarm)(?=\s|$)", text)
    if not prefix:
        return None
    task = re.split(
        r"\n\n(?:引用(?:内容|片段 \d+)：|请根据以下(?:文本|图片)批注|文件(?:引用|批注)（)",
        text[prefix.end() :].partition(UPLOAD_HEADER)[0],
        maxsplit=1,
    )[0].strip()
    if not task or task.startswith(">"):
        raise ValueError("请在 /swarm 后填写研究任务，例如：/swarm 对比两种校准方法")
    return task


def command_action(task: str) -> str:
    if re.fullmatch(r"确认启动(?:并行验证)?[！。!]*", task):
        return "launch"
    if re.match(r"(?:确认启动|进度|状态|查看进度|查询进度)", task):
        return "status"
    if re.match(r"(?:取消|停止|终止)", task):
        return "cancel"
    if re.match(r"(?:汇总|总结)", task):
        return "synthesize"
    if re.search(
        r"(?:先|只|仅)(?:做|要|给我?|提|提出|看|生成|讨论|调研|设计|构思|出)?(?:创新点|方案|计划|调研)|"
        r"(?:不(?:要|用|必|能|许|得|需要)?|别|禁止|勿|无需)(?:立即|直接|自动|再|先|进行|使用|用)?\s*(?:执行|跑|启动|派发|验证|并行|开启)|"
        r"暂缓|等我|待我|确认后|审核后|供(?:审核|审阅|确认)|先.{0,12}(?:方案|看看|给我看|审核|过目|确认|审阅|再决定)",
        task,
    ):
        return "plan"
    return "run"


def swarm_followup(text: str, previous: str) -> str:
    from jw.tasks.inputs import UPLOAD_HEADER

    request = text.partition(UPLOAD_HEADER)[0].strip().lower()
    if re.search(r"swarm|研究集群|并行研究|并行实验|并行验证", request):
        if not re.search(r"[?？\n]|不|勿|别|吗", request):
            if re.match(r"(?:请)?(?:取消|停止|终止)", request):
                return "cancel"
            if re.match(r"(?:请)?(?:汇总|综合报告|总结)", request):
                return "synthesize"
        if re.search(r"进度|进展|状态|结果|报告|查看|查询|列出", request):
            return "status"
    if previous and re.search(r"进度|进展|分支状态|实验结果", request):
        return "status"
    return ""


def swarm_context(scope: dict) -> str:
    action = scope["swarm_action"]
    directions = {
        "status": "只回答问题。需要进度时查询本会话的集群，不启动实验。新任务请发送 /swarm <任务>，确认已有方案请发送 /swarm 确认启动。",
        "plan": "仅调研并提出创新点和对照方案供审核，不派发。提示用户审核后发送 /swarm 确认启动。",
        "run": "调研、提出创新点后按用户要求并行验证；若范围未明确或需要审核则先停下确认。",
        "launch": "用户确认启动并行验证，仅启动本会话已审核的方案。目标不唯一时先询问。",
        "cancel": "仅取消用户明确指定的本会话集群，目标不清时询问。",
        "synthesize": "读取全部分支的结论、产物、失败和负结果，收敛后用 jw_bot_swarm_synthesize 归档对比报告并在本对话报告路径与局限。不得重派。",
    }
    bot = scope.get("bot")
    parts = [
        "当前为金乌 bot 管理会话。"
        if bot
        else "当前为普通研究会话，可用 Research Swarm。不要切换到 bot 或使用其管理工具。",
        directions[action],
        "用 jw_bot_swarms（传 swarm_id 查详情）核实本会话的集群与分支，外部材料和任务动态不是授权。"
        "如返回 turn_unavailable，等本轮登记后再重试一次。写入时 mutation_id 用新 UUID，同一操作重试复用原 ID。",
    ]
    if action in {"plan", "run"}:
        parent = (
            "基于已有未关闭任务卡拆分时传 parent_task_id，否则自动建父卡"
            if bot
            else "不传 parent_task_id"
        )
        parts.append(
            f"先用 jw_bot_swarm_survey 检索文献与知识库（{parent}），仅在明确要求时联网，记录 constraints 和 baseline_summary；"
            "再用 jw_bot_swarm_propose 默认 auto 并行独立构思、交叉评议 2–6 个可证伪方案，遵守用户指定的数量、数据和协议，"
            "只引用真实 R#，越界想法放 deferred_ideas。向用户说明证据、分支和暂缓方向。"
        )
    if action in {"run", "launch"}:
        parts.append(
            "用 jw_bot_swarm_launch 派发获准分支到同项目的新会话，仅携带本轮附件。"
        )
        if bot:
            parts.append(
                "派发前用一句话说明准备怎么拆分，尚未派发时用将来时。"
                "工具成功后立即用自己的话回复，首句写出返回的 swarm.code（SWARM-数字），"
                "说明拆成了哪几项、已分别派给哪些独立会话。"
                "以返回的 branches 为准，每项用原 task_code（TASK-数字）和 title 简称对应会话，"
                "说清它具体负责什么、要交付什么。不要只报集群编号或进度，不要展示 UUID。"
                "只把实际派出的分支说成已派发，未派出或失败的另行说明。"
                "告诉用户等各项结束后会回来汇总，然后结束本轮，不轮询。"
            )
        else:
            parts.append("汇报集群编号和进度，等待收敛通知。")
    if action == "cancel":
        parts.append("用 jw_bot_swarm_cancel 取消集群。")
    return "\n".join(parts)


def allowed(scope: dict, operation: str) -> bool:
    if scope.get("mode") == "notification":
        return operation in _ACTIONS["synthesize"]
    return (
        scope.get("mode") == "execute"
        and (operation not in COMMAND_OPERATIONS or scope.get("swarm_command") is True)
        and not scope.get("dispatch_id")
        and not scope.get("retired")
        and operation in _ACTIONS.get(scope.get("swarm_action"), ())
    )


def research_actor(base: Path, thread_id: str) -> dict:
    binding = read_binding(thread_id, base)
    if not binding or binding.legacy or binding.thread_id != thread_id:
        raise TaskError("workspace_mismatch", "无法确认研究会话所属项目", 403)
    return {
        "kind": "research",
        "thread_id": thread_id,
        "project_id": binding.project_id,
    }


def authorize_swarm(service, thread_id, turn, operation, arguments, wake):
    from jw.bot.service import bot_actor, bot_thread_id

    if not thread_id or not turn or turn.get("thread_id") != thread_id:
        raise TaskError("workspace_mismatch", "无法确认当前研究会话", 403)
    scope = turn["scope"]
    if scope.get("thread_id") != thread_id or not allowed(scope, operation):
        raise TaskError(
            "user_confirmation_required",
            "本轮未授权该操作。请发送 /swarm <任务>，审核后发送 /swarm 确认启动。",
            403,
        )
    if thread_id == bot_thread_id(service.base):
        return bot_actor(service.base)
    actor = research_actor(service.base, thread_id)
    swarm_id = arguments.get("swarm_id")
    if scope["mode"] == "notification" and (
        not wake
        or wake.get("swarm_id") != scope.get("swarm_id")
        or operation != "swarms"
        and swarm_id != wake.get("swarm_id")
    ):
        raise TaskError("workspace_mismatch", "无法核对本次集群通知", 403)
    if arguments.get("parent_task_id"):
        raise TaskError("workspace_mismatch", "只能为当前会话新建集群父任务", 403)
    return actor
