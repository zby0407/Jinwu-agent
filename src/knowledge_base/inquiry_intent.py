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
    r"|(?:而非|不涉及|不讨论|不考虑|不研究|不关心|不关注|不要|无需|不必|不做|不估算|不评估|不分析))"
    r"[^,;.!?，；。！？\n]*",
    re.IGNORECASE,
)
_ONLY = re.compile(
    r"(?:\b(?:i (?:only|just) (?:want|need)|focus (?:only|solely) on|"
    r"only (?:assess|estimate|measure|calculate|discuss))\b|只(?:需|求|看|查|讨论|研究|关注|估计|估算|计算|测量))"
    r"([^.;!?。；！？\n]+)",
    re.IGNORECASE,
)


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
        self.positive = _EXCLUDED.sub(" ", request)
        self.facets = _concepts(self.positive)
        self.excluded = _concepts(
            " ".join(m.group() for m in _EXCLUDED.finditer(request))
        )
        self.only = _concepts(" ".join(m[1] for m in _ONLY.finditer(self.positive)))[1]

    def shared_concepts(self, derived: str) -> list[str]:
        """Retain common concepts even when the two texts use different languages."""
        objects, goals, scope = (a & b for a, b in zip(self.facets, _concepts(derived)))
        if len(objects) < 2 or not goals:
            return []
        return sorted(objects | goals | scope)

    def match(self, terms: list[str]) -> bool | None:
        """Return None for unclassified questions, retaining their lexical fallback."""
        objects, goals, qualifiers = _stored(tuple(terms))
        subjects, wanted, scope = self.facets
        if any(
            original & (ignored - active)
            for original, ignored, active in zip(
                (objects, goals, qualifiers), self.excluded, self.facets
            )
        ):
            return False
        if self.only and goals and not goals & self.only:
            return False
        if len(objects) < 2 or not goals:
            return None
        return objects <= subjects and qualifiers <= scope and goals <= wanted
