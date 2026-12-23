---
id: kb_concept_diagnostics_dem_resolve_001
type: concept
title: DEM 温度分辨率与振幅误差是两个问题
source_type: literature
source_ref: "diagnostics214 doi:10.1051/0004-6361/201117576 Hannah & Kontar 摘要及引言末正则化讨论; diagnostics215 doi:10.1088/0067-0049/203/2/25 Guennou 等 I 摘要; diagnostics216 doi:10.1088/0067-0049/203/2/26 Guennou 等 II 摘要"
confidence: medium
status: canonical
valid_range: AIA/EIS 模拟和反演；不把特定输入的最佳精度移作统一分辨率
related_ids: ["kb_concept_diagnostics_dem_inverse_001", "kb_concept_diagnostics_dem_loci_001", "kb_experiment_paradigm_diagnostics_dem_benchmark_001", "kb_concept_diagnostics_lines_fip_scale_001"]
---

对一条带误差棒的 DEM，应同时问“这个温区的量有多准”和“它能来自多宽的真实温区”。前者可由计数扰动与响应不确定度传播估计，后者要看分辨核或注入窄峰的回收宽度。非负约束改变活跃温箱时，局部线性近似可能失效，宜直接重复反演。

Guennou 等 I 在等温模拟下给过约 0.03 log T 的最佳分辨尺度；II 在多温问题中发现噪声与热宽难分，解可偏向约 1 MK 的近等温分布。Hannah 与 Kontar 的正则化研究给出随信噪、响应和源模型而变的典型横向误差约 0.1–0.5 log T。这些量的定义和先验不同，不可择最小者当仪器规格。

在相同曝光、误差相关性和背景下，把单峰及不同间距双峰注入；同时给出假分裂率和双峰辨认率。若双峰间距小于该条件下可恢复尺度，保留宽温带总量，不解释为两套独立结构。
