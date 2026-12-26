"""Local bilingual retrieval vocabulary. Concepts select checks, never adjudicate claims."""

from __future__ import annotations

import re
import unicodedata
from decimal import Decimal
from functools import lru_cache


_OBJECTS = """
chromosphere chromospheric 色球 色球层
corona coronal 日冕
photosphere photospheric 光球
loop loops 日冕环 冕环
jet jets 喷流 喷射
flare flares 耀斑
sunspot sunspots 黑子
filament filaments prominence prominences 暗条 日珥
magnetogram magnetograms 磁图
magnetograph magnetographs 磁像仪
flux 磁通量 磁通
dipole dipolar 偶极
dynamo dynamos 发电机
cycle cycles 活动周 周期
precursor precursors 前兆
transport 输运
wind 太阳风 快风 慢风
alfven alfvenic 阿尔芬 阿尔文 阿尔弗文
turbulence turbulent 湍流
shock shocks 激波
ejection ejections cme cmes 抛射
particle particles 粒子
radio 射电
burst bursts 暴发 爆发
oscillation oscillations 振荡 振动
"""
_OBJECTIVES = """
heat heating heated heats thermal 供热 加热 热损失 热平衡 热量
accelerate acceleration accelerated accelerating accelerates 加速
damping damped decay 衰减 阻尼
dissipation dissipate 耗散
temperature temperatures 温度
density densities 密度
velocity velocities 速度 流速
polarization polarisation 偏振
calibration calibrate calibrating 标定 校准
inversion 反演
saturation saturated 饱和
bias biases 偏差 偏倚
uncertainty uncertainties 不确定性
prediction predictions predict forecast forecasting forecasts 预报 预测
validation validate verification verify 验证 检验
occurrence frequency incidence 发生率 频次
completeness 完备性 完整性
noise denoise 噪声 降噪 去噪
slope slopes 斜率
"""
_QUALIFIERS = """
quiet quiescent 宁静 静宁
active 活动区
polar 极区 极冠
fast highspeed 快风 快速 快太阳风
slow lowspeed 慢风 低速 慢太阳风
longitudinal 纵向
vector 矢量 向量
"""
_EXCLUDED = re.compile(
    r"(?:\b(?:rather than|except for|excluding|not (?:a|an|the|estimating|assessing|testing)|"
    r"without (?:estimating|assessing|testing)|(?:do not|don't) (?:estimate|assess|test|discuss|consider|include|need|want))\b"
    r"|[,;]\s*not\s+(?!only\b|whether\b|enough\b|sufficient\b)"
    r"|(?:而非|不涉及|不讨论|不考虑|不研究|不关心|不关注|不要|无需|不必|不做|不估算|不评估|不分析|别用|不用|排除))"
    r"[^,;.!?，；。！？\n]*",
    re.IGNORECASE,
)
_RESTRICTED = re.compile(r"\b(?:only|solely|just)\b|只|仅", re.IGNORECASE)
_PROPOSITION = re.compile(
    r"(?:^|,\s*)(?:(?:can|could|do|does|did|is|are|would|will|has|have)\s+"
    r"(?!i\b|we\b|you\b)|how\s+(?:much|many|\w+\s+(?:is|are))\b)"
    r"|\bwhether\b|能否|是否|可否|吗|多少",
    re.IGNORECASE,
)
_REVISIT = re.compile(r"^(?:revisit\b|复核|重新检验)", re.IGNORECASE)


def _vocabulary(text):
    return [line.split() for line in text.splitlines() if line]


_FACETS = tuple(map(_vocabulary, (_OBJECTS, _OBJECTIVES, _QUALIFIERS)))


def _concepts(text):
    folded = unicodedata.normalize("NFKD", text.casefold())
    folded = "".join(c for c in folded if not unicodedata.combining(c))
    words = set(re.findall(r"[a-z]+", folded))
    return tuple(
        {
            group[0]
            for group in facet
            if any(term in (words if term.isascii() else folded) for term in group)
        }
        for facet in _FACETS
    )


@lru_cache(maxsize=512)
def _stored(terms: tuple[str, ...]):
    return _concepts(" ".join(terms))


