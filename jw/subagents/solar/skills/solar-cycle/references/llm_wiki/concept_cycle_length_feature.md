---
id: kb_concept_cycle_length_feature_001
type: concept
title: 活动周长度特征
source_type: literature
source_ref: "Hathaway 2015, LRSP 12, 4; SILSO TableCyclesMiMa v2.0"
confidence: high
status: canonical
valid_range: 相邻太阳活动周极小期或极大期间隔特征（SC1–SC25）
related_ids: [kb_concept_cycle_length_relation_001, kb_data_source_cycle_extrema_001, kb_concept_forecast_time_availability_001]
---

活动周长度特征通常定义为**极小期到下一极小期的时间间隔**（Min-to-Min，$L_n = t_{\min,n+1} - t_{\min,n}$，均值约 11.0 年、标准差约 1.1 年），也可辅以极大期到极大期（Max-to-Max）间隔。

## 特征可用性边界

- 预测第 $n+1$ 活动周时，只有上一周期长度 $L_n$ 在极小期定版（约极小期后 6 个月）后才完全可用；第 $n+1$ 周期自身长度 $L_{n+1}$ 属于未来信息，严禁泄漏。
- 因黑子极小期常呈平坦谷底，不同平滑方法对 $t_{\min}$ 的定位可能相差 3–9 个月，引入的特征不确定性应在稳健性检验中做敏感性分析。
