"""Network consent is a property of the current request, never of a tool argument."""

from __future__ import annotations

import json
import re


_LOCAL = re.compile(
    r"离线|(?:只|仅|限于)[^，。；！？\n]{0,12}(?:本地|附件|本机|已有文件|上传的|已上传)"
    r"|(?:不|勿|别|禁止|无需|严禁|避免|拒绝|关闭|禁用|切勿|不得)[^，。；！？\n]{0,12}"
    r"(?:联网|网络|上网|外网|在线|外查|外传|下载|公开来源|公开数据|互联网)"
    r"|\b(?:offline|(?:local|attachments?|local files?)[- ]only|(?:only|solely|just) (?:use |analy[sz]e |read )?(?:the )?(?:local|attached|attachments?)|"
    r"(?:no|not|never|without|avoid|disable|don['’]t|mustn['’]t|can['’]t|cannot)"
    r"(?: [\w'-]+){0,6} (?:network|online|internet|web|external|remote|downloads?|fetch|search|browse|upload)\b)",
    re.I,
)
_REQUEST = re.compile(
    r"(?:^|[，。；！、,;!\n]|[并再也后])\s*(?:"
    r"(?:请你?|麻烦|帮我|允许|可以|同意|授权|需要|先|直接|使用|用){0,4}"
    r"(?:联网(?=$|[\s，。；！,;!]|检索|查询|查|搜|寻找|获取|访问|下载|补|核|找|验证|研究|调研|分析)"
    r"|上网(?:查|搜|找|检索)|在线(?:检索|搜索)|下载(?=\s|https?://|数据|论文|公开|文献|原件)"
    r"|(?:查找|检索|搜索|查询|获取|使用|用|访问)(?:相关|最新的?)?公开(?:数据|来源)"
    r"|(?:只|仅)?(?:使用|用|结合)(?:当前|本)?工作区[^，。；！？\n]{0,16}(?:和|及|与)公开(?:来源|数据))"
    r"|(?:please |you may |you can |can you |could you |and ){0,3}(?:"
    r"(?:search (?:the )?(?:web|internet)|(?:search|look up|check|research|browse|go) online"
    r"|(?:use|enable|allow|access) (?:the )?(?:internet|network access|web search|online search)"
    r"|(?:perform |run |do )(?:a )?web search)\b|(?:download|fetch) (?=https?://|the |public |data\b|papers?\b)))",
    re.I,
)


def request_text(text: str) -> str:
    return re.split(
        r"\n\n(?:Workspace files uploaded for this request:|引用(?:内容|片段 \d+)：|请根据以下(?:文本|图片)批注|文件(?:引用|批注)（)",
        text.replace("\r\n", "\n"),
        maxsplit=1,
    )[0].strip()


def local_only(text: str) -> bool:
    return bool(_LOCAL.search(request_text(text)))


def requested_network(text: str) -> bool:
    text = request_text(text)
    if text.startswith("请处理以下任务，并把进度和最终结果写回任务卡片。"):
        try:
            task, _ = json.JSONDecoder().raw_decode(
                text.split("任务上下文 JSON\n", 1)[1]
            )
            text = "\n".join(
                str(task.get(k) or "") for k in ("title", "description", "instructions")
            )
            return task.get("network") is True and not local_only(text)
        except (IndexError, ValueError, AttributeError):
            return False
    if local_only(text):
        return False
    text = re.sub(
        r'```.*?```|`[^`]*`|“[^”]*”|"[^"]*"|「[^」]*」|^>.*?$',
        " ",
        text,
        flags=re.S | re.M,
    )
    return bool(_REQUEST.search(text))


def public_searches(state: dict, queries: object) -> bool:
    if state.get("network") is not True or not state.get("request"):
        return False
    from knowledge_base.inquiries import public_query

    return (
        isinstance(queries, list)
        and bool(queries)
        and all(
            isinstance(query, str)
            and re.fullmatch("[A-Za-z]+(?: [A-Za-z]+){1,5}", query)
            and public_query(query.split(), state["request"])
            for query in queries
        )
    )


def literature_network_tool(tool: str, arguments: dict) -> bool:
    if tool.startswith("infl_") or tool == "sci_data_discover":
        return bool(arguments.get("allow_network"))
    if tool == "research_planner_resolve_reference":
        return bool(re.search(r"10\.\d{4,9}/", str(arguments.get("reference"))))
    return tool in {
        "lit_search",
        "lit_fetch_full_text",
        "research_planner_search_literature",
        "scientific_hypothesis_build_novelty_bundle",
        "solar_research_evidence",
    }


def literature_denial(state: dict, tool: str, arguments: dict) -> str:
    if state.get("network") is not True:
        return "本轮未获联网许可，请使用本地文献。"
    if tool == "lit_fetch_full_text":
        if arguments.get("article_url"):
            return "请使用本轮检索命中的缓存来源，不传自定义网址。"
        return ""
    if tool == "research_planner_resolve_reference":
        reference = arguments.get("reference")
        if isinstance(reference, str) and reference and reference in state["request"]:
            return ""
        return "只能联网核对用户本轮提供的 DOI。"
    if tool == "infl_snapshot_search":
        if arguments.get("filter_expression"):
            return "本轮检索禁止透传自定义外部筛选表达式。"
    elif tool.startswith("infl_"):
        return ""
    if tool in {"solar_research_evidence", "sci_data_discover"}:
        queries = arguments.get("queries")
    elif tool == "scientific_hypothesis_build_novelty_bundle":
        queries = arguments.get("query_axes")
    else:
        queries = [arguments.get("query")]
    if not public_searches(state, queries):
        return (
            "仅允许与本轮问题相关的 2–6 个公共英文学术词，不得含附件、路径或私人内容。"
        )
    return ""
