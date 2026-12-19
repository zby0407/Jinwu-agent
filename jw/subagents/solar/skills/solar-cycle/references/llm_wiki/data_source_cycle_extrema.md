---
id: kb_data_source_cycle_extrema_001
type: data_source
title: 太阳活动周极小与极大元数据（SILSO TableCyclesMiMa）
source_type: dataset_doc
source_ref: "SIDC/SILSO Table of Solar Cycle Minima and Maxima v2.0, https://www.sidc.be/SILSO/cyclesmm"
confidence: high
status: canonical
valid_range: SC1（1755年）至SC25官方13个月平滑太阳黑子数极小期与极大期时间戳及峰值
related_ids: [kb_data_source_silso_001, kb_concept_cycle_phase_001, kb_concept_cycle_peak_feature_001, kb_concept_cycle_length_feature_001]
---

SILSO 官方 `TableCyclesMiMa`（v2.0）提供自 1755 年第 1 太阳活动周以来每个周期的权威极小期日期、极大期日期、13 个月经典平滑黑子数峰值、上升期时长及周期长度，是太阳活动周预测验证的标准真值标签表。

## 使用规则与注意事项

- **权威对齐**：凡涉及官方周期起止、上升时长（Waldmeier 检验）或周期峰值 MAE 评估，必须引用 SILSO v2.0 官方元数据并记录检索/更新时间戳；若自行用其他平滑核重算极值出现分歧，必须并列报告差异。
- **未定版边界**：当前正在进行中的太阳活动周（如 SC25 极大期及其后阶段）在数据未满 6 个月缓冲前属于暂定估计，须显式标记 provisional 状态。
- **防泄漏**：不得在测试周期的实时预测模拟中使用该表事后公布的极大期时刻作为输入特征。
