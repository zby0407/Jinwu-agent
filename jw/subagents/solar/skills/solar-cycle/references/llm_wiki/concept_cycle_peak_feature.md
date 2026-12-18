---
id: kb_concept_cycle_peak_feature_001
type: concept
title: 活动周峰值强度特征
source_type: literature
source_ref: "Hathaway 2015, LRSP 12, 4; SILSO TableCyclesMiMa v2.0"
confidence: high
status: canonical
valid_range: SILSO v2.0 官方13个月平滑黑子数峰值振幅与月均瞬时峰值区分
related_ids: [kb_concept_cycle_strength_001, kb_data_source_cycle_extrema_001, kb_data_source_silso_001]
---

太阳活动周峰值强度特征最常采用 **13 个月经典平滑月均黑子数的最大值（$R_{\max}$）**：

$$R_{13}(t) = \frac{1}{12}\left[\frac{1}{2}R(t-6) + \sum_{k=-5}^{5} R(t+k) + \frac{1}{2}R(t+6)\right]$$

## 使用约束

- **平滑峰值 vs 单月峰值**：单月未平滑黑子数峰值受 27 天自转与偶然超活动区调制，通常比 $R_{13}$ 峰值高 20%–40%；所有跨模型 MAE/RMSE 对比必须锁定同一平滑定义（默认 SILSO v2.0 官方 $R_{13}$）。
- **事后定版延迟**：$R_{13}(t)$ 依赖 $t+6$ 个月的数据，处于极大期附近时绝对不可将尚未定版的实时估测当作官方真值。
- **预测目标隔离**：峰值强度是活动周级标量目标，不可用于训练同一活动周内部的早期特征标准化或极值归一化。
