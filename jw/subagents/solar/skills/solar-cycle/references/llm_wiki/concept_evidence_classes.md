---
id: kb_concept_evidence_classes_001
type: concept
title: 观测、统计、模型与机制证据分级
source_type: literature
source_ref: "Solar-Cycle Co-Scientist design §4.9; Camporeale 2019 (Space Weather 17, 1166); Petrovay 2020 (LRSP 17, 2)"
confidence: high
status: canonical
valid_range: 太阳活动周预测、极区前兆分析、代理漂移与太阳耀斑概率预测的独立证据审查
related_ids: [kb_concept_correlation_mechanism_boundary_001, kb_experiment_paradigm_evidence_scoring_001, kb_concept_forecast_wording_risk_001]
---

在太阳物理科研闭环中，不同来源的产出具有不同的认识论强度，审查阶段必须严格区分为四级证据，严禁跨级混用或将低级证据包装为物理机制证明：

1. **直接观测证据（Observational）**：来自已定标、版本可追溯的物理仪器记录（如 SILSO v2.0、WSO/HMI 磁场、GOES XRS 真实通量），需标明仪器时期、质量标志与测量不确定度。
2. **统计样本外证据（Statistical Out-of-Sample）**：在严格防泄漏切分（留一活动周、时间向前或活动区隔离）下，相对双层基线取得的稳定样本外改善及不确定度区间（如 cluster bootstrap 95% CI）。样本内拟合或随机逐行切分不构成有效统计证据。
3. **数值/机器学习模型证据（Model-Based）**：通量输运发电机（FTD/SFT）、深度学习或基础模型在声明条件下的输出；必须附敏感性检验、消融结果与失效切片，不可当作观测事实。
4. **物理机制证据（Mechanistic）**：不仅存在统计相关性，还需与已知磁流体/发电机/磁重联物理过程一致，并通过可区分实验排除替代解释。

## 硬性边界

- Canonical Wiki 词条只约束定义、适用范围与检验方法，其本身**不是**当前任务的实证支持；
- 单篇论文摘要或模型自述不能替代独立复现实验。
