---
id: kb_experiment_paradigm_mechanism_diagnostic_001
type: experiment_paradigm
title: 机制诊断与替代解释比较
source_type: literature
source_ref: "Camporeale 2019 (Space Weather 17, 1166); Nandy 2021 (Solar Physics 296, 54); Pre-registered SHARP Evolution Test 2026 (doi:10.22541/essoar.15013060/v1)"
confidence: high
status: canonical
valid_range: 当研究不仅追求预测精度，还试图区分不同物理机制解释（如磁状态 vs 短时演化 vs 持续性历史）时
related_ids: [kb_concept_correlation_mechanism_boundary_001, kb_experiment_paradigm_feature_ablation_001, kb_concept_evidence_classes_001]
---

为避免把“模型拟合得好”误读为“验证了某种物理机制”，机制诊断实验必须构造**至少两个在可观测量上给出不同预测的竞争假设**，并执行受控对照实验：

## 标准对照模板

1. **信息源分层消融**：按物理机制分组依次叠加并做配对检验——例如耀斑任务区分“仅总磁通（尺度）” vs “加近期耀斑历史（持续性）” vs “加当前非势磁状态（PIL/电流螺度）” vs “加时间演化差分（动力学变化）”；活动周任务区分“仅黑子历史” vs “加极区场” vs “加 F10.7 代理”。
2. **无序/打乱对照（Placebo / Shuffled Control）**：要宣称“时间演变顺序”包含独立物理信号，必须与将同一窗口各时段按值排序或打乱时间顺序的 `unordered` 对照同口径比较。
3. **预注册判据**：在接触测试集前锁定“支持机制 A / 支持替代机制 B / 证据不足”的定量门限；若配对置信区间跨零，必须坦诚报告零结果而非事后换切片。
