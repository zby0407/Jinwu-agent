---
id: kb_concept_knowledge_gap_001
type: concept
title: 知识缺口与下一步验证
source_type: literature
source_ref: "Solar-Cycle Co-Scientist runtime reading contract & epistemic boundary rules"
confidence: high
status: canonical
valid_range: 当现有 LLM Wiki、基准注册表或已核验文献不足以支撑某项科学声明、基线设定或机制解释时
related_ids: [kb_concept_evidence_classes_001, kb_experiment_paradigm_conflict_review_001, kb_experiment_paradigm_evidence_scoring_001]
---

在可证伪科研闭环中，**显式记录知识缺口优于用模型先验记忆凭空补全**。每当检索结果为空、缺少目标数据集的强基线记录、或机制争论无定论时，必须输出结构化知识缺口而非强行下结论。

## 知识缺口最小记录字段

- **缺口类型**：`missing_baseline`（缺少最新强基线）、`missing_data_source`（缺少仪器定标/延迟信息）、`untested_mechanism`（机制尚无区分性实验）或 `stale_literature`（文献覆盖滞后于当前年份）；
- **影响范围**：明确指出哪条假设、基线选择或裁决因该缺口而受限；
- **可执行的补齐动作**：具体说明下一步应调用 `lit_search` 检索哪类文献、应补跑哪项对照实验（如在官方 `seed 3970` 切分补跑 Swin-B）或应增补哪类观测数据（如 AIA EUV 或矢量磁场 SHARP）。

禁止把未核验的模型记忆当作 canonical 知识写入报告；所有外部新发现必须经引文核验或独立复现后方可晋升。
