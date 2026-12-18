---
id: kb_experiment_paradigm_conflict_review_001
type: experiment_paradigm
title: Canonical知识冲突审查
source_type: literature
source_ref: "Solar-Cycle Co-Scientist design §4.9 & knowledge lifecycle contract R5"
confidence: high
status: canonical
valid_range: 当新实验结果、反例或最新文献与现有 canonical Wiki 条目矛盾，或来源发生撤稿/修订时
related_ids: [kb_experiment_paradigm_evidence_scoring_001, kb_concept_evidence_classes_001, kb_concept_knowledge_gap_001]
---

当新实验发现或新入库文献与现有 `canonical` 词条发生矛盾时，系统必须显式暴露冲突并冻结受影响主张的晋升，禁止静默覆盖历史规范知识。

## 冲突核查四步法

1. **口径对齐检查**：先核查双方是否使用相同的观测量定义（如轴向偶极矩 vs 固定极冠孔径）、相同的标签标度（GOES 0.7 vs GOES-R 真实通量）、相同的空间单元（全日面 vs 活动区）与时间覆盖（SC24 vs SC25）。口径不同属于**适用范围边界差异**，而非实质科学推翻。
2. **数据与泄漏审计**：核查挑战方是否存在时间泄漏、测试集反复查看、样本过采样或缺失值零填充错误。
3. **记录结构化冲突**：确认实质冲突后，保留原 `canonical` 条目并在 `counterexample` / `lit_entry_impacts` 中登记双向关联，触发 `contested_canonical` 标记，阻止未裁决条目被当作定论引用。
4. **裁决与生命周期更新**：仅在独立复现实验或权威同行评议综述确认后，才执行 `adjudicate`、`supersede` 或 `deprecate`，并保留被替代条目的完整版本历史与替换指针。
