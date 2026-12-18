---
id: kb_hypothesis_template_proxy_drift_001
type: hypothesis_template
title: 代理指标漂移假设模板
source_type: literature
source_ref: "Tapping 2013 (Space Weather 11, 394); Zhang et al. 2012 (CSB 57, 1395); Clette & Lefèvre 2016"
confidence: high
status: canonical
valid_range: 1947年至今F10.7（1 AU Adjusted）与SILSO v2.0太阳黑子数跨周期残差漂移检验
related_ids: [kb_concept_proxy_relationship_drift_001, kb_concept_f107_flux_001, kb_data_source_f107_001, kb_experiment_paradigm_indicator_drift_001]
---

## 假设陈述模板

在扣除黑子数与 F10.7（Adjusted 1 AU）之间的稳定非线性基线关系后，F10.7–$S_n$ 残差在 SC23 末至 SC24/SC25 期间仍表现出系统性正向/负向漂移，且该漂移无法完全归因于观测口径变更（如 SILSO v1→v2.0 或台站迁移）。

## 物理机制与竞争假设

- **物理机制（H_A）**：弱活动周期间黑子磁场强度分布变化或非黑子谱斑/日冕背景磁通占比上升，改变了 2800 MHz 热韧致与回旋共振辐射对可见黑子数的响应斜率。
- **仪器/非线性竞争解释（H_B）**：表观漂移仅源于低活动段线性近似失配、Observed/Adjusted 轨道调制未扣除或黑子计数历史定标跳变。

## 可观测预测与证伪条件

- **定量预测**：使用非线性拟合（样条/二次多项式）并锁定 SILSO v2.0 + F10.7 Adjusted 后，分周期分阶段残差仍具显著跨周期偏移（时间块 bootstrap 95% CI 不跨零）。
- **证伪条件**：若改用 SILSO v2.0 + Adjusted F10.7 + 非线性基线后跨周期残差收敛于零且无相位系统偏倚，则拒绝“物理漂移”解释。
