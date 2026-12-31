"""Cited method/result passages, separate from abstract-only discovery."""

import hashlib
import json
import re
import unicodedata
from pathlib import Path

from jw.literature_full_text import (
    MAX_BYTES,
    TOTAL_SECONDS,
    _extract_article_bounded,
    fetch_article_full_text,
)
from jw.workspaces import _atomic_write_json


PASSAGES = {
    "astro-ph/0410723v2": (
        "§2 The Test, Eq. 5",
        "a window of time spanning one year prior to each day",
        "用前一年的 GOES 事件预测次日全日面 M+、X+。Bayesian blocks 找到爆发率发生变化的时刻，最后一段估计当前速率，更早的段估计先验。这样既允许近期速率变化，又避免少量事件主导估计。",
        "§3 Results, Figs. 2–3",
        "the observed value",
        "逐年比较每日概率之和与实际有事件的天数，并画可靠性图。1976–2003 年 M+ 平均预测概率 0.320，实际日比例 0.264。",
        "日概率偏高和排序差是不同问题；不能把次日预测结果移植到每六小时签发的重叠窗。",
    ),
    "astro-ph/0005121v1": (
        "§2 Data analysis, Fig. 1",
        "differences between start times of flares",
        "1975–1999 年取约 C1.0 以上的 32,563 次事件，降低随太阳周期变化的背景对小事件检出的影响。按起始时刻之差统计等待时间，再按分段泊松过程模拟。",
        "§2 Data analysis, Figs. 1–2",
        "390 Bayesian blocks",
        "25 年序列分成 390 段。模型与等待时间分布在长间隔上大体相符，短间隔可能受事件重叠和漏检影响。",
        "等待时间分布不是转移概率；不能由静默时间直接推断下一次爆发。实时输入不能使用尚未获知的峰值。",
    ),
    "1504.00294v1": (
        "§2 X-ray Flare Data, Eq. 1",
        "the ratio of the short to long bands",
        "作者用 1986–2014 年 GOES 两通道分钟数据，结合 1–8 Å 背景和 0.5–4 Å / 1–8 Å 比值。事件内的最大比值反映温度差异，用于已经发生的耀斑的等级分类。",
        "§2, Table 1, Fig. 3 and Eq. 3",
        "the trend does not exist",
        "全样本中对数背景与峰值的相关拟合 R² 为 0.45；作者指出这种趋势在只看 M、X 级事件时并不存在。",
        "提前预警只能重新检验签发前的双通道量，不能用目标事件最大比值。强弱事件混合时的关联不保证能分辨强事件。",
    ),
    "1907.02905v1": (
        "§2.1 Event Definitions and Testing Interval",
        "Evaluation was performed on full-disk forecasts only",
        "为避免活动区识别规则不一致，统一比较全日面 C1.0+、M1.0+，即达到或超过阈值。近实时 HMI 可用年限限制了训练和检验时段。",
        "§2.1, Table 2",
        "24 hr Event Rates",
        "2016–2017 年共 731 天，C+ 有 188 天，M+ 仅 26 天。事件稀少时高准确率未必代表有效预警。",
        "统一输入可用时刻、预测时长和样本后再比较。日数不是六小时滚动窗数。",
    ),
    "2508.01114v1": (
        "§4.5 Storm After the Calm",
        "the number of prior flare-free days is larger than 30",
        "单独检查超过 30 个静默日后的首个 X 级事件，使用 24 小时预报和 5% 报警阈值，而不是以所有活跃时段平均成绩代替。",
        "§4.5, Fig. 5",
        "Ten of the X-class flares were missed",
        "该条件下有 66 个正例和 6992 个负例；命中 56、漏报 10、误报 1257。检出较多正例并不意味着报警可靠。",
        "与本地同级静默 72 小时后的 C+/M+ 首发定义不同，不沿用阈值或命中比例。",
    ),
    "2608.19195v3": (
        "§2 Methods & §3.2 Magnetic Saturation Threshold Ablation",
        "3,083 independent active regions",
        "JW-FD_V2 覆盖 2011–2025 年 3,083 个独立 NOAA 活动区与 2,003,969 帧 600×600 SDO/HMI LoS 磁图，提供 FITS/PNG（10 档 B_th=200–2000 G，折中点 800 G）、29 维磁特征与 MP4，并采用 seed 3970 AR 隔离 8:1:1 切分。",
        "§3.3 Baseline Forecasting Experiments, Table 9",
        "Baseline 24 h forecast skill",
        "在 seed 3970 AR 隔离 24 h 基准（B_th=800 G）上，>=M1.0 四模型基线为 SVM (TSS 0.6125/ROC 0.8757)、ResNet-152 (0.6611/0.9127)、ViT-B/16 (0.6801/0.9159)、Swin-B (0.6960/0.9178)；>=M5.0 Swin-B TSS 0.7690；>=X1.0 Swin-B TSS 0.8426。",
        "AR 隔离切分不等同于时间向前跨周期外推；仅含 LoS 磁图且 |lon|<=60°；与本地全日面 GOES 协议不可直接横向攀比分数。",
    ),
    "2508.14112v2": (
        "§2 Architecture & Pretraining",
        "366M parameter foundation model",
        "Surya 1.0 为 366M 参数原生 4096×4096 太阳物理基础模型，采用频谱门控与长短程注意力时空 Transformer，在 9 年 13 通道 SDO（8 AIA + 5 HMI）数据上以时间推进自回归预训练，并通过 LoRA 微调适配下游。",
        "§3 Downstream Evaluations",
        "solar flare forecasting",
        "在 SuryaBench 全日面 M/X 耀斑预测下游任务中，LoRA 微调的 Surya 达到 TSS ~0.436，显著超过 AlexNet (~0.358)，并具备零样本爆发动态外推能力。",
        "全日面 13 通道原生图像预训练范式与本地仅用 GOES 序列的轻模型输入域不同，不直接复用成绩或迁移权重。",
    ),
}


