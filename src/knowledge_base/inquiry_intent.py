"""Local bilingual retrieval vocabulary. Concepts select checks, never adjudicate claims."""

from __future__ import annotations

import re
import unicodedata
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