class InquiryIntent:
    def __init__(self, request: str):
        self.included = _EXCLUDED.sub(" ", request)
        self.facets = _concepts(self.included)

    @classmethod
    def research_goal(cls, request: str) -> InquiryIntent | None:
        """A topic mention is not evidence that the user is asking about its claim."""
        if _EXCLUDED.search(request) or _RESTRICTED.search(request):
            return None
        first, *rest = re.split(r"[?？]", request.strip())
        if not rest and not _REVISIT.match(first):
            return None
        if rest and (rest[-1].strip() or not _PROPOSITION.search(first)):
            return None
        if re.search(r"[。！!;\n；]|[.]\s", first):
            return None
        return cls(first)

    def shared_concepts(self, derived: str) -> list[str]:
        """Retain common concepts even when the two texts use different languages."""
        objects, goals, scope = (a & b for a, b in zip(self.facets, _concepts(derived)))
        if len(objects) < 2 or not goals:
            return []
        return sorted(objects | goals | scope)

    def conflicts_with(self, derived: str) -> bool:
        """Shared words must not override incompatible known subjects or goals."""
        return any(
            a and b and a.isdisjoint(b) for a, b in zip(self.facets, _concepts(derived))
        )

    def names_subject(self, derived: str) -> bool:
        objects, goals, _ = self.facets
        subjects, quantities, _ = _concepts(derived)
        return bool(subjects and subjects <= objects and goals <= quantities)

    def match(self, terms: list[str]) -> bool:
        objects, goals, qualifiers = _stored(tuple(terms))
        subjects, wanted, scope = self.facets
        if len(objects) < 2 or not goals:
            return False
        return objects <= subjects and qualifiers <= scope and goals <= wanted


_OTHER_SAMPLE = re.compile(
    r"(?:另(?:外|一|外一)?|不同|新[的一]?)(?:批|组|样本|数据)|全新|"
    r"(?:没有|无)(?:交集|重叠)|(?:不|勿|别)(?:再)?(?:参考|回看|沿用|复用|引用|使用|提及|采用)|"
    r"剔除|弃用|丢弃|忽略|撇开|不谈|不再用|换[了成用]?新|(?:只|仅)(?:看|用|分析)新|"
    r"\b(?:different|another|new|independent)\s+(?:sample|cohort|batch|dataset)|"
    r"\b(?:ignore|discard|exclude|skip|discarded|excluded|do not use|don't use)\b",
    re.I,
)
_OPERATIONS = re.compile(
    r"排版|重新?命名|改名|更名|导出|图例|字体|归档|打包|压缩包|匿名(?:化|编号)|"
    r"\b(?:export|renam(?:e|ing)|layout|legend|font|archiv(?:e|ing)|zip)\b",
    re.I,
)
_SAMPLE_CODE = re.compile(
    r"(?<![a-z0-9])[a-z]+[-_]?\d+[a-z0-9]*(?:[-_][a-z0-9]+)*(?![a-z0-9])", re.I
)
_REUSE = re.compile(
    r"(?:上|前)一?(?:次|回|轮|批|组)|先前|之前|那批|这批|同一批|同批|沿用|复用|接着|继续|"
    r"\b(?:same|previous|earlier|last time|reuse|continue)\b"
)
_DURATION = re.compile(
    r"(?<![\d.一二两三四五六七八九十])(\d{1,8}(?:\.\d{1,6})?|[一二两三四五六七八九十])"
    r"\s*(分钟|秒|minutes?\b|min\b|seconds?\b|s\b)"
)
_CLOCK = re.compile(
    r"时钟|时间戳|钟差|对时|授时|\b(?:clock|timestamp|timing offset|time stamp)\b"
)
_TIME_MEASURE = re.compile(
    r"互相关|交叉相关|峰时|达峰|峰值时间|多久|耗时|\bcross[ -]correlat|\b(?:peak times?|how long)\b"
)
_PHOTOMETRY = re.compile(
    r"光变|亮度|光强|波段|通道|\b(?:light[ -]?curves?|bands?|channels?)\b"
)
_LOOP = re.compile(r"(?<![循境])环(?!境)|\bloops?\b", re.I)
_EVENT = re.compile(r"峰|变亮|光变|\b(?:peaks?|brighten\w*|light[ -]?curves?)\b", re.I)
_ORDER = re.compile(
    r"比.{1,20}[早晚]|(?:还|仍|更|最)[早晚]|[早晚](?:还是|或)[早晚]|(?:落后|提前|晚|早).{0,8}(?:秒|分钟)|"
    r"\b(?:earlier|later|ahead of|behind|peaks? (?:before|after|first|last))\b",
    re.I,
)
_PAIRED = re.compile(
    r"(?:双|两(?:个)?|2\s*)(?:通道|路|波段)|\b(?:two|dual)[ -](?:channels?|bands?)\b"
)


def _corrected_timing(text: str) -> bool:
    return bool(
        re.search(r"校时|对时", text)
        or (
            re.search(r"时间|时钟|\b(?:clock|timing|time|timestamps?)\b", text)
            and re.search(
                r"校正|修正|对齐|同步|核对|校准|\b(?:align|correct|sync)\w*", text
            )
        )
    )


