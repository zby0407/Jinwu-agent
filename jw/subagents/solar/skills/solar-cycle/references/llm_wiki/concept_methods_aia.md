---
id: kb_concept_methods_aia_001
type: concept
title: "从模拟柱到 AIA 计数：先谱合成还是先积分响应"
source_type: literature
source_ref: "methods122 arXiv:1109.0704v2 摘要、§II Numerical model; methods125 arXiv:1307.8045v1 摘要; methods124 arXiv:2011.05211v2 摘要; methods307 https://aiapy.readthedocs.io/en/stable/preparing_data.html stable, promotion / processing steps 1–6"
confidence: medium
status: canonical
valid_range: "日冕光薄近似、给定丰度与离子模型；不套用于任意 304 Å 光厚结构"
related_ids: ["kb_data_source_methods_atomic_001", "kb_mechanism_methods_transition_001", "kb_concept_methods_dem_001", "kb_concept_solar_atmosphere_sdo_channels_001"]
---

在光薄、局地电离平衡等假设成立时，可把每层发射量乘相应温度响应后沿视线求和。要查污染，先按离子求谱并沿视线积分，再乘有效面积和探测器转换，按波长积到同一像元的 DN/s。两条路径须统一发射量是按电子密度平方还是电子与氢密度乘积定义，且不重复乘丰度。

动态三维合成显示非主导离子能显著贡献，排序依赖其冕洞和宁静区温度范围，不能推至耀斑。另一项用 EVE 和 EIS 谱作交叉校准的研究发现当时 94 Å 谱模型受缺线影响；不是所有版本的固定校正系数。

保留各离子的计数分解及背景，轮换热尾、冷成分与原子表。若仅加冷线即可解释增亮，单通道无法确证高温；要检验热尾，须盲留对热等离子体有独立敏感性的谱线。
