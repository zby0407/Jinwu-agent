---
id: kb_experiment_paradigm_statistical_baseline_001
type: experiment_paradigm
title: 太阳活动周可解释统计基线协议
source_type: literature
source_ref: "Petrovay 2020 (LRSP 17, 2); Camporeale 2019 (Space Weather 17, 1166); Solar-Cycle Co-Scientist backtest protocol"
confidence: high
status: canonical
valid_range: 第1–25太阳活动周振幅、峰值时间或月平滑黑子数外推任务的样本外回测
related_ids: [kb_experiment_paradigm_backtest_001, kb_data_source_silso_001, kb_concept_small_cycle_sample_001, kb_experiment_paradigm_evidence_scoring_001]
---

任何声称提升太阳活动周振幅或形态预测精度的物理模型、前兆模型或深度学习模型（如 LSTM/Transformer），必须在同一严格样本外切分（留一活动周或逐周期时间向前）上，与下列零成本及低复杂度可解释基线正面比较：

## 必选基线梯队

1. **历史均值基线（Historical Mean）**：仅使用训练折内历史活动周峰值均值（严禁混入测试周期）。
2. **持续性基线（Cycle Persistence）**：直接用上一活动周峰值预测当前活动周峰值。
3. **简单前兆/线性基线**：在存在极区磁场或上升期斜率时，拟合仅含 1–2 个物理前兆的正则化线性回归（记录自由度与特征标准误）。

## 评价与淘汰准则

- 主指标同时报告 **MAE、RMSE 与方向/秩相关**（Spearman $\rho$），并附留一周期误差分布与最差周期误差；
- 若复杂深度学习模型在留一周期或时间向前验证中未能稳定优于历史均值 + 简单极区前兆线性基线，必须判定为“未证明样本外优势”，禁止以样本内拟合低误差替代。
