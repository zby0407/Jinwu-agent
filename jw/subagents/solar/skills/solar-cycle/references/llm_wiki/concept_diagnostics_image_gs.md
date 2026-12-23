---
id: kb_concept_diagnostics_image_gs_001
type: concept
title: 回旋同步谱能约束哪些电子参数
source_type: literature
source_ref: "diagnostics008 doi:10.1086/160171 Dulk & Marsh p.350 摘要及 §§I–II; diagnostics016 doi:10.1088/0004-637X/742/2/87 Kuznetsov 等 摘要; diagnostics017 doi:10.3847/1538-4357/ac29c0 摘要，numerically-defined array"
confidence: medium
status: canonical
valid_range: 轻度相对论电子、已分离的耀斑微波源；经验式不能延拓到低次共振
related_ids: ["kb_concept_diagnostics_image_turnover_001", "kb_mechanism_diagnostics_image_electrons_001", "kb_experiment_paradigm_diagnostics_image_fold_001", "kb_mechanism_diagnostics_dem_kappa_001"]
---

观测的微波谱指数与粒子能谱指数不是同一个量。先写明以通量密度 Sν∝ν^α 还是以亮温拟合，并明确电子模型是单位能量的数密度 N(E)∝E^(−δ) 还是穿过截面的通量。在固定立体角的 Rayleigh–Jeans 表示下，两种辐射斜率已相差 2；源面积随频率变还会再引入一项。

Dulk 与 Marsh 在 p.350 摘要把简式限定于约 10–100 次谐波、视角 20°–80°、非热能谱指数 3–7 等条件。先在候选场强下逐窗检查谐次和光薄性，再用简式作量级初值；不把初值误差当统计置信区间。

Kuznetsov 等模拟显示中间频段的形状受俯仰角分布、磁场和电子空间分布共同影响。改用可输入数值分布的前向程序，固定能量上下界与归一化，分别放开各向异性和非均匀性。若同样拟合良好而 δ 不稳，只报观测谱与条件区间。
