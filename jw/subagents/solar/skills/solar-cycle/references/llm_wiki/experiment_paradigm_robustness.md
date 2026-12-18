---
id: kb_experiment_paradigm_robustness_001
type: experiment_paradigm
title: 稳健性与不确定性分析
source_type: literature
source_ref: "Ahmadzadeh et al. 2021 (arXiv:2103.07542); Shao et al. 2026 (arXiv:2608.19195); Petrovay 2020 (LRSP 17, 2)"
confidence: high
status: canonical
valid_range: 所有太阳活动周预测与太阳耀斑预测结果的置信区间估计、种子方差量化与敏感性边界审查
related_ids: [kb_concept_small_cycle_sample_001, kb_experiment_paradigm_rare_event_metrics_001, kb_experiment_paradigm_evidence_scoring_001]
---

任何科学主张在进入结论前都必须通过稳健性与不确定性压力测试，确保结论不是由单一种子、单一异常周期/活动区、或特定预处理参数偶然撑起：

## 必选压力测试项

1. **分组重采样置信区间**：耀斑预测必须按**活动区（NOAA AR / HARP）或时间块**执行 cluster bootstrap（如 1000–5000 次）输出指标差值 95% CI；活动周预测采用留一周期（LOCO）残差分布与周期级 bootstrap；严禁把时间重叠帧当作独立同分布样本算 $p$ 值。
2. **随机种子方差控制**：深度学习与树模型须多随机种子独立训练（如 5 seeds），报告均值 $\pm$ 标准差或固定集成模型，禁止挑选单个幸运种子报告成绩。
3. **关键超参/口径敏感性**：耀斑任务须核查 $B_{\mathrm{th}}$ 饱和阈值、预报窗与年份切片稳定性；活动周任务须核查平滑核、SILSO 版本与极区定标系数敏感性。
4. **极端样本剔除测试**：逐一剔除最大贡献活动区（或 SC19 等极端周期）检验方向与显著性是否反转。
