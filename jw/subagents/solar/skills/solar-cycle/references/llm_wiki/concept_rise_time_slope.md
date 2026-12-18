---
id: kb_concept_rise_time_slope_001
type: concept
title: 上升期时长与上升斜率
source_type: literature
source_ref: "Hathaway 2015, LRSP 12, 4; Karak & Choudhuri 2011, MNRAS 410, 1503"
confidence: high
status: canonical
valid_range: 用于Waldmeier检验与上升期动态预测的因果截断上升斜率特征
related_ids: [kb_concept_waldmeier_effect_001, kb_concept_cycle_phase_001, kb_concept_forecast_time_availability_001]
---

刻画活动周上升行为的特征须严格区分**事后形态量**与**因果可用预测特征**：

- **上升期时长（$T_{\mathrm{rise}} = t_{\max} - t_{\min}$）**：极小期至极大期的月数（SC1–SC24 范围约 34–78 个月）；因依赖 $t_{\max}$，仅可用于历史周期机理统计（Waldmeier 关系），**绝不能作为峰值前实时预测器的输入**。
- **因果早期上升斜率**：固定取极小期后确定窗口（如谷值后第 $7\text{–}24$ 个月或 $12\text{–}36$ 个月）的线性回归斜率或平滑增量 $\Delta R_{13}/\Delta t$，在截至预报时刻 $t_{\mathrm{issue}}$ 完全可知（需扣除平滑窗口 6 个月滞后），属于合法的动态预测特征。

实验必须显式报告窗口起止月、平滑核及滞后截断，检验斜率特征相对历史均值与极区前兆的净增量技能。
