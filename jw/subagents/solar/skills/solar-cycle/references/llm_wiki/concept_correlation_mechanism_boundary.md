---
id: kb_concept_correlation_mechanism_boundary_001
type: concept
title: 相关关系、预测能力与物理机制边界
source_type: literature
source_ref: "Camporeale 2019 (Space Weather 17, 1166); Nandy 2021 (Solar Physics 296, 54); Pre-registered SHARP Evolution Test 2026 (doi:10.22541/essoar.15013060/v1)"
confidence: high
status: canonical
valid_range: 所有由观测统计、特征重要性（如SHAP）或机器学习模型推导物理结论的太阳物理研究
related_ids: [kb_concept_evidence_classes_001, kb_experiment_paradigm_feature_ablation_001, kb_experiment_paradigm_evidence_scoring_001]
---

在太阳活动周与太阳耀斑研究中，**统计相关性、样本外预测技能与物理因果机制是三个独立层级**，高层级结论必须由更强的对照实验支撑：

- **相关性 $\neq$ 预测技能**：例如太阳黑子上升期斜率与峰值相关（Waldmeier 效应）或磁参数与耀斑峰值相关，若未经过严格时间向前/防泄漏切分及双层基线对照，无法证明其可用于真实预报。
- **预测技能 $\neq$ 物理因果**：深度学习或梯度提升树在某特征（如近期耀斑历史、总无符号磁通或 `R_VALUE`）上获得高 SHAP 贡献，说明该特征在统计上与目标共变或充当代理，并不直接证明该变量是触发磁重联的唯一物理原因。
- **共线性与代理混叠**：太阳活动指标高度共线（黑子数、F10.7、极区场、活动区面积）；必须通过特征消融、条件分层与可区分替代假设检验，才能讨论独立物理贡献。

## 审查规则

当实验仅证明统计改善而缺乏排除替代机制的对照时，结论须限定为“经验预测关联”或“与机制 X 相容”，禁止写成“证明机制 X 导致 Y”。