_VERSION = re.compile(r"(?:astro-ph/\d{7}|\d{4}\.\d{4,5})v[1-9]\d*")
_PINNED = {re.sub(r"v\d+$", "", key): key for key in PASSAGES}


def _context(text, anchor):
    # PDF text layers sometimes split a word across two glyph runs.
    match = re.search(r"\s*".join(map(re.escape, anchor.replace(" ", ""))), text, re.I)
    if not match:
        return None
    return " ".join(text[max(0, match.start() - 260) : match.end() + 380].split())


def _section_pair(text):
    """Quote distinct body sections; don't infer findings from the abstract."""
    body = re.split(
        r"(?im)^\s*(?:\d+[.)]? +)?(?:references|bibliography)\s*[:.]?\s*$", text, 1
    )[0]
    # A structured abstract can have its own Methods and Results headings.
    intro = re.search(r"(?im)^\s*(?:1[.)]? +)?introduction\s*[:.]?\s*$", body)
    start = intro.end() if intro else 0
    if not intro and re.search(r"(?im)^\s*abstract\b", body):
        start = body.find("[page 2]")
        if start == -1:
            return None
    headings = list(
        re.compile(
            r"(?im)^[ \t]*(?:\d{1,2}(?:\.\d+)*[.)]? +(?!.{0,60}et al\.)[a-z][^\n]{1,85}|"
            r"(?:materials and )?methods?|methodology|experiments?|results?(?: and discussion)?|discussion|conclusions?)[.:]?[ \t]*$"
        ).finditer(body, start)
    )
    pair = {}
    for i, heading in enumerate(headings):
        title = heading.group().strip()
        if re.search(
            r"\b(results?|experiments?|performance|evaluation|validation|predictive capabilities|catalogue population)\b",
            title,
            re.I,
        ):
            kind = "experiment"
        elif re.search(
            r"\b(methods?|methodology|models?|algorithm|data (?:analysis|assimilation)|experimental setup|design of|loss function)\b",
            title,
            re.I,
        ) and not re.search(r"\bquality of\b", title, re.I):
            kind = "method"
        else:
            continue
        end = headings[i + 1].start() if i + 1 < len(headings) else len(body)
        passage = " ".join(body[heading.end() : end].split())[:1000]
        if len(re.findall(r"[a-zA-Z]{3,}", passage)) < 30:
            continue
        page = body.count("[page ", 0, heading.start())
        location = f"p.{page} · {title}" if page else title
        if kind == "method":
            pair[kind] = dict(location=location, context=passage)
        elif "method" in pair:
            return dict(
                **pair,
                experiment=dict(location=location, context=passage),
                basis="extracted_sections",
                limit="自动截取的正文片段；需核对样本、对照和结论，不能直接迁移成绩。",
            )
    return None


def _notes(version, text=""):
    text = unicodedata.normalize("NFKC", text)
    if version not in PASSAGES:
        return _section_pair(text)
    ma, mk, method, ea, ek, experiment, limit = PASSAGES[version]
    notes = dict(
        method=dict(location=ma, anchor=mk, note=method),
        experiment=dict(location=ea, anchor=ek, note=experiment),
        limit=limit,
        basis="verified_section_notes",
    )
    left, right = _context(text, mk), _context(text, ek)
    if left and right:
        notes["method"]["context"] = left
        notes["experiment"]["context"] = right
        notes["basis"] = "retrieved_matching_passages"
    return notes


