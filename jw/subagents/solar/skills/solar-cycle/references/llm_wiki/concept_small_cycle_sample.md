---
id: kb_concept_small_cycle_sample_001
type: concept
title: 少活动周样本的不确定性
source_type: literature
source_ref: "Petrovay 2020 (LRSP 17, 2); Hathaway 2015 (LRSP 12, 4); Svalgaard, Cliver & Kamide 2005 (GRL 32, L01104)"
confidence: high
status: canonical
valid_range: 基于第1–25太阳活动周（尤其直接极区磁场观测仅覆盖SC21–SC25）的回归、外推与前兆显著性评估
related_ids: [kb_concept_sunspot_cycle_001, kb_concept_polar_field_observable_001, kb_experiment_paradigm_backtest_001, kb_experiment_paradigm_evidence_scoring_001]
---

太阳活动周尺度上的统计检验天然受限于极小的有效样本量：

- **黑子数完整活动周**：SILSO v2.0 仅包含约 24–25 个完整活动周；复杂非线性模型或高维特征选择极易在 24 个样本上严重过拟合。
- **直接极区磁场观测**：WSO/MWO/HMI 等磁像仪直接测量的极区磁场仅完整覆盖 **4–5 个活动周（SC21–SC25）**；任何依赖直接极区场的回归系数与 $R^2$ 均对单个异常周期高度敏感。
- **耀斑跨周期样本**：SDO 时代仅覆盖 SC24 与 SC25（不足 2 个完整周期），且 X 级耀斑高度集中在少数超活动区中，有效独立单元是活动区数与周期数，而非数百万帧数。

## 统计要求

1. 必须报告样本量 $N$（活动周数或独立活动区数）与留一周期/活动区 cluster bootstrap 95% 置信区间；
2. 禁止在 $N \le 5$ 个周期上以点估计高相关宣称“确定性规律”；
3. 对高参数模型须报告自由度、正则化强度与简化线性对照，防止小样本虚假精度。
