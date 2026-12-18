---
id: kb_experiment_paradigm_waldmeier_001
type: experiment_paradigm
title: Waldmeier效应检验
source_type: literature
source_ref: "Hathaway 2015, LRSP 12, 4; Karak & Choudhuri 2011, MNRAS 410, 1503; SILSO v2.0"
confidence: high
status: canonical
valid_range: SILSO v2.0 第1–25太阳活动周的上升期时长—峰值反相关与因果上升斜率预测力检验
related_ids: [kb_concept_waldmeier_effect_001, kb_concept_rise_time_slope_001, kb_data_source_cycle_extrema_001, kb_experiment_paradigm_robustness_001]
---

Waldmeier 效应检验必须把**历史形态相关诊断**与**样本外因果峰值预测**拆为两个独立子实验：

1. **形态相关性诊断（SC1–SC24）**：使用 SILSO v2.0 官方极值表，同时计算 Pearson $r$、Spearman $\rho$、bootstrap 95% 置信区间以及留一周期敏感性，检验负向上升时间—峰值关系是否被少数极端周期（如 SC19）主导，并核查不同平滑核（经典 13 月 vs 高斯平滑）对双峰周期的影响。
2. **因果早期上升斜率预测**：严格截取谷值后固定早期窗口（如第 7–24 个月，确保不触碰目标周期极大时刻），在留一周期交叉验证下评估斜率模型相对历史均值基线与持续性基线的 MAE 改善。

## 解释边界

即使形态相关高度显著（$|r| > 0.7$），若早期固定窗口斜率未能稳定提升样本外 MAE，结论须限定为“事后形态规律成立，但早期动态预测力受限”。