def _matches_version(text, version):
    first_page = text.split("[page 2]", 1)[0]
    return re.search(r"(?i)\barxiv:\s*" + re.escape(version) + r"\b", first_page)


def _registered(directory):
    from .flare_swarm import digest

    local = {}
    for path in sorted(directory.glob("*.json")):
        record = json.loads(path.read_bytes())
        if digest(record) != path.stem:
            raise ValueError("登记论文摘录发生变化")
        version = record["version"]
        if version in local and local[version]["sections"] != record["sections"]:
            raise ValueError(f"同一版本有冲突的正文证据：{version}")
        local[version] = record
    return local


def register_article(directory, version, path, title):
    """Host-only import. The research tool cannot choose a file or grant itself access."""
    if not _VERSION.fullmatch(version) or not title.strip() or len(title) > 240:
        raise ValueError("需要含版本的 arXiv 编号及论文标题")
    with path.open("rb") as stream:
        raw = stream.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError("论文超过正文提取大小限制")
    article = _extract_article_bounded(
        raw, "application/pdf", {"title": title}, TOTAL_SECONDS
    )
    text = article["text"]
    if not _matches_version(text, version):
        raise ValueError("PDF 首页与指定的 arXiv 版本不符")
    notes = _notes(version, text)
    if not notes or notes["basis"] == "verified_section_notes":
        raise ValueError("未匹配独立方法和实验段落，不能登记为正文证据")
    notes.update(
        raw_sha256=hashlib.sha256(raw).hexdigest(),
        text_sha256=hashlib.sha256(text.encode()).hexdigest(),
        origin="project_pdf",
    )
    record = dict(version=version, title=title, sections=notes)
    from .flare_swarm import digest

    existing = _registered(directory).get(version)
    if existing:
        if existing["sections"] != notes:
            raise ValueError(f"同一版本有冲突的正文证据：{version}")
        return
    _atomic_write_json(directory / (digest(record) + ".json"), record, create_only=True)


def read_sections(review, directory: Path, library=None):
    from .flare_swarm import digest

    papers = review["papers"]
    if library:
        local = _registered(library)
        index = {re.sub(r"v\d+$", "", p["url"].split("/abs/")[-1]): p for p in papers}
        # Keep one citation per work. Use the latest registered version, never
        # the abstract from one version with the method from another.
        for version in sorted(local, key=lambda v: int(v.rsplit("v", 1)[1])):
            key = version.rsplit("v", 1)[0]
            index[key] = dict(
                id=index[key]["id"] if key in index else f"R{len(index) + 1}",
                title=local[version]["title"],
                source="project_pdf",
                url=f"https://arxiv.org/abs/{version}",
                sections=local[version]["sections"],
            )
        papers[:] = index.values()
    remaining = 2
    for paper in sorted(
        papers, key=lambda p: not re.search(r"forecast|predict", p["title"], re.I)
    ):
        key = paper["url"].split("/abs/")[-1]
        version = _PINNED.get(key, key)
        if not _VERSION.fullmatch(version):
            continue
        url = f"https://arxiv.org/pdf/{version}"
        if paper.get("source") == "project_pdf":
            notes = paper["sections"]
        else:
            if version not in PASSAGES:
                if paper.get("source") == "kb_literature_library":
                    continue
                if not remaining:
                    continue
                remaining -= 1
            receipt = fetch_article_full_text(
                {"title": paper["title"], "source_id": "arxiv:" + version},
                article_url=url,
                directory=directory,
                binding_id=paper["id"],
            )
            text = ""
            failure = receipt.get("failure_kind", "unavailable")
            if receipt.get("full_text_retrieved"):
                raw = Path(receipt["path"]).read_bytes()
                if hashlib.sha256(raw).hexdigest() != receipt["text_sha256"]:
                    raise ValueError("正文在读取期间变化")
                text = raw.decode()
                failure = "passage_not_matched"
                if not _matches_version(text, version):
                    text = ""
                    failure = "arxiv_version_mismatch"
            notes = _notes(version, text)
            if not notes:
                paper["retrieval"] = failure
                continue
            if notes["basis"] == "verified_section_notes":
                notes["retrieval"] = failure
            else:
                notes.update(text_sha256=receipt["text_sha256"], origin="online")
        notes["url"] = url
        paper["sections"] = notes
        paper["section_sha256"] = digest(notes)
    review["scope"] = (
        "sections 标注方法和实验位置。origin=online 为本次下载，project_pdf 为项目登记原文。extracted_sections 是自动截取，verified_section_notes 仅为既有笔记。没有 sections 的论文仅供摘要线索。"
    )
    return review
