---
id: kb_experiment_paradigm_polar_precursor_001
type: experiment_paradigm
title: 极区前兆历史验证
source_type: literature
source_ref: "Svalgaard, Cliver & Kamide 2005; Petrovay 2020, LRSP 17, 2; ApJ 2026 (doi:10.3847/1538-4357/ae4c5a)"
confidence: high
status: canonical
valid_range: 使用直接极区磁场（WSO/MWO/HMI/怀柔SMFT）或历史极区代理验证下一太阳活动周振幅预测能力
related_ids: [kb_mechanism_polar_precursor_001, kb_data_source_polar_field_001, kb_data_source_polar_proxy_001, kb_experiment_paradigm_backtest_001, kb_experiment_paradigm_statistical_baseline_001]
---

极区前兆历史验证用于严格检验极小期附近极区磁场（或轴向偶极矩）相对历史均值、持续性及非磁前兆是否稳定降低样本外活动周振幅预测误差。

## 必选实验步骤

1. **锁定观测量与采样窗口**：实验前固定采用高纬极冠孔径场还是全日面轴向偶极矩，以及相对极小期的取值窗口（如极小期前 12–36 个月均值或反转后稳定段），严禁事后挑选最相关月份；
2. **分层对照仪器与代理**：分别报告仅直接磁像仪时期（SC21–SC25，$N \le 5$）与经重叠期定标的代理扩展时期（极区光斑/地磁代理）的结果，不静默混拼；
3. **留一周期回测与基线对比**：采用严格留一周期（LOCO）或递推向前预测，报告 MAE、RMSE、每周期残差及 bootstrap 置信区间，并与历史均值基线和持续性基线同口径对比；
4. **反证检查**：显式检验轴向偶极矩与固定极冠孔径在异常弱极区场年份（如 SC25 早期反转阶段）的分歧。
