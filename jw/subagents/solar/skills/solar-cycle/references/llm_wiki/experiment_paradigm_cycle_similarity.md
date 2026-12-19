---
id: kb_experiment_paradigm_cycle_similarity_001
type: experiment_paradigm
title: 历史活动周相似性分析
source_type: literature
source_ref: "Hathaway 2015, LRSP 12, 4; Petrovay 2020, LRSP 17, 2"
confidence: medium
status: canonical
valid_range: 利用目标活动周已观测上升段或极小期状态，在历史周期库中检索相似演化轨迹的诊断与辅助区间估计
related_ids: [kb_experiment_paradigm_backtest_001, kb_experiment_paradigm_statistical_baseline_001, kb_concept_small_cycle_sample_001]
---

历史活动周相似性分析（Analog / k-NN Cycle Matching）通过比较目标活动周截至签发时刻 $t_{\mathrm{issue}}$ 的早期形态（如谷值后前 18–30 个月黑子数、F10.7 或极区场）与历史已完成活动周的相似距离，构建经验类比集合以估计后续走势范围。

## 最小防泄漏设计

1. **严格因果对齐**：仅使用签发时刻前已定版的观测点计算距离，禁止使用事后极大时刻进行相位拉伸对齐；
2. **留一周期交叉验证（LOCO）**：在 SC1–SC24 上对每个历史周期逐一留出，检验 k-NN 相似加权预测是否真正优于历史均值基线与持续性基线；
3. **小样本警示**：总历史周期数仅约 24 个，最近邻集合（通常 $k=3\text{–}5$）对距离度量与特征缩放敏感，必须报告整个类比包络区间与最差周期误差，不得将单一“最像的历史周期”当作确定性预报。
