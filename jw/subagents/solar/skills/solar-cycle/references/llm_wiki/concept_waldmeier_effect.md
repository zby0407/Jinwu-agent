---
id: kb_concept_waldmeier_effect_001
type: concept
title: Waldmeier效应与上升期—峰值反相关边界
source_type: literature
source_ref: "Waldmeier 1935; Hathaway 2015 (LRSP 12, 4); Petrovay 2020 (LRSP 17, 2); SILSO v2.0"
confidence: high
status: canonical
valid_range: SILSO v2.0 第1–25太阳活动周月平滑黑子数极值序列；双峰活动周的峰值时刻定义存在敏感性
related_ids: [kb_concept_sunspot_cycle_001, kb_data_source_silso_001, kb_concept_small_cycle_sample_001, kb_experiment_paradigm_backtest_001]
---

Waldmeier 效应包含两层经典的活动周形态经验规律：（1）**强活动周往往具有更短的上升期**（上升时间 $T_{\mathrm{rise}}$ 与峰值振幅 $R_{\max}$ 呈负相关，第 1–24 周 Pearson $r \approx -0.75$）；（2）**活动周早期上升斜率与后续峰值呈正相关**，可用于活动周上升阶段的动态预测。

## 物理机制解释与局限

- **机制相容性**：在扩散占优的 Babcock–Leighton 发电机框架中，更强的初始极向场加速环向磁通放大并提前触发非线性饱和，产生更短的上升时间与更高的峰值；但统计负相关本身不构成发电机参数的唯一证明。
- **口径敏感性**：双峰活动周（如 SC23、SC24 及南北半球异相活动周）的最大值时刻对平滑窗口（13 个月经典平滑 vs 高斯平滑）和黑子数版本（SILSO v1 vs v2.0）高度敏感。
- **防泄漏要求**：用于预测当前活动周峰值时，只能使用截至预报时刻已定版的早期上升段（例如谷值后第 7–24 个月），严禁将事后确定的极大值时刻本身当作已知输入。
