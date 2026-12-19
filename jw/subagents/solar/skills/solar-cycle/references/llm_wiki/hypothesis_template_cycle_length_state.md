---
id: kb_hypothesis_template_cycle_length_state_001
type: hypothesis_template
title: 活动周长度状态假设模板
source_type: literature
source_ref: "Hathaway 2015 (LRSP 12, 4); Solanki et al. 2002 (A&A 396, 1029); Petrovay 2020 (LRSP 17, 2)"
confidence: medium
status: canonical
valid_range: SC1–SC24 上一已完成活动周长度L_n对下一周期振幅R_{max,n+1}的辅助预测力检验
related_ids: [kb_concept_cycle_length_relation_001, kb_concept_cycle_length_feature_001, kb_experiment_paradigm_statistical_baseline_001]
---

## 假设陈述模板

上一太阳活动周的完整长度 $L_n$（极小期至极小期）反映了子午环流速度与发电机衰减记忆，与下一活动周峰值振幅 $R_{\max,n+1}$ 呈负相关；在缺乏直接极区场观测的历史时期，将 $L_n$ 加入状态模型可降低样本外预测误差，但在已具备直接极区场前兆时其独立增量有限。

## 物理机制与竞争假设

- **机制假设**：较长的前周期允许极区场耗散或反映较慢子午环流状态，从而对应较弱的下一周期。
- **竞争假设**：$L_n$ 的信息完全被极小期极区场强度吸收，或该负相关在小样本中对极小期定义高度敏感而不具稳定样本外预测力。

## 可观测预测与证伪条件

- **定量预测**：在 SC1–SC24 LOCO 回测中，单变量 $L_n$ 优于持续性基线；但在 SC21–SC25 加入极区场后，$L_n$ 的偏相关与 MAE 净改善趋近于零。
- **证伪条件**：若在 SC1–SC24 LOCO 中单变量 $L_n$ MAE 高于历史均值基线，或在极小期定义微调 $\pm 6$ 个月后方向反转，则判定该特征不可靠。