def _timing_anchors(text: str):
    offsets = set()
    for value, unit in _DURATION.findall(text):
        number = "〇一二三四五六七八九十".find(value.replace("两", "二"))
        offsets.add(
            (Decimal(value) if number < 0 else number)
            * (60 if unit.startswith(("分", "m")) else 1)
        )
    channels = set(
        re.findall(r"(?<![a-z0-9.])\d{3,4}(?![a-z0-9.年])", _DURATION.sub(" ", text))
    )
    return channels, offsets


def _run_facets(text: str):
    objects, goals, scope = _concepts(text)
    if re.search(
        r"冷却|降温|冷下来|变冷|温度(?:降低|下降)|\bcool(?:ing|s|ed)?\b", text, re.I
    ):
        goals.add("cooling")
    if re.search(
        r"时延|延迟|滞后|时滞|时差|时间差|\b(?:lag|delay|offset)s?\b|"
        r"(?:峰|亮|通道|波段).{0,18}(?:先后|一前一后|顺序|间隔|错开|早于|晚于)|"
        r"(?:先后|先|依次|轮流|早|晚).{0,12}(?:峰|亮)",
        text,
        re.I,
    ):
        goals.add("lag")
    if re.search(r"拱|弧形|弧状|\barch(?:es|ed)?\b", text, re.I) and re.search(
        r"等离子体|日冕|极紫外|\b(?:plasma|coronal|euv)\b", text, re.I
    ):
        objects.update(("corona", "loop"))
    if _LOOP.search(text) and re.search(
        r"(?<![a-z])(?:aia|euv)(?![a-z])|极紫外|波段", text, re.I
    ):
        objects.update(("corona", "loop"))
    return objects, goals, scope


class RunRecall:
    """Local relevance only. Never use inferred facets to bind or authorize a lookup."""

    def __init__(self, request: str):
        self.text = " ".join(request[:4200].casefold().split())
        self.excluded = bool(
            _EXCLUDED.search(re.sub(r"不要联网|无需联网", "", self.text))
            or _OTHER_SAMPLE.search(self.text)
            or _OPERATIONS.search(self.text)
        )
        self.facets = _run_facets(self.text)
        self.codes = set(_SAMPLE_CODE.findall(self.text))
        self.event_order = any(
            _EVENT.search(clause) and _ORDER.search(clause)
            for clause in re.split(r"[,，。.；;?!？！]", self.text)
        )

    def matches(
        self, question: str, observation: str, *, estimand: str, run_ref: str
    ) -> bool:
        if self.excluded:
            return False
        if not re.search(
            r"[?？]|核查|复查|复核|检查|判断|能否|能不能|是否|怎么|如何|吗|\brevisit\b",
            self.text,
        ):
            return False
        subjects, wanted, scope = self.facets
        objects, goals, qualifiers = _run_facets(question)
        if estimand and "lag" in _run_facets(estimand)[1]:
            goals.add("lag")
        if (
            not goals
            or not qualifiers <= scope
            or (subjects and subjects.isdisjoint(objects))
        ):
            return False
        source = (question + " " + observation).casefold()
        if self.codes and not self.codes <= set(
            _SAMPLE_CODE.findall(source + " " + run_ref.casefold())
        ):
            return False
        reuse = bool(self.codes or _REUSE.search(self.text))
        same_subject = len(objects) >= 2 and objects <= subjects
        if (
            reuse
            and objects == {"corona", "loop"}
            and _LOOP.search(self.text)
            and _PHOTOMETRY.search(self.text)
            and "cooling" in goals & wanted
        ):
            same_subject = True
        identified = bool(self.codes or same_subject)
        if identified and goals <= wanted:
            return True
        if "lag" not in goals:
            return False
        corrected = _corrected_timing(observation.casefold()) and _corrected_timing(
            self.text
        )
        if reuse and corrected:
            if (
                identified
                and _EVENT.search(estimand)
                and _EVENT.search(self.text)
                and (self.event_order or _TIME_MEASURE.search(self.text))
            ):
                return True
            if (
                "cooling" in goals
                and goals <= wanted
                and _PAIRED.search(self.text)
                and _PAIRED.search(source)
            ):
                return True
        if reuse and identified:
            if goals & wanted and (self.codes or goals - wanted == {"lag"}):
                return True
            if _PHOTOMETRY.search(self.text) and _TIME_MEASURE.search(self.text):
                return True
        clock_check = bool(_CLOCK.search(self.text) and _CLOCK.search(source))
        channels, offsets = _timing_anchors(self.text)
        known_channels, known_offsets = _timing_anchors(source)
        if not channels & known_channels:
            return False
        if identified and (reuse or corrected) and self.event_order:
            return True
        if "lag" in wanted and (
            (same_subject and (reuse or clock_check))
            or (reuse and "cooling" in goals & wanted)
        ):
            return True
        return bool(
            reuse
            and offsets & known_offsets
            and (clock_check or "cooling" in goals & wanted)
        )
