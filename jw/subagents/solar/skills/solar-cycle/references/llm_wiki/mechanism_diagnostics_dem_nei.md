---
id: kb_mechanism_diagnostics_dem_nei_001
type: mechanism
title: 电离年龄和电子温度：快速变化时哪种平衡失效
source_type: literature
source_ref: "diagnostics234 doi:10.3847/1538-4357/ab24bb Lee 等 摘要与 Fig.2 对应文字; diagnostics222 doi:10.3847/1538-4357/ad6765 Dufresne 等 摘要，HRTS 算例; diagnostics211 doi:10.1088/0004-637X/807/2/143 Cheung 等 §II.1–2 式(1)–(2)、摘要"
confidence: medium
status: canonical
valid_range: 光薄瞬变日冕；Lee 等初始低温平衡后快速加热模型，非普适时钟
related_ids: ["kb_data_source_diagnostics_dem_atom_001", "kb_mechanism_diagnostics_dem_kappa_001", "kb_concept_diagnostics_dem_resolve_001", "kb_mechanism_diagnostics_lines_ion_memory_001"]
---

热运动改变激发率与离子电荷态重新分布并不必同时完成。温度变化快于电离或复合时，谱线可以保留此前的离子分数。升温后低电荷态未消失，不足以证明同一像元还含独立冷团；降温后高电荷态持续也未必需要持续高电子温度。

Lee 等为快速升温情形把 AIA、XRT 响应写成温度与电离年龄 n_e t 的函数，在 Fig.2 对照 Fe XII 和 Fe XXIV。密度变化时应追踪沿物质路径的密度和温度历史；仅积累 ∫n_e dt 也不能取代随温度变化的速率。CHIANTI 11 的密度依赖平衡修正与求解时变电荷态是不同问题。

同步观测连续谱和相邻电离级，比较平衡多温模型与给定热史的时变模型对后续谱线亮起顺序的预测。若通道时差、视线叠加或温度不确定度已覆盖滞后，不能仅据延迟测电离时间。
